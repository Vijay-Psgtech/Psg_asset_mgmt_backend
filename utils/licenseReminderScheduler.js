const cron = require('node-cron');
const logger = require('./logger');
const { runLicenseReminderJob } = require('../services/licenseReminderJob');

function startLicenseReminderScheduler() {
  return cron.schedule('15 8 * * *', async () => {
    try {
      const created = await runLicenseReminderJob();
      logger.info('license_reminder_job_complete', { created });
    } catch (error) {
      logger.error('license_reminder_job_failed', {
        errorName: error.name || 'Error',
        errorCode: error.code,
        errorMessage: error.message,
      });
    }
  }, { timezone: process.env.LICENSE_REMINDER_TIMEZONE || process.env.WARRANTY_REMINDER_TIMEZONE || 'UTC' });
}

module.exports = { startLicenseReminderScheduler };
