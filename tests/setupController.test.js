const test = require('node:test');
const assert = require('node:assert/strict');
const Asset = require('../models/Asset');
const Institution = require('../models/Institution');
const setupController = require('../controllers/setupController');

test('prevents removing an asset category while assets still use it', async () => {
  const originalFindById = Institution.findById;
  const originalAssetExists = Asset.exists;
  let forwardedError;
  Institution.findById = () => ({
    select: async () => ({ configuration: { assetCategories: ['Laptop', 'Workstation'] } }),
  });
  Asset.exists = async (filter) => filter.category.$in.includes('Workstation');

  try {
    await setupController.update({
      user: { role: 'admin', institution: '64f8ff7f2e7f6d0012345678' },
      body: { assetCategories: ['Laptop'] },
    }, {}, (error) => { forwardedError = error; });

    assert.equal(forwardedError?.name, 'ConflictError');
    assert.equal(forwardedError?.message, 'Categories assigned to inventory items cannot be removed');
  } finally {
    Institution.findById = originalFindById;
    Asset.exists = originalAssetExists;
  }
});
