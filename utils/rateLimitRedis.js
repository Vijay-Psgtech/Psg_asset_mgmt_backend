const { createClient } = require('redis');
const { RedisStore } = require('rate-limit-redis');
const logger = require('./logger');

let client;

function getClient() {
  if (!process.env.REDIS_URL) return null;
  if (!client) {
    client = createClient({ url: process.env.REDIS_URL });
    client.on('error', (error) => {
      logger.error('rate_limit_redis_error', {
        errorName: error.name || 'Error',
        errorCode: error.code,
      });
    });
  }
  return client;
}

function createRateLimitStore(prefix) {
  const redisClient = getClient();
  if (!redisClient) return undefined;
  return new RedisStore({
    prefix,
    sendCommand: (...args) => redisClient.sendCommand(args),
  });
}

async function connectRateLimitRedis() {
  const redisClient = getClient();
  if (redisClient && !redisClient.isOpen) await redisClient.connect();
}

async function closeRateLimitRedis() {
  if (client?.isOpen) await client.quit();
}

function rateLimitRedisStatus() {
  if (!process.env.REDIS_URL) return 'not_configured';
  return client?.isReady ? 'connected' : 'disconnected';
}

module.exports = {
  createRateLimitStore,
  connectRateLimitRedis,
  closeRateLimitRedis,
  rateLimitRedisStatus,
};
