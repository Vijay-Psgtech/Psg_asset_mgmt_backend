import { describe, expect, it } from '@jest/globals';
import {
  assetListQuerySchema,
  createAssetSchema,
  updateAssetSchema,
  warrantyReminderQuerySchema,
} from '../utils/schemas.js';

describe('asset validators', () => {
  it('requires a name and accepts an institution-configured category value', () => {
    expect(createAssetSchema.safeParse({}).success).toBe(false);
    expect(createAssetSchema.safeParse({ name: 'Laptop' }).success).toBe(false);
    expect(createAssetSchema.safeParse({ name: 'Laptop', category: 'Unknown' }).success).toBe(true);
    expect(createAssetSchema.safeParse({ name: 'Laptop', category: 'Laptop' }).success).toBe(true);
  });

  it('accepts zero purchase cost and rejects a negative cost', () => {
    const base = { name: 'Laptop', category: 'Laptop' };

    expect(createAssetSchema.safeParse({ ...base, purchaseCost: 0 }).success).toBe(true);
    expect(createAssetSchema.safeParse({ ...base, purchaseCost: -0.01 }).success).toBe(false);
  });

  it('accepts valid status and warranty expiry values and rejects invalid ones', () => {
    const base = { name: 'Laptop', category: 'Laptop' };

    expect(createAssetSchema.safeParse({
      ...base,
      status: 'in_maintenance',
      warrantyExpiry: '2030-01-01T00:00:00.000Z',
    }).success).toBe(true);
    expect(createAssetSchema.safeParse({ ...base, status: 'pending' }).success).toBe(false);
    expect(createAssetSchema.safeParse({ ...base, warrantyExpiry: 'not-a-date' }).success).toBe(false);
  });

  it('preserves partial update semantics', () => {
    expect(updateAssetSchema.safeParse({}).success).toBe(true);
    expect(updateAssetSchema.safeParse({ status: 'retired' }).success).toBe(true);
    expect(updateAssetSchema.safeParse({ category: 'Unknown' }).success).toBe(true);
  });

  it('applies list defaults and enforces pagination boundaries', () => {
    expect(assetListQuerySchema.parse({})).toMatchObject({ page: 1, limit: 20 });
    expect(assetListQuerySchema.safeParse({ page: 1, limit: 100 }).success).toBe(true);
    expect(assetListQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(assetListQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  });

  it('accepts warranty reminder days from 1 through 365 only', () => {
    expect(warrantyReminderQuerySchema.parse({}).days).toBe(30);
    expect(warrantyReminderQuerySchema.safeParse({ days: '1' }).success).toBe(true);
    expect(warrantyReminderQuerySchema.safeParse({ days: '365' }).success).toBe(true);
    expect(warrantyReminderQuerySchema.safeParse({ days: '0' }).success).toBe(false);
    expect(warrantyReminderQuerySchema.safeParse({ days: '366' }).success).toBe(false);
  });
});
