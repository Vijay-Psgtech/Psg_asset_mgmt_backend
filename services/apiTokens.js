const crypto = require('node:crypto');
const ApiToken = require('../models/ApiToken');
const User = require('../models/User');
const { UnauthorizedError, ForbiddenError, ValidationError } = require('../utils/errors');

function hashSecret(secret) {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

function createSecret() {
  const tokenId = crypto.randomBytes(12).toString('hex');
  const secret = crypto.randomBytes(32).toString('hex');
  return { tokenId, secret, token: `am_pat_${tokenId}.${secret}` };
}

async function authenticateApiToken(value) {
  const match = /^am_pat_([a-f0-9]{24})\.([a-f0-9]{64})$/i.exec(value);
  if (!match) throw new UnauthorizedError('Invalid or expired API token');
  const [, tokenId, secret] = match;
  const record = await ApiToken.findOne({ tokenId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .select('+tokenHash');
  if (!record) throw new UnauthorizedError('Invalid or expired API token');
  const expected = Buffer.from(record.tokenHash, 'hex');
  const actual = Buffer.from(hashSecret(secret), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    throw new UnauthorizedError('Invalid or expired API token');
  }

  const user = await User.findById(record.user).populate('institution institutions permissionGroups');
  if (!user || !user.active || user.deletedAt) throw new UnauthorizedError('API token owner is disabled');
  const allowedInstitutions = [
    user.institution?._id?.toString?.() || user.institution?.toString?.(),
    ...(user.institutions || []).map((institution) => institution?._id?.toString?.() || institution?.toString?.()),
  ].filter(Boolean);
  if (user.role !== 'superadmin' && !allowedInstitutions.includes(record.institution.toString())) {
    throw new ForbiddenError('API token is no longer authorized for this institution');
  }
  user.institution = record.institution;
  await ApiToken.updateOne({ _id: record._id, revokedAt: null }, { $set: { lastUsedAt: new Date() } });
  return { user, apiToken: record };
}

function createApiToken({ user, institution, name, scopes, expiresInDays }) {
  if (!user || !institution) throw new ValidationError('Select an institution before creating an API token');
  const { tokenId, secret, token } = createSecret();
  return ApiToken.create({
    tokenId,
    tokenHash: hashSecret(secret),
    user,
    institution,
    name,
    scopes,
    expiresAt: new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000),
  }).then((record) => ({ record, token }));
}

module.exports = { authenticateApiToken, createApiToken };
