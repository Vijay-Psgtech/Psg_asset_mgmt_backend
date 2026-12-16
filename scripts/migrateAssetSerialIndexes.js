const mongoose = require('mongoose');

const normalizeSerialNumber = (value) => String(value || '').trim().toLocaleLowerCase('en-US');

async function migrateAssetSerialIndexes(collection, { apply = false } = {}) {
  const assets = await collection.find(
    { serialNumber: { $type: 'string', $ne: '' } },
    { projection: { _id: 1, institution: 1, serialNumber: 1 } },
  ).toArray();
  const groups = new Map();
  for (const asset of assets) {
    const serialNumberNormalized = normalizeSerialNumber(asset.serialNumber);
    if (!serialNumberNormalized) continue;
    const key = `${asset.institution}:${serialNumberNormalized}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(asset);
  }
  const nonEmptySerialAssets = assets.filter((asset) => normalizeSerialNumber(asset.serialNumber));
  const duplicates = [...groups.entries()]
    .filter(([, records]) => records.length > 1)
    .map(([key, records]) => ({
      institutionAndSerial: key,
      assetIds: records.map((record) => record._id.toString()),
    }));

  if (!apply || duplicates.length) {
    return { scanned: assets.length, duplicates, applied: false };
  }

  if (nonEmptySerialAssets.length) {
    await collection.bulkWrite(nonEmptySerialAssets.map((asset) => ({
      updateOne: {
        filter: { _id: asset._id },
        update: { $set: { serialNumberNormalized: normalizeSerialNumber(asset.serialNumber) } },
      },
    })));
  }
  await collection.createIndex(
    { institution: 1, serialNumberNormalized: 1 },
    {
      name: 'institution_serialNumberNormalized_unique',
      unique: true,
      partialFilterExpression: { serialNumberNormalized: { $type: 'string' } },
    },
  );
  return { scanned: assets.length, duplicates, applied: true };
}

async function main() {
  require('dotenv').config();
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not configured');
  await mongoose.connect(process.env.MONGO_URI);
  const apply = process.argv.includes('--apply');
  const result = await migrateAssetSerialIndexes(mongoose.connection.collection('assets'), { apply });
  console.log(JSON.stringify({ event: 'asset_serial_index_migration', database: mongoose.connection.name, ...result }));
  if (result.duplicates.length) process.exitCode = 2;
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(JSON.stringify({ event: 'asset_serial_index_migration_failed', errorName: error.name || 'Error', errorCode: error.code }));
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = { migrateAssetSerialIndexes };
