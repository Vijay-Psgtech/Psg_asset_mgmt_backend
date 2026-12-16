const Asset = require('../models/Asset');
const User = require('../models/User');
const Institution = require('../models/Institution');
const { notifyUser } = require('../utils/notifications');

const WARRANTY_WINDOWS = [90, 60, 30, 7];
const DAY_MS = 24 * 60 * 60 * 1000;

async function runWarrantyReminderJob({ now = new Date() } = {}) {
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const institutions = await Institution.find({ status: 'active' })
    .select('_id configuration.notificationSettings')
    .lean();
  let created = 0;

  for (const institution of institutions) {
    const configuredDays = institution.configuration?.notificationSettings?.warrantyReminderDays;
    const reminderDays = Array.isArray(configuredDays) ? [...new Set(configuredDays)] : WARRANTY_WINDOWS;
    const alertEmails = (institution.configuration?.notificationSettings?.alertEmails || [])
      .map((email) => email.toLowerCase());
    const recipients = await User.find({
      institution: institution._id,
      active: true,
      deletedAt: null,
      $or: [
        { role: { $in: ['admin', 'asset_manager'] } },
        ...(alertEmails.length ? [{ email: { $in: alertEmails } }] : []),
      ],
    }).select('_id name email').lean();

    for (const days of reminderDays) {
      const start = new Date(startOfToday.getTime() + days * DAY_MS);
      const end = new Date(start.getTime() + DAY_MS);
      const assets = await Asset.find({
        institution: institution._id,
        status: { $ne: 'deleted' },
        warrantyExpiry: { $gte: start, $lt: end },
      }).select('_id institution assetTag name warrantyExpiry').lean();

      for (const asset of assets) {
        for (const user of recipients) {
          const notification = await notifyUser({
            user,
            type: 'system',
            title: `Warranty expires in ${days} days`,
            message: `${asset.name} (${asset.assetTag}) warranty expires on ${asset.warrantyExpiry.toISOString().slice(0, 10)}.`,
            entityType: 'Asset',
            entityId: asset._id,
            dedupeKey: `warranty:${asset._id}:${days}:${user._id}`,
          });
          if (notification) created += 1;
        }
      }
    }
  }

  return created;
}

module.exports = { runWarrantyReminderJob, WARRANTY_WINDOWS };
