import { afterAll, beforeEach, describe, expect, test } from '@jest/globals';
import jwt from 'jsonwebtoken';
import { clearDatabase, connect, disconnect } from './helpers/db.mjs';
import { createAsset, createUser } from './helpers/factories.mjs';
import { authTokensByRole } from './helpers/auth.mjs';

describe('test helpers', () => {
  beforeEach(async () => {
    await connect();
    await clearDatabase();
  });

  afterAll(async () => {
    await disconnect();
  });

  test('factories create valid app records and auth tokens for requested roles', async () => {
    const user = await createUser();
    const asset = await createAsset();
    const tokens = authTokensByRole();

    expect(user.role).toBe('admin');
    expect(asset.category).toBe('Laptop');
    expect(Object.keys(tokens)).toEqual([
      'Admin',
      'AssetManager',
      'DepartmentHead',
      'Employee',
      'Auditor',
    ]);
    expect(Object.entries(tokens).map(([role, token]) => [role, jwt.decode(token).role])).toEqual([
      ['Admin', 'Admin'],
      ['AssetManager', 'AssetManager'],
      ['DepartmentHead', 'DepartmentHead'],
      ['Employee', 'Employee'],
      ['Auditor', 'Auditor'],
    ]);
  });
});
