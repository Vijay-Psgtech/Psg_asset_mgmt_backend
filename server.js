require('dotenv').config();
const { configureJwtSecrets } = require('./utils/jwtSecrets');
const { startMaintenanceScheduler } = require('./utils/maintenanceScheduler');
const { startWarrantyReminderScheduler } = require('./utils/warrantyReminderScheduler');
const { startLicenseReminderScheduler } = require('./utils/licenseReminderScheduler');
const { startEmailQueueScheduler } = require('./utils/emailQueueScheduler');
const { startDataRetentionScheduler } = require('./utils/dataRetentionScheduler');
const logger = require('./utils/logger');
const mongoose = require('mongoose');
const fs = require('node:fs');
const path = require('node:path');
const objectStorage = require('./utils/objectStorage');
const { connectRateLimitRedis, closeRateLimitRedis } = require('./utils/rateLimitRedis');
const { productionSecurityIssues } = require('./utils/securityReadiness');

configureJwtSecrets();
if (process.env.NODE_ENV === 'production') {
  const securityIssues = productionSecurityIssues();
  if (securityIssues.length) throw new Error(`Production security configuration is incomplete: ${securityIssues.join('; ')}`);
  if (!process.env.REDIS_URL) throw new Error('REDIS_URL is required in production for shared rate limits');
  objectStorage.validateConfiguration();
  if (!process.env.ENDPOINT_COLLECTOR_SIGNING_SECRET || Buffer.byteLength(process.env.ENDPOINT_COLLECTOR_SIGNING_SECRET) < 32) {
    throw new Error('ENDPOINT_COLLECTOR_SIGNING_SECRET must contain at least 32 characters in production');
  }
  if (!process.env.DEPLOYMENT_CALLBACK_SIGNING_SECRET || Buffer.byteLength(process.env.DEPLOYMENT_CALLBACK_SIGNING_SECRET) < 32) {
    throw new Error('DEPLOYMENT_CALLBACK_SIGNING_SECRET must contain at least 32 characters in production');
  }
}

const app = require('./app');
const connectDB = require('./config/db');

if (!process.env.MONGO_URI) {
  process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/asset-manager';
}

const requestedPort = Number(process.env.PORT || 5010);
const candidatePorts = process.env.PORT ? [requestedPort] : [requestedPort, 5011, 5012, 5013, 5014];
let activeServer;
let schedulerTasks = [];
let shutdownPromise;
const playwrightPidFile = process.env.PLAYWRIGHT_API_PID_FILE;
if (playwrightPidFile) {
  fs.mkdirSync(path.dirname(playwrightPidFile), { recursive: true });
  fs.writeFileSync(playwrightPidFile, String(process.pid));
  process.on('exit', () => { try { fs.unlinkSync(playwrightPidFile); } catch {} });
}

function listenOn(port, ports) {
  const server = app.listen(port, () => {
    activeServer = server;
    logger.info('server_listening', { port });
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      if (ports.length > 0) {
        const nextPort = ports.shift();
        logger.warn('server_port_in_use', { port, retryPort: nextPort });
        listenOn(nextPort, ports);
        return;
      }

      logger.error('server_start_failed_port_in_use', { port });
      process.exit(1);
    }

    logger.error('server_start_failed', { errorName: err.name || 'Error', errorCode: err.code });
    process.exit(1);
  });
}

async function shutdown(signal) {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    logger.info('server_shutdown_started', { signal });
    schedulerTasks.forEach((task) => task.stop());
    if (activeServer) {
      const closeTimer = setTimeout(() => activeServer?.closeAllConnections?.(), 5000);
      closeTimer.unref();
      await new Promise((resolve) => activeServer.close(() => resolve()));
      clearTimeout(closeTimer);
    }
    await Promise.allSettled([mongoose.disconnect(), closeRateLimitRedis()]);
    logger.info('server_shutdown_complete', { signal });
  })();
  return shutdownPromise;
}

process.on('SIGINT', () => { shutdown('SIGINT').catch(() => { process.exitCode = 1; }); });
process.on('SIGTERM', () => { shutdown('SIGTERM').catch(() => { process.exitCode = 1; }); });

connectDB()
  .then(() => connectRateLimitRedis())
  .then(() => {
    schedulerTasks = [
      startMaintenanceScheduler(),
      startWarrantyReminderScheduler(),
      startLicenseReminderScheduler(),
      startEmailQueueScheduler(),
      startDataRetentionScheduler(),
    ];
    listenOn(candidatePorts[0], candidatePorts.slice(1));
  })
  .catch((err) => {
    logger.error('database_startup_failed', { errorName: err.name || 'Error', errorCode: err.code });
    process.exit(1);
  });
