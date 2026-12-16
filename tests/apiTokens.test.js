const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ApiToken = require('../models/ApiToken');
const User = require('../models/User');
const { authenticateApiToken } = require('../services/apiTokens');
const { ForbiddenError, UnauthorizedError } = require('../utils/errors');
const { requireEnabledModule } = require('../controllers/moduleController');

const checkGuard = (guard, req) => new Promise((resolve, reject) => {
  guard(req, {}, (error) => error ? reject(error) : resolve());
});

test('authenticates a hashed API token and records last use', async () => {
  const originalFindOne = ApiToken.findOne;
  const originalUpdateOne = ApiToken.updateOne;
  const originalFindById = User.findById;
  const secret = 'a'.repeat(64);
  const institutionId = '507f1f77bcf86cd799439011';
  const record = {
    _id: '507f191e810c19729de860ea',
    tokenId: 'b'.repeat(24),
    tokenHash: crypto.createHash('sha256').update(secret).digest('hex'),
    user: '507f191e810c19729de860eb',
    institution: { toString: () => institutionId },
    scopes: ['assets:read'],
  };
  const user = {
    _id: record.user,
    role: 'asset_user',
    active: true,
    deletedAt: null,
    institution: { _id: institutionId, toString: () => institutionId },
    institutions: [],
  };
  let lastUsedUpdate;
  let lookupFilter;
  ApiToken.findOne = (filter) => {
    lookupFilter = filter;
    return { select: async () => record };
  };
  ApiToken.updateOne = async (filter, update) => { lastUsedUpdate = { filter, update }; };
  User.findById = () => ({ populate: async () => user });

  try {
    const result = await authenticateApiToken(`am_pat_${record.tokenId}.${secret}`);
    assert.equal(result.user, user);
    assert.deepEqual(result.apiToken.scopes, ['assets:read']);
    assert.equal(lookupFilter.revokedAt, null);
    assert.equal(lookupFilter.tokenId, record.tokenId);
    assert.ok(lookupFilter.expiresAt.$gt instanceof Date);
    assert.equal(lastUsedUpdate.filter._id, record._id);
    assert.ok(lastUsedUpdate.update.$set.lastUsedAt instanceof Date);
  } finally {
    ApiToken.findOne = originalFindOne;
    ApiToken.updateOne = originalUpdateOne;
    User.findById = originalFindById;
  }
});

test('rejects unknown API tokens without loading an account', async () => {
  const originalFindOne = ApiToken.findOne;
  const originalFindById = User.findById;
  ApiToken.findOne = () => ({ select: async () => null });
  User.findById = () => { throw new Error('must not load a user'); };
  try {
    await assert.rejects(
      authenticateApiToken(`am_pat_${'b'.repeat(24)}.${'a'.repeat(64)}`),
      UnauthorizedError,
    );
  } finally {
    ApiToken.findOne = originalFindOne;
    User.findById = originalFindById;
  }
});

test('enforces API token scopes and does not expose inventory to personal asset users', async () => {
  const guard = requireEnabledModule('assets');
  const institution = { _id: '507f1f77bcf86cd799439011', disabledModules: [] };
  const token = { scopes: ['assets:read'] };
  const privilegedRequest = {
    apiToken: token,
    method: 'GET',
    user: { role: 'asset_manager', institution },
  };
  await checkGuard(guard, privilegedRequest);

  const assetUserRequest = {
    apiToken: token,
    method: 'GET',
    user: { role: 'asset_user', institution },
  };
  await assert.rejects(checkGuard(guard, assetUserRequest), ForbiddenError);

  const wrongScopeRequest = {
    apiToken: { scopes: ['assignments:read'] },
    method: 'GET',
    user: { role: 'asset_manager', institution },
  };
  await assert.rejects(checkGuard(guard, wrongScopeRequest), ForbiddenError);

  const mutationRequest = {
    apiToken: token,
    method: 'PATCH',
    user: { role: 'asset_manager', institution },
  };
  await assert.rejects(checkGuard(guard, mutationRequest), ForbiddenError);
});
