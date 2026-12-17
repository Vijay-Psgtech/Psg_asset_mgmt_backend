const test = require('node:test');
const assert = require('node:assert/strict');
const {
  institutionConfigurationSchema,
  loginSchema,
  permissionGroupSchema,
} = require('../utils/schemas');

test('validates institution tag, QR label, and acceptance settings', () => {
  const parsed = institutionConfigurationSchema.safeParse({
    assetTag: { prefix: 'PSG-', digits: 8, nextNumber: 120 },
    labelTemplate: { columns: 3, rows: 4, widthMm: 60, heightMm: 35, showCategory: false },
    generalSettings: { requireAssetAcceptance: true },
  });
  assert.equal(parsed.success, true);

  const invalid = institutionConfigurationSchema.safeParse({ assetTag: { prefix: 'bad/prefix' } });
  assert.equal(invalid.success, false);
});

test('validates permission groups against installed module keys and unique members', () => {
  const valid = permissionGroupSchema.safeParse({
    name: 'Inventory reviewers',
    modules: ['assets', 'inventory'],
    permissions: ['assets.create', 'assignments.checkout'],
    memberIds: ['507f1f77bcf86cd799439011'],
  });
  assert.equal(valid.success, true);
  assert.equal(permissionGroupSchema.safeParse({ name: 'Bad action', permissions: ['assets.ownEverything'] }).success, false);
  assert.equal(permissionGroupSchema.safeParse({
    name: 'Bad group',
    modules: ['unknown-module'],
  }).success, false);
});

test('defaults the login source to local while permitting LDAP authentication', () => {
  assert.equal(loginSchema.parse({ email: 'user@example.test', password: 'pass' }).authSource, 'local');
  assert.equal(loginSchema.parse({ email: 'user@example.test', password: 'pass', authSource: 'ldap' }).authSource, 'ldap');
});
