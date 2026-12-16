const crypto = require('node:crypto');
const { UnauthorizedError, ServiceUnavailableError } = require('../utils/errors');

const hashCredentialId = (credentialId) => crypto.createHash('sha256').update(credentialId).digest('hex');

function issueCredential(secretName) {
  const rootSecret = process.env[secretName];
  if (!rootSecret || Buffer.byteLength(rootSecret) < 32) {
    throw new ServiceUnavailableError(`${secretName} must contain at least 32 characters to issue integration credentials`);
  }
  const credentialId = crypto.randomBytes(24).toString('hex');
  const credentialSecret = crypto.createHmac('sha256', rootSecret).update(credentialId).digest('hex');
  return {
    credentialId,
    credentialSecret,
    credentialIdHash: hashCredentialId(credentialId),
  };
}

function verifySignedIntegration(secretName) {
  return (req, res, next) => {
    const rootSecret = process.env[secretName];
    if (!rootSecret || Buffer.byteLength(rootSecret) < 32) {
      return next(new ServiceUnavailableError(`${secretName} is not configured`));
    }

    const credentialId = req.get('X-Credential-Id') || '';
    const timestamp = req.get('X-Timestamp') || '';
    const signature = req.get('X-Signature') || '';
    const timestampNumber = Number(timestamp);
    if (!/^[a-f0-9]{48}$/i.test(credentialId)
      || !/^\d{13}$/.test(timestamp)
      || !Number.isSafeInteger(timestampNumber)
      || Math.abs(Date.now() - timestampNumber) > 5 * 60 * 1000
      || !/^[a-f0-9]{64}$/i.test(signature)
      || !Buffer.isBuffer(req.rawBody)) {
      return next(new UnauthorizedError('Invalid or expired integration signature'));
    }

    const credentialSecret = crypto.createHmac('sha256', rootSecret).update(credentialId).digest();
    const expected = crypto.createHmac('sha256', credentialSecret)
      .update(`${timestamp}.`)
      .update(req.rawBody)
      .digest();
    const received = Buffer.from(signature, 'hex');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
      return next(new UnauthorizedError('Invalid or expired integration signature'));
    }

    req.integrationCredentialId = credentialId.toLowerCase();
    req.integrationCredentialIdHash = hashCredentialId(credentialId.toLowerCase());
    req.integrationTimestamp = new Date(timestampNumber);
    next();
  };
}

module.exports = { hashCredentialId, issueCredential, verifySignedIntegration };
