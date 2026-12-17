import { afterAll, afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Asset = require('../models/Asset');
const Institution = require('../models/Institution');
const Vendor = require('../models/Vendor');
const assetTagUtils = require('../utils/assetTag');
const auditUtils = require('../utils/audit');
const QRCode = require('qrcode');

const originalNextAssetTag = assetTagUtils.nextAssetTag;
const originalRecordAudit = auditUtils.recordAudit;
assetTagUtils.nextAssetTag = jest.fn();
auditUtils.recordAudit = jest.fn();

const controller = require('../controllers/assetController');
const institutionId = '64f8ff7f2e7f6d0012345678';
const userId = '64f8ff7f2e7f6d0012345679';

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    send: jest.fn(),
  };
}

function run(handler, req, res = response()) {
  const next = jest.fn();
  return handler(req, res, next).then(() => ({ res, next }));
}

afterEach(() => {
  jest.restoreAllMocks();
  assetTagUtils.nextAssetTag.mockReset();
  auditUtils.recordAudit.mockReset();
});

beforeEach(() => {
  assetTagUtils.nextAssetTag.mockResolvedValue('AST-000042');
  auditUtils.recordAudit.mockResolvedValue(undefined);
  jest.spyOn(Institution, 'findById').mockReturnValue({
    select: jest.fn().mockResolvedValue({
      configuration: { assetCategories: Asset.CATEGORIES, assetCustomFields: [] },
    }),
  });
});

afterAll(() => {
  assetTagUtils.nextAssetTag = originalNextAssetTag;
  auditUtils.recordAudit = originalRecordAudit;
});

describe('asset controller', () => {
  it('lists assets using the tenant, filters, pagination, sorting, and populate arguments', async () => {
    const items = [{ assetTag: 'AST-000001' }];
    const query = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      populate: jest.fn(),
    };
    query.populate
      .mockReturnValueOnce(query)
      .mockReturnValueOnce(query)
      .mockResolvedValueOnce(items);
    const find = jest.spyOn(Asset, 'find').mockReturnValue(query);
    const countDocuments = jest.spyOn(Asset, 'countDocuments').mockResolvedValue(1);
    const req = {
      user: { role: 'admin', institution: institutionId },
      query: { search: 'ThinkPad', category: 'Laptop', status: 'available', page: '2', limit: '5', sort: 'name' },
    };
    const { res, next } = await run(controller.list, req);

    expect(next).not.toHaveBeenCalled();
    expect(find).toHaveBeenCalledWith({
      institution: institutionId,
      category: 'Laptop',
      status: 'available',
      $text: { $search: 'ThinkPad' },
    });
    expect(query.sort).toHaveBeenCalledWith('name');
    expect(query.skip).toHaveBeenCalledWith(5);
    expect(query.limit).toHaveBeenCalledWith(5);
    expect(query.populate).toHaveBeenNthCalledWith(1, { path: 'institution', select: 'name code' });
    expect(query.populate).toHaveBeenNthCalledWith(2, {
      path: 'currentAssignment',
      select: 'assignedTo checkoutDate dueDate status',
    });
    expect(query.populate).toHaveBeenNthCalledWith(3, { path: 'locationRecord', select: 'name type parent' });
    expect(countDocuments).toHaveBeenCalledWith(find.mock.calls[0][0]);
    expect(res.json).toHaveBeenCalledWith({
      items,
      pagination: { page: 2, limit: 5, total: 1, pages: 1 },
    });
  });

  it('creates an asset and verifies generated tag, QR code, saved record, and audit arguments', async () => {
    const save = jest.spyOn(Asset.prototype, 'save').mockResolvedValue(undefined);
    const qr = jest.spyOn(QRCode, 'toDataURL').mockResolvedValue('data:image/png;base64,test');
    const vendorQuery = { select: jest.fn().mockResolvedValue({ name: 'Acme' }) };
    const findVendor = jest.spyOn(Vendor, 'findOne').mockReturnValue(vendorQuery);
    const req = {
      user: { _id: userId, role: 'admin', institution: institutionId },
      body: {
        name: 'Test Laptop',
        category: 'Laptop',
        vendorId: '64f8ff7f2e7f6d0012345680',
      },
      query: {},
    };
    const { res, next } = await run(controller.create, req);

    expect(next).not.toHaveBeenCalled();
    expect(findVendor).toHaveBeenCalledWith({
      _id: req.body.vendorId,
      institution: institutionId,
    });
    expect(vendorQuery.select).toHaveBeenCalledWith('name');
    expect(assetTagUtils.nextAssetTag).toHaveBeenCalledWith({ institutionId });
    expect(qr).toHaveBeenCalledWith(
      expect.stringContaining('"assetTag":"AST-000042"'),
      { margin: 1, width: 300 }
    );
    expect(save).toHaveBeenCalledTimes(1);
    const savedAsset = save.mock.contexts[0];
    expect(savedAsset).toMatchObject({
      name: 'Test Laptop',
      category: 'Laptop',
      vendor: 'Acme',
      assetTag: 'AST-000042',
      institution: expect.objectContaining({ toString: expect.any(Function) }),
    });
    expect(savedAsset.qrCode).toBe('data:image/png;base64,test');
    expect(auditUtils.recordAudit).toHaveBeenCalledWith(expect.objectContaining({
      req,
      action: 'create',
      entityType: 'Asset',
      entityId: savedAsset._id,
      entityLabel: 'AST-000042',
      changes: { after: expect.any(Object) },
    }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ asset: savedAsset });
  });

  it('rejects categories and custom fields not configured for the institution', async () => {
    const select = jest.fn().mockResolvedValue({
      configuration: {
        assetCategories: ['Laptop'],
        assetCustomFields: [{ key: 'purchaseOrder', label: 'Purchase order', type: 'text', required: true, options: [] }],
      },
    });
    Institution.findById.mockReturnValueOnce({ select });
    const save = jest.spyOn(Asset.prototype, 'save');
    const { next: invalidCategoryNext } = await run(controller.create, {
      user: { _id: userId, role: 'admin', institution: institutionId },
      body: { name: 'Test device', category: 'Unknown' },
      query: {},
    });
    expect(invalidCategoryNext).toHaveBeenCalledWith(expect.objectContaining({
      name: 'ValidationError',
      message: 'Choose a configured asset category',
    }));
    expect(save).not.toHaveBeenCalled();

    Institution.findById.mockReturnValueOnce({ select });
    const { next: invalidFieldNext } = await run(controller.create, {
      user: { _id: userId, role: 'admin', institution: institutionId },
      body: { name: 'Test device', category: 'Laptop', customFields: { unknown: 'value' } },
      query: {},
    });
    expect(invalidFieldNext).toHaveBeenCalledWith(expect.objectContaining({
      name: 'ValidationError',
      message: 'Unknown custom asset field: unknown',
    }));
    expect(save).not.toHaveBeenCalled();

    Institution.findById.mockReturnValueOnce({ select });
    const { next: missingRequiredFieldNext } = await run(controller.create, {
      user: { _id: userId, role: 'admin', institution: institutionId },
      body: { name: 'Test device', category: 'Laptop' },
      query: {},
    });
    expect(missingRequiredFieldNext).toHaveBeenCalledWith(expect.objectContaining({
      name: 'ValidationError',
      message: 'Purchase order is required',
    }));
    expect(save).not.toHaveBeenCalled();
  });

  it('passes duplicate-key save errors to the error middleware without auditing', async () => {
    const duplicateError = Object.assign(new Error('Duplicate asset tag'), { code: 11000 });
    jest.spyOn(Asset.prototype, 'save').mockRejectedValue(duplicateError);
    jest.spyOn(QRCode, 'toDataURL').mockResolvedValue('data:image/png;base64,test');
    const req = {
      user: { _id: userId, role: 'admin', institution: institutionId },
      body: { name: 'Test Laptop', category: 'Laptop' },
      query: {},
    };
    const { res, next } = await run(controller.create, req);

    expect(next).toHaveBeenCalledWith(duplicateError);
    expect(res.status).not.toHaveBeenCalled();
    expect(auditUtils.recordAudit).not.toHaveBeenCalled();
  });

  it('forwards a not-found error when the requested asset does not exist', async () => {
    const query = { populate: jest.fn().mockReturnThis() };
    query.populate.mockReturnValueOnce(query).mockResolvedValueOnce(null);
    const findById = jest.spyOn(Asset, 'findById').mockReturnValue(query);
    const req = {
      user: { role: 'admin', institution: institutionId },
      params: { id: '64f8ff7f2e7f6d0012345681' },
    };
    const { next } = await run(controller.getById, req);

    expect(findById).toHaveBeenCalledWith(req.params.id);
    expect(query.populate).toHaveBeenCalledWith('currentAssignment');
    expect(query.populate).toHaveBeenCalledWith('locationRecord', 'name type parent');
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      name: 'NotFoundError',
      status: 404,
      message: 'Asset not found',
    }));
  });

  it('propagates dependency failures unchanged', async () => {
    const databaseError = new Error('database unavailable');
    jest.spyOn(Asset, 'findById').mockImplementation(() => {
      throw databaseError;
    });
    const { next } = await run(controller.getById, {
      user: { role: 'admin', institution: institutionId },
      params: { id: '64f8ff7f2e7f6d0012345681' },
    });

    expect(next).toHaveBeenCalledWith(databaseError);
  });

  it('does not create an asset when no tenant institution is available', async () => {
    const findById = jest.spyOn(Asset, 'findById');
    const { next } = await run(controller.create, {
      user: { _id: userId, role: 'admin', institution: null },
      body: { name: 'Test Laptop', category: 'Laptop' },
      query: {},
    });

    expect(findById).not.toHaveBeenCalled();
    expect(assetTagUtils.nextAssetTag).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      name: 'ForbiddenError',
      status: 403,
    }));
  });
});
