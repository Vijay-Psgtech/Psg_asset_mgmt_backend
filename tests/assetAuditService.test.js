const test = require('node:test');
const assert = require('node:assert/strict');
const Asset = require('../models/Asset');
const Institution = require('../models/Institution');
const { ForbiddenError, NotFoundError } = require('../utils/errors');
const { getDueAssets } = require('../services/assetAudit.service');

test('lists due assets using institution interval and respects explicit due-date overrides', async () => {
  const originalFindById = Institution.findById;
  const originalAssetFind = Asset.find;
  const intervalDays = 30;
  const now = Date.now();
  const dueItems = [
    {
      _id: 'asset-1',
      nextAuditAt: new Date(now - 1000),
      lastAuditedAt: new Date(now - 120 * 24 * 60 * 60 * 1000),
      createdAt: new Date(now - 200 * 24 * 60 * 60 * 1000),
    },
    {
      _id: 'asset-2',
      nextAuditAt: null,
      lastAuditedAt: new Date(now - 60 * 24 * 60 * 60 * 1000),
      createdAt: new Date(now - 100 * 24 * 60 * 60 * 1000),
    },
  ];
  let assetQuery;
  Institution.findById = () => ({
    select() { return this; },
    lean: async () => ({ configuration: { auditIntervalDays: intervalDays } }),
  });
  Asset.find = (query) => {
    assetQuery = query;
    return {
      select() { return this; },
      sort() { return this; },
      lean: async () => dueItems,
    };
  };

  try {
    const result = await getDueAssets({ institution: 'institution-1' });
    assert.equal(result.intervalDays, intervalDays);
    assert.deepEqual(result.items.map((asset) => asset._id), ['asset-1', 'asset-2']);
    assert.equal(result.items[0].auditDueAt, dueItems[0].nextAuditAt);
    assert.equal(
      result.items[1].auditDueAt.getTime(),
      dueItems[1].lastAuditedAt.getTime() + intervalDays * 24 * 60 * 60 * 1000,
    );
    assert.equal(assetQuery.institution, 'institution-1');
    assert.deepEqual(assetQuery.status.$nin, ['archived', 'deleted', 'disposed']);
    assert.equal(assetQuery.$or.length, 3);
  } finally {
    Institution.findById = originalFindById;
    Asset.find = originalAssetFind;
  }
});

test('fails explicitly when the institution does not exist', async () => {
  const originalFindById = Institution.findById;
  Institution.findById = () => ({
    select() { return this; },
    lean: async () => null,
  });

  try {
    await assert.rejects(getDueAssets({ institution: 'missing-institution' }), NotFoundError);
  } finally {
    Institution.findById = originalFindById;
  }
});

test('requires a selected institution before querying due assets', async () => {
  await assert.rejects(getDueAssets({ institution: null }), ForbiddenError);
});
