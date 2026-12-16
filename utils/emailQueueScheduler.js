const cron = require('node-cron');
const logger = require('./logger');
const { processEmailQueue } = require('../services/emailOutbox.service');

function startEmailQueueScheduler() {
  return cron.schedule('* * * * *', async () => {
    try {
      const result = await processEmailQueue();
      if (result.sent || result.failed) logger.info('email_queue_run_complete', result);
    } catch (error) {
      logger.error('email_queue_run_failed', {
        errorName: error.name || 'Error',
        errorCode: error.code,
        errorMessage: error.message,
      });
    }
  });
}

module.exports = { startEmailQueueScheduler };
