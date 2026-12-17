const { SAML, InMemoryCacheProvider } = require('@node-saml/node-saml');
const { createClient } = require('redis');

let redisClient;
let inMemoryCache;
const CACHE_PREFIX = 'asset-manager:saml:entra:';
const REQUEST_TTL_MS = 5 * 60 * 1000;

function samlConfigurationIssues(env = process.env) {
  const missing = ['SAML_ENTRY_POINT', 'SAML_ISSUER', 'SAML_CALLBACK_URL', 'SAML_IDP_CERT']
    .filter((key) => !env[key]);
  if (Boolean(env.SAML_SP_PRIVATE_KEY) !== Boolean(env.SAML_SP_PUBLIC_CERT)) missing.push('SAML_SP_PRIVATE_KEY and SAML_SP_PUBLIC_CERT (must be set together)');
  return missing;
}

async function getRedisClient() {
  if (!process.env.REDIS_URL) return null;
  if (!redisClient) {
    redisClient = createClient({ url: process.env.REDIS_URL });
    redisClient.on('error', () => {});
  }
  if (!redisClient.isOpen) await redisClient.connect();
  return redisClient;
}

async function cacheProvider() {
  const client = await getRedisClient();
  if (!client) {
    if (process.env.NODE_ENV === 'production') throw new Error('SAML requires REDIS_URL in production for replay-safe shared request caching');
    inMemoryCache ||= new InMemoryCacheProvider({ keyExpirationPeriodMs: REQUEST_TTL_MS });
    return inMemoryCache;
  }
  return {
    async saveAsync(key, value) {
      const createdAt = Date.now();
      const expiresAt = createdAt + REQUEST_TTL_MS;
      await client.set(`${CACHE_PREFIX}${key}`, value, { PX: REQUEST_TTL_MS });
      return { value, createdAt, expiresAt };
    },
    async getAsync(key) { return client.get(`${CACHE_PREFIX}${key}`); },
    async removeAsync(key) {
      if (key == null) return null;
      const value = await client.getDel(`${CACHE_PREFIX}${key}`);
      return value;
    },
    async consumeAsync(key) { return client.getDel(`${CACHE_PREFIX}${key}`); },
    async saveIfAbsentAsync(key, value, expiresAtMs) {
      const result = await client.set(`${CACHE_PREFIX}${key}`, value, { NX: true, PXAT: expiresAtMs });
      return result === 'OK';
    },
  };
}

async function createSamlClient() {
  const issues = samlConfigurationIssues();
  if (issues.length) throw new Error(`SAML is not configured: ${issues.join(', ')}`);
  const cache = await cacheProvider();
  return new SAML({
    entryPoint: process.env.SAML_ENTRY_POINT,
    issuer: process.env.SAML_ISSUER,
    callbackUrl: process.env.SAML_CALLBACK_URL,
    idpCert: process.env.SAML_IDP_CERT.replace(/\\n/g, '\n'),
    privateKey: process.env.SAML_SP_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    publicCert: process.env.SAML_SP_PUBLIC_CERT?.replace(/\\n/g, '\n'),
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
    validateInResponseTo: 'always',
    requestIdExpirationPeriodMs: REQUEST_TTL_MS,
    acceptedClockSkewMs: 5000,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: true,
    rejectReplayedAssertions: true,
    cacheProvider: cache,
  });
}

module.exports = { createSamlClient, samlConfigurationIssues };
