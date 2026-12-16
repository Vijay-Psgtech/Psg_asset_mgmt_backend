const cron = require('node-cron');
const logger = require('./logger');
const { runWarrantyReminderJob } = require('../services/warrantyReminderJob');

function startWarrantyReminderScheduler() {
  return cron.schedule('0 8 * * *', async () => {
    try {
      const created = await runWarrantyReminderJob();
      logger.info('warranty_reminder_job_complete', { created });
    } catch (error) {
      logger.error('warranty_reminder_job_failed', {
        errorName: error.name || 'Error',
        errorCode: error.code,
        errorMessage: error.message,
      });
    }
  }, { timezone: process.env.WARRANTY_REMINDER_TIMEZONE || 'UTC' });
}

module.exports = { startWarrantyReminderScheduler };
