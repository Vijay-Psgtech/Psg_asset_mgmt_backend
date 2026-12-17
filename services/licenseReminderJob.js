const License = require('../models/License');
const User = require('../models/User');
const Institution = require('../models/Institution');
const { notifyUser } = require('../utils/notifications');

const DEFAULT_REMINDER_DAYS = [90, 60, 30, 7];
const DAY_MS = 24 * 60 * 60 * 1000;

async function runLicenseReminderJob({ now = new Date() } = {}) {
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const institutions = await Institution.find({ status: 'active' })
    .select('_id configuration.notificationSettings')
    .lean();
  let created = 0;

  for (const institution of institutions) {
    const settings = institution.configuration?.notificationSettings || {};
    const reminderDays = Array.isArray(settings.licenseReminderDays)
      ? [...new Set(settings.licenseReminderDays)]
      : DEFAULT_REMINDER_DAYS;
    const alertEmails = (settings.alertEmails || []).map((email) => email.toLowerCase());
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
      if (!Number.isInteger(days) || days < 1 || days > 365) continue;
      const start = new Date(startOfToday.getTime() + days * DAY_MS);
      const end = new Date(start.getTime() + DAY_MS);
      const licenses = await License.find({
        institution: institution._id,
        expirationDate: { $gte: start, $lt: end },
      }).select('_id name vendor expirationDate').lean();

      for (const license of licenses) {
        for (const user of recipients) {
          const notification = await notifyUser({
            user,
            type: 'system',
            title: `License expires in ${days} days`,
            message: `${license.name}${license.vendor ? ` (${license.vendor})` : ''} expires on ${license.expirationDate.toISOString().slice(0, 10)}.`,
            entityType: 'License',
            entityId: license._id,
            dedupeKey: `license:${license._id}:${days}:${user._id}`,
          });
          if (notification) created += 1;
        }
      }
    }
  }

  return created;
}

module.exports = { runLicenseReminderJob, DEFAULT_REMINDER_DAYS };
