const cron = require('node-cron');
const logger = require('./logger');
const { runMaintenanceTicketJob } = require('../services/maintenanceTicketJob');

function startMaintenanceScheduler() {
  return cron.schedule('0 0 * * *', async () => {
    try {
      const created = await runMaintenanceTicketJob();
      logger.info('maintenance_ticket_job_complete', { created });
    } catch (error) {
      logger.error('maintenance_ticket_job_failed', {
        errorName: error.name || 'Error',
        errorCode: error.code,
        errorMessage: error.message,
      });
    }
  }, { timezone: process.env.MAINTENANCE_TIMEZONE || 'UTC' });
}

module.exports = { startMaintenanceScheduler };
