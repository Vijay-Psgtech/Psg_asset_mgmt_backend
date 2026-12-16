const ApiToken = require('../models/ApiToken');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, NotFoundError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');
const { createApiToken } = require('../services/apiTokens');

exports.list = asyncHandler(async (req, res) => {
  const institution = scopeInstitution(req, {}).institution;
  const records = await ApiToken.find({ user: req.user._id, institution })
    .select('-tokenHash')
    .sort({ createdAt: -1 })
    .lean();
  res.json({ tokens: records.map((record) => ({ ...record, prefix: `am_pat_${record.tokenId.slice(0, 6)}…` })) });
});

exports.create = asyncHandler(async (req, res) => {
  if (req.apiToken) throw new ForbiddenError('API tokens cannot create other API tokens');
  const institution = scopeInstitution(req, {}).institution;
  const { record, token } = await createApiToken({
    user: req.user._id,
    institution,
    name: req.body.name,
    scopes: req.body.scopes,
    expiresInDays: req.body.expiresInDays,
  });
  await recordAudit({ req, action: 'create', entityType: 'ApiToken', entityId: record._id, entityLabel: record.name });
  res.status(201).json({
    token: {
      id: record._id,
      name: record.name,
      scopes: record.scopes,
      expiresAt: record.expiresAt,
      token,
    },
  });
});

exports.revoke = asyncHandler(async (req, res) => {
  if (req.apiToken) throw new ForbiddenError('API tokens cannot revoke other API tokens');
  const institution = scopeInstitution(req, {}).institution;
  const record = await ApiToken.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id, institution, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { new: true },
  ).select('_id name');
  if (!record) throw new NotFoundError('Active API token not found');
  await recordAudit({ req, action: 'delete', entityType: 'ApiToken', entityId: record._id, entityLabel: record.name });
  res.json({ revoked: true });
});
