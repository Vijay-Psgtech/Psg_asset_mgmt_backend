const cron = require('node-cron');
const logger = require('./logger');
const { getPolicy, runDataRetention } = require('../services/dataRetention');
const AuditLog = require('../models/AuditLog');

function startDataRetentionScheduler() {
  return cron.schedule('17 2 * * *', async () => {
    try {
      const policy = await getPolicy();
      if (!policy.automaticPurgeEnabled) return;
      const result = await runDataRetention();
      if (Object.values(result).some((count) => count > 0)) {
        await AuditLog.create({ action: 'data_purge', entityType: 'DataRetentionPolicy', entityLabel: 'Scheduled retention purge', changes: result });
      }
      logger.info('data_retention_purge_complete', result);
    } catch (error) {
      logger.error('data_retention_purge_failed', { errorName: error.name || 'Error', errorCode: error.code });
    }
  }, { timezone: process.env.DATA_RETENTION_TIMEZONE || 'UTC' });
}

module.exports = { startDataRetentionScheduler };
