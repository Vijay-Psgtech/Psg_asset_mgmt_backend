const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const request = require('supertest');

process.env.JWT_ACCESS_SECRET ||= crypto.randomBytes(32).toString('hex');
const app = require('../app');
const Asset = require('../models/Asset');
const Institution = require('../models/Institution');
const User = require('../models/User');
const { signAccessToken } = require('../utils/tokens');

test('GET /api/asset-audits/due returns tenant-scoped due assets and configured interval', async () => {
  const originalUserFindById = User.findById;
  const originalInstitutionFindById = Institution.findById;
  const originalAssetFind = Asset.find;
  const institutionId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const user = {
    _id: userId,
    role: 'admin',
    active: true,
    refreshTokenVersion: 0,
    deletedAt: null,
    institution: { _id: institutionId, disabledModules: [] },
    institutions: [],
  };
  let resolvedUser = user;
  const asset = {
    _id: new mongoose.Types.ObjectId(),
    assetTag: 'AST-000001',
    name: 'Audit test laptop',
    category: 'Laptop',
    status: 'available',
    location: 'HQ',
    nextAuditAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    lastAuditedAt: null,
    createdAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000),
  };
  let assetQuery;
  User.findById = () => ({ populate: async () => resolvedUser });
  Institution.findById = () => ({
    select() { return this; },
    lean: async () => ({ configuration: { auditIntervalDays: 45 } }),
  });
  Asset.find = (query) => {
    assetQuery = query;
    return {
      select() { return this; },
      sort() { return this; },
      lean: async () => [asset],
    };
  };

  try {
    const response = await request(app)
      .get('/api/asset-audits/due')
      .set('Authorization', `Bearer ${signAccessToken(user)}`);

    assert.equal(response.status, 200, response.text);
    assert.equal(response.body.intervalDays, 45);
    assert.equal(response.body.items[0]._id, asset._id.toString());
    assert.equal(response.body.items[0].auditDueAt, asset.nextAuditAt.toISOString());
    assert.equal(assetQuery.institution.toString(), institutionId.toString());

    resolvedUser = {
      _id: new mongoose.Types.ObjectId(),
      role: 'superadmin',
      active: true,
      refreshTokenVersion: 0,
      deletedAt: null,
      institution: null,
      institutions: [],
    };
    const unscopedSuperadminRequest = await request(app)
      .get('/api/asset-audits/due')
      .set('Authorization', `Bearer ${signAccessToken(resolvedUser)}`);
    assert.equal(unscopedSuperadminRequest.status, 403);
  } finally {
    User.findById = originalUserFindById;
    Institution.findById = originalInstitutionFindById;
    Asset.find = originalAssetFind;
  }
});
