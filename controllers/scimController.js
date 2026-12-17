const crypto = require('node:crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const Institution = require('../models/Institution');
const { recordAudit } = require('../utils/audit');
const { ConflictError, NotFoundError, ValidationError, ServiceUnavailableError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');

const SCHEMAS = ['urn:ietf:params:scim:schemas:core:2.0:User'];

function toScimUser(user, baseUrl) {
  const [givenName = '', ...family] = String(user.name || '').split(/\s+/);
  return {
    schemas: SCHEMAS,
    id: user._id.toString(),
    userName: user.email,
    name: { givenName, familyName: family.join(' '), formatted: user.name },
    active: Boolean(user.active && !user.deletedAt),
    meta: { resourceType: 'User', location: `${baseUrl}/Users/${user._id}`, created: user.createdAt, lastModified: user.updatedAt },
  };
}

function institutionId() {
  const id = process.env.SCIM_INSTITUTION_ID;
  if (!id || !mongoose.isValidObjectId(id)) throw new ServiceUnavailableError('SCIM_INSTITUTION_ID is not configured', { expose: true });
  return id;
}

exports.serviceProviderConfig = (req, res) => res.json({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
  patch: { supported: true }, bulk: { supported: false }, filter: { supported: true, maxResults: 100 },
  changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
  authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer Token', description: 'Provisioning token configured by the server operator', specUri: 'https://www.rfc-editor.org/rfc/rfc6750' }],
});

exports.listUsers = asyncHandler(async (req, res) => {
  const institution = institutionId();
  const limit = Math.min(100, Math.max(1, Number(req.query.count) || 50));
  let filter = { institution };
  if (req.query.filter) {
    const match = String(req.query.filter).match(/^userName\s+eq\s+"([^"]+)"$/i);
    if (!match) throw new ValidationError('Only the userName eq filter is supported');
    filter.email = match[1].toLowerCase();
  }
  const resources = await User.find(filter).sort({ createdAt: 1 }).limit(limit).lean();
  const baseUrl = `${req.protocol}://${req.get('host')}/api/scim/v2`;
  res.json({ schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: resources.length, startIndex: 1, itemsPerPage: resources.length, Resources: resources.map((user) => toScimUser(user, baseUrl)) });
});

exports.createUser = asyncHandler(async (req, res) => {
  const { userName, name, active = true } = req.body || {};
  const email = String(userName || '').trim().toLowerCase();
  const displayName = String(name?.formatted || `${name?.givenName || ''} ${name?.familyName || ''}`).trim();
  if (!/^\S+@\S+\.\S+$/.test(email) || displayName.length < 2 || displayName.length > 80 || typeof active !== 'boolean') {
    throw new ValidationError('SCIM user requires a valid userName email and name');
  }
  const tenant = institutionId();
  if (!(await Institution.exists({ _id: tenant, status: 'active' }))) throw new ServiceUnavailableError('SCIM institution is unavailable', { expose: true });
  if (await User.exists({ email })) throw new ConflictError('A user with this email already exists');
  const user = await User.create({ name: displayName, email, password: crypto.randomBytes(48).toString('base64url'), loginEnabled: true, provisioningSource: 'scim', role: 'asset_user', institution: tenant, institutions: [tenant], active });
  const baseUrl = `${req.protocol}://${req.get('host')}/api/scim/v2`;
  req.institution = tenant;
  await recordAudit({ req, action: 'create', entityType: 'User', entityId: user._id, entityLabel: user.email, changes: { provisionedBy: 'SCIM', role: 'asset_user' } });
  res.status(201).location(`${baseUrl}/Users/${user._id}`).json(toScimUser(user, baseUrl));
});

exports.updateUser = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, institution: institutionId() });
  if (!user) throw new NotFoundError('SCIM user not found');
  const patch = req.body || {};
  const operations = Array.isArray(patch.Operations) ? patch.Operations : [];
  if (patch.active !== undefined) user.active = patch.active;
  if (patch.name) user.name = String(patch.name.formatted || `${patch.name.givenName || ''} ${patch.name.familyName || ''}`).trim();
  for (const operation of operations) {
    const value = operation.value;
    if (operation.op?.toLowerCase() !== 'replace') throw new ValidationError('Only SCIM replace operations are supported');
    if (!operation.path && value && typeof value === 'object') {
      if (value.active !== undefined) user.active = value.active;
      if (value.name) user.name = String(value.name.formatted || `${value.name.givenName || ''} ${value.name.familyName || ''}`).trim();
    } else if (operation.path?.toLowerCase() === 'active' && typeof value === 'boolean') user.active = value;
    else if (operation.path?.toLowerCase() === 'name' && value) user.name = String(value.formatted || `${value.givenName || ''} ${value.familyName || ''}`).trim();
    else throw new ValidationError('Supported SCIM patch paths are active and name');
  }
  if (typeof user.active !== 'boolean' || user.name.trim().length < 2 || user.name.trim().length > 80) throw new ValidationError('SCIM update contains invalid name or active values');
  await user.save();
  req.institution = user.institution;
  await recordAudit({ req, action: 'update', entityType: 'User', entityId: user._id, entityLabel: user.email, changes: { provisionedBy: 'SCIM', active: user.active } });
  res.json(toScimUser(user, `${req.protocol}://${req.get('host')}/api/scim/v2`));
});

exports.deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, institution: institutionId() });
  if (!user) throw new NotFoundError('SCIM user not found');
  user.active = false;
  await user.save();
  req.institution = user.institution;
  await recordAudit({ req, action: 'update', entityType: 'User', entityId: user._id, entityLabel: user.email, changes: { provisionedBy: 'SCIM', deactivated: true } });
  res.status(204).send();
});
