const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateAssetSerialIndexes } = require('../scripts/migrateAssetSerialIndexes');

test('serial index migration reports institution-local duplicates without changing data', async () => {
  let writeCount = 0;
  const collection = {
    find: () => ({
      toArray: async () => [
        { _id: 'one', institution: 'school-a', serialNumber: 'ABC-123' },
        { _id: 'two', institution: 'school-a', serialNumber: ' abc-123 ' },
        { _id: 'three', institution: 'school-b', serialNumber: 'ABC-123' },
      ],
    }),
    bulkWrite: async () => { writeCount += 1; },
    createIndex: async () => { writeCount += 1; },
  };

  const result = await migrateAssetSerialIndexes(collection, { apply: true });

  assert.equal(result.duplicates.length, 1);
  assert.equal(result.applied, false);
  assert.equal(writeCount, 0);
});

test('serial index migration backfills normalized values and creates a partial unique index', async () => {
  let updates;
  let createdIndex;
  const collection = {
    find: () => ({
      toArray: async () => [
        { _id: 'one', institution: 'school-a', serialNumber: ' AbC-123 ' },
        { _id: 'two', institution: 'school-b', serialNumber: 'ABC-123' },
      ],
    }),
    bulkWrite: async (operations) => { updates = operations; },
    createIndex: async (key, options) => { createdIndex = { key, options }; },
  };

  const result = await migrateAssetSerialIndexes(collection, { apply: true });

  assert.equal(result.applied, true);
  assert.deepEqual(updates.map((operation) => operation.updateOne.update.$set.serialNumberNormalized), ['abc-123', 'abc-123']);
  assert.equal(createdIndex.options.unique, true);
  assert.equal(createdIndex.options.partialFilterExpression.serialNumberNormalized.$type, 'string');
});

test('serial index migration skips serials that normalize to empty', async () => {
  let updates;
  const collection = {
    find: () => ({
      toArray: async () => [
        { _id: 'one', institution: 'school-a', serialNumber: '   ' },
        { _id: 'two', institution: 'school-a', serialNumber: 'ABC-123' },
      ],
    }),
    bulkWrite: async (operations) => { updates = operations; },
    createIndex: async () => {},
  };

  const result = await migrateAssetSerialIndexes(collection, { apply: true });

  assert.equal(result.applied, true);
  assert.equal(result.scanned, 2);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].updateOne.update.$set.serialNumberNormalized, 'abc-123');
});
