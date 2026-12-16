const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const Institution = require('../models/Institution');
const { nextAssetTag } = require('../utils/assetTag');

test('asset tag sequence is based on the largest numeric tag, scoped to institution', async () => {
  const originalAggregate = Asset.aggregate;
  const originalFindById = Institution.findById;
  const institutionId = new mongoose.Types.ObjectId();
  let pipeline;
  Institution.findById = () => ({ select: () => ({ lean: async () => ({ configuration: {} }) }) });
  Asset.aggregate = async (value) => {
    pipeline = value;
    return [{ numericSuffix: 1000000 }];
  };

  try {
    assert.equal(await nextAssetTag({ institutionId: institutionId.toString() }), 'AST-1000001');
  } finally {
    Asset.aggregate = originalAggregate;
    Institution.findById = originalFindById;
  }

  assert.deepEqual(pipeline[0], {
    $match: { assetTag: /^AST-(\d+)$/, institution: institutionId },
  });
  assert.deepEqual(pipeline.at(-1), { $limit: 1 });
});

test('asset tag sequence respects configured prefix, number width, and next-number floor', async () => {
  const originalAggregate = Asset.aggregate;
  const originalFindById = Institution.findById;
  let pipeline;
  Institution.findById = () => ({ select: () => ({ lean: async () => ({ configuration: { assetTag: { prefix: 'PSG', digits: 4, nextNumber: 25 } } }) }) });
  Asset.aggregate = async (value) => {
    pipeline = value;
    return [{ numericSuffix: 12 }];
  };

  try {
    assert.equal(await nextAssetTag({ institutionId: new mongoose.Types.ObjectId().toString() }), 'PSG0025');
  } finally {
    Asset.aggregate = originalAggregate;
    Institution.findById = originalFindById;
  }

  assert.deepEqual(pipeline[0].$match.assetTag, /^PSG(\d+)$/);
  assert.equal(pipeline[1].$project.numericSuffix.$convert.input.$substrCP[1], 3);
});
