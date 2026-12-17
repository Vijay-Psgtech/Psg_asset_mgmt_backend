const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { requireAuth, requirePermission } = require('../middleware/auth');

const requestWithToken = (token) => ({ headers: { authorization: `Bearer ${token}` } });

test('forwards user lookup failures instead of reporting them as invalid credentials', async () => {
  const originalFindById = User.findById;
  const originalSecret = process.env.JWT_ACCESS_SECRET;
  const databaseError = new Error('database unavailable');
  process.env.JWT_ACCESS_SECRET = 'test-access-secret';
  User.findById = () => ({ populate: async () => { throw databaseError; } });

  try {
    const token = jwt.sign({ sub: '000000000000000000000001' }, process.env.JWT_ACCESS_SECRET);
    let forwardedError;
    await requireAuth(requestWithToken(token), {}, (error) => { forwardedError = error; });
    assert.equal(forwardedError, databaseError);
  } finally {
    User.findById = originalFindById;
    if (originalSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = originalSecret;
  }
});

test('rejects deleted accounts even when their active flag is still true', async () => {
  const originalFindById = User.findById;
  const originalSecret = process.env.JWT_ACCESS_SECRET;
  process.env.JWT_ACCESS_SECRET = 'test-access-secret';
  User.findById = () => ({
    populate: async () => ({ active: true, deletedAt: new Date() }),
  });

  try {
    const token = jwt.sign({ sub: '000000000000000000000001' }, process.env.JWT_ACCESS_SECRET);
    let forwardedError;
    await requireAuth(requestWithToken(token), {}, (error) => { forwardedError = error; });
    assert.equal(forwardedError.status, 401);
    assert.equal(forwardedError.message, 'Account not found or disabled');
  } finally {
    User.findById = originalFindById;
    if (originalSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = originalSecret;
  }
});

test('reports missing token configuration as a server error', async () => {
  const originalSecret = process.env.JWT_ACCESS_SECRET;
  delete process.env.JWT_ACCESS_SECRET;

  try {
    let forwardedError;
    await requireAuth(requestWithToken('any-token'), {}, (error) => { forwardedError = error; });
    assert.equal(forwardedError.status, undefined);
    assert.equal(forwardedError.message, 'Access token verification is not configured');
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = originalSecret;
  }
});

test('grants custom action permissions only from a group in the active institution', () => {
  const middleware = requirePermission('assets.create', ['admin']);
  const user = {
    role: 'employee',
    institution: { _id: '507f1f77bcf86cd799439011' },
    permissionGroups: [{ institution: { _id: '507f1f77bcf86cd799439011' }, permissions: ['assets.create'] }],
  };
  let allowed = false;
  middleware({ user }, {}, (error) => { if (error) throw error; allowed = true; });
  assert.equal(allowed, true);

  let denied;
  middleware({ user: { ...user, permissionGroups: [{ institution: { _id: '507f1f77bcf86cd799439012' }, permissions: ['assets.create'] }] } }, {}, (error) => { denied = error; });
  assert.equal(denied.status, 403);
});
