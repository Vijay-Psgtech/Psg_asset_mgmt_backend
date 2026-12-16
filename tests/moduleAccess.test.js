const test = require('node:test');
const assert = require('node:assert/strict');
const { MODULES, MODULE_KEYS } = require('../utils/moduleCatalog');
const { requireEnabledModule, update } = require('../controllers/moduleController');
const Institution = require('../models/Institution');

test('module catalog only contains unique code-defined modules', () => {
  const keys = MODULES.map((module) => module.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.length > 0);
  assert.equal(MODULE_KEYS.has('arbitrary-plugin'), false);
  for (const key of ['approvals', 'vendors', 'endpoint-inventory', 'setup-config', 'tickets']) {
    assert.equal(MODULE_KEYS.has(key), true);
  }
  assert.deepEqual(MODULES.find((module) => module.key === 'changes').requires, ['approvals']);
});

test('module gate blocks a module disabled for the active institution', async () => {
  let forwardedError;
  await requireEnabledModule('reports')(
    { user: { role: 'admin', institution: { _id: 'institution-1', disabledModules: ['reports'] } }, query: {}, body: {} },
    {},
    (error) => { forwardedError = error; }
  );
  assert.equal(forwardedError?.status, 403);
});

test('module gate permits enabled modules without a stored override', async () => {
  let continued = false;
  await requireEnabledModule('assets')(
    { user: { role: 'admin', institution: { _id: 'institution-1', disabledModules: [] } }, query: {}, body: {} },
    {},
    (error) => { assert.equal(error, undefined); continued = true; }
  );
  assert.equal(continued, true);
});

test('module updates reject keys not in the installed catalog', async () => {
  let forwardedError;
  await update(
    {
      user: { _id: 'admin-1', role: 'superadmin', institution: 'institution-1' },
      query: {},
      body: { key: 'arbitrary-plugin', enabled: true },
    },
    {},
    (error) => { forwardedError = error; }
  );
  assert.equal(forwardedError?.status, 404);
});

test('module updates cannot disable the required dashboard', async () => {
  let forwardedError;
  await update(
    {
      user: { _id: 'admin-1', role: 'superadmin', institution: 'institution-1' },
      query: {},
      body: { key: 'dashboard', enabled: false },
    },
    {},
    (error) => { forwardedError = error; }
  );
  assert.equal(forwardedError?.status, 400);
});

test('module updates enforce declared workflow dependencies', async () => {
  const originalFindById = Institution.findById;
  Institution.findById = () => ({ select: async () => ({ disabledModules: ['approvals'] }) });
  let enableError;
  try {
    await update(
      {
        user: { _id: 'admin-1', role: 'admin', institution: 'institution-1' },
        query: {},
        body: { key: 'changes', enabled: true },
      },
      {},
      (error) => { enableError = error; }
    );
  } finally {
    Institution.findById = originalFindById;
  }
  assert.equal(enableError?.status, 400);
});
