import { afterEach, describe, expect, it, jest } from '@jest/globals';
import mongoose from 'mongoose';
import AssetModel from '../models/Asset.js';

const Asset = AssetModel.default || AssetModel;

const validAsset = (overrides = {}) => ({
  institution: new mongoose.Types.ObjectId(),
  assetTag: 'AST-TEST-001',
  name: 'Test Laptop',
  category: 'Laptop',
  ...overrides,
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Asset model', () => {
  it('requires institution, assetTag, name, and category', async () => {
    const asset = new Asset({});

    await expect(asset.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({
        institution: expect.anything(),
        assetTag: expect.anything(),
        name: expect.anything(),
        category: expect.anything(),
      }),
    });
  });

  it('allows institution-defined categories while preserving lifecycle status validation', async () => {
    const asset = new Asset(validAsset({ category: 'Appliance', status: 'pending' }));
    let validationError;

    try {
      await asset.validate();
    } catch (error) {
      validationError = error;
    }

    expect(validationError.errors.category).toBeUndefined();
    expect(validationError.errors.status.kind).toBe('enum');
  });

  it('applies defaults and accepts a zero purchase cost', async () => {
    const asset = new Asset(validAsset({ purchaseCost: 0 }));

    await expect(asset.validate()).resolves.toBeUndefined();
    expect(asset.status).toBe('available');
    expect(asset.vendorId).toBeNull();
    expect(asset.currentAssignment).toBeNull();
    expect(asset.documents).toEqual([]);
    expect(asset.purchaseCost).toBe(0);
  });

  it('stores dynamic custom field values as asset data', async () => {
    const asset = new Asset(validAsset({
      category: 'Workstation',
      customFields: { purchaseOrder: 'PO-481', monitored: true },
    }));

    await expect(asset.validate()).resolves.toBeUndefined();
    expect(asset.toJSON().customFields).toEqual({ purchaseOrder: 'PO-481', monitored: true });
  });

  it('rejects a negative purchase cost', async () => {
    const asset = new Asset(validAsset({ purchaseCost: -0.01 }));

    await expect(asset.validate()).rejects.toMatchObject({
      errors: { purchaseCost: expect.objectContaining({ kind: 'min' }) },
    });
  });

  it('calculates the warranty virtual from warrantyExpiry', () => {
    const underWarranty = new Asset(validAsset({
      warrantyExpiry: new Date(Date.now() + 60_000),
    }));
    const expired = new Asset(validAsset({
      warrantyExpiry: new Date(Date.now() - 60_000),
    }));
    const noExpiry = new Asset(validAsset());

    expect(underWarranty.isUnderWarranty).toBe(true);
    expect(expired.isUnderWarranty).toBe(false);
    expect(noExpiry.isUnderWarranty).toBe(false);
  });

  it('serializes the warranty virtual and normalized institution reference', () => {
    const institution = new mongoose.Types.ObjectId();
    const asset = new Asset(validAsset({
      institution,
      warrantyExpiry: new Date(Date.now() + 60_000),
    }));
    const json = asset.toJSON();

    expect(json.isUnderWarranty).toBe(true);
    expect(json.institution).toEqual({
      _id: institution.toString(),
      id: institution.toString(),
    });
  });
});
