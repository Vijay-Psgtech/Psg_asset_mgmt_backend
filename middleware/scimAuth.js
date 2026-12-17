const crypto = require('node:crypto');
const { ForbiddenError, ServiceUnavailableError } = require('../utils/errors');

function requireScimAuth(req, res, next) {
  const configured = process.env.SCIM_BEARER_TOKEN || '';
  if (configured.length < 32) return next(new ServiceUnavailableError('SCIM provisioning is not configured', { expose: true }));
  const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const expectedBytes = Buffer.from(configured);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length !== suppliedBytes.length || !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) {
    return next(new ForbiddenError('Invalid SCIM bearer token'));
  }
  next();
}

module.exports = { requireScimAuth };
