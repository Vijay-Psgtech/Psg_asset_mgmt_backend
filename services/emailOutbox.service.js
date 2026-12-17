const EmailOutbox = require('../models/EmailOutbox');

async function enqueueEmail({ to, subject, text }) {
  return EmailOutbox.create({ to, subject, text });
}

async function processEmailQueue({ limit = 25 } = {}) {
  const queued = await EmailOutbox.find({ status: 'queued' })
    .sort({ queuedAt: 1 })
    .limit(limit)
    .select('_id');
  let sent = 0;
  let failed = 0;

  for (const candidate of queued) {
    const job = await EmailOutbox.findOneAndUpdate(
      { _id: candidate._id, status: 'queued' },
      { $set: { status: 'processing', lastError: null }, $inc: { attempts: 1 } },
      { returnDocument: 'after' }
    );
    if (!job) continue;

    try {
      const delivered = await require('../utils/notifications').sendEmail({
        to: job.to,
        subject: job.subject,
        text: job.text,
      });
      if (!delivered) throw new Error('Email delivery failed');
      job.status = 'sent';
      job.sentAt = new Date();
      await job.save();
      sent += 1;
    } catch (error) {
      job.status = 'failed';
      job.lastError = error.message;
      await job.save();
      failed += 1;
    }
  }

  return { sent, failed };
}

module.exports = { enqueueEmail, processEmailQueue };
