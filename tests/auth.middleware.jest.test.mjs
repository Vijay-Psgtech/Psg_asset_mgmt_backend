import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';

const require = createRequire(import.meta.url);
const User = require('../models/User');
const { requireAuth, requireRole } = require('../middleware/auth');

const accessSecret = 'jest-auth-test-secret';
const roleNames = ['admin', 'superadmin', 'asset_user', 'service_technician'];

function requestWithToken(token) {
  return { headers: token ? { authorization: `Bearer ${token}` } : {} };
}

function validToken(sub = '64f8ff7f2e7f6d0012345678', payload = {}) {
  return jwt.sign({ sub, ...payload }, accessSecret, { expiresIn: '5m' });
}

beforeEach(() => {
  process.env.JWT_ACCESS_SECRET = accessSecret;
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('authentication middleware', () => {
  it('rejects a missing bearer token', async () => {
    const next = jest.fn();

    await requireAuth(requestWithToken(), {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      name: 'UnauthorizedError',
      status: 401,
      message: 'Missing access token',
    }));
  });

  it.each([
    ['malformed token', 'not.a.valid-token'],
    ['expired token', jwt.sign({ sub: '64f8ff7f2e7f6d0012345678', exp: 1 }, accessSecret)],
  ])('rejects a %s', async (_label, token) => {
    const next = jest.fn();

    await requireAuth(requestWithToken(token), {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      name: 'UnauthorizedError',
      status: 401,
      message: 'Invalid or expired access token',
    }));
  });

  it.each(roleNames)('authenticates an active %s account from the database', async (role) => {
    const institution = { _id: '64f8ff7f2e7f6d0012345679' };
    const user = { _id: '64f8ff7f2e7f6d0012345678', role, active: true, institution, institutions: [] };
    const populate = jest.fn().mockResolvedValue(user);
    const findById = jest.spyOn(User, 'findById').mockReturnValue({ populate });
    const req = requestWithToken(validToken(user._id, { role }));
    const next = jest.fn();

    await requireAuth(req, {}, next);

    expect(findById).toHaveBeenCalledWith(user._id);
    expect(populate).toHaveBeenCalledWith('institution institutions permissionGroups');
    expect(req.user).toBe(user);
    expect(req.institution).toBe(institution);
    expect(user.institutions).toContain(institution);
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects missing, deleted, or inactive database accounts', async () => {
    for (const user of [
      null,
      { deletedAt: new Date(), active: true },
      { deletedAt: null, active: false },
    ]) {
      const populate = jest.fn().mockResolvedValue(user);
      jest.spyOn(User, 'findById').mockReturnValueOnce({ populate });
      const next = jest.fn();

      await requireAuth(requestWithToken(validToken()), {}, next);

      expect(next).toHaveBeenCalledWith(expect.objectContaining({
        name: 'UnauthorizedError',
        status: 401,
      }));
    }
  });

  it('forwards database errors', async () => {
    const databaseError = new Error('database unavailable');
    const populate = jest.fn().mockRejectedValue(databaseError);
    jest.spyOn(User, 'findById').mockReturnValue({ populate });
    const next = jest.fn();

    await requireAuth(requestWithToken(validToken()), {}, next);

    expect(next).toHaveBeenCalledWith(databaseError);
  });
});

describe('authorization middleware', () => {
  it.each(roleNames)('permits a matching %s role', (role) => {
    const next = jest.fn();

    requireRole(role)({ user: { role } }, {}, next);

    expect(next).toHaveBeenCalledWith();
  });

  it.each(roleNames.filter((role) => !['admin', 'superadmin'].includes(role)))(
    'denies %s from the administrative asset route',
    (role) => {
      const next = jest.fn();

      requireRole('admin', 'superadmin')({ user: { role } }, {}, next);

      expect(next).toHaveBeenCalledWith(expect.objectContaining({
        name: 'ForbiddenError',
        status: 403,
      }));
    }
  );
});
