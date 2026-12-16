const test = require('node:test');
const assert = require('node:assert/strict');
const Institution = require('../models/Institution');
const Ticket = require('../models/Ticket');
const User = require('../models/User');
const kitController = require('../controllers/kitController');
const maintenanceController = require('../controllers/maintenanceController');
const ticketController = require('../controllers/ticketController');
const userAdminController = require('../controllers/userAdminController');

test('rejects non-boolean kit and maintenance flags', async () => {
  let kitError;
  await kitController.create({ body: { active: 'false' } }, {}, (error) => { kitError = error; });
  assert.equal(kitError.status, 400);

  let maintenanceError;
  await maintenanceController.createMaintenanceRecord(
    { body: { assetId: 'asset-id', title: 'Checkup', recurring: 'false' } },
    {},
    (error) => { maintenanceError = error; }
  );
  assert.equal(maintenanceError.status, 400);
});

test('rejects non-boolean account status updates', async () => {
  const originalFindById = User.findById;
  const user = {
    _id: { equals: () => false },
    role: 'asset_user',
    deletedAt: null,
  };
  User.findById = () => ({ select: async () => user });

  try {
    let forwardedError;
    await userAdminController.update(
      { params: { id: 'target-user' }, body: { active: 'false' }, user: { role: 'superadmin', _id: {} } },
      {},
      (error) => { forwardedError = error; }
    );
    assert.equal(forwardedError.status, 400);
  } finally {
    User.findById = originalFindById;
  }
});

test('validates a support group even when the ticket priority is unchanged', async () => {
  const originalFindOne = Ticket.findOne;
  const originalFindById = Institution.findById;
  const ticket = {
    _id: 'ticket-id',
    institution: 'institution-id',
    priority: 'normal',
    supportGroup: 'Existing',
    status: 'open',
    comments: [],
    save: async () => {},
  };
  Ticket.findOne = async () => ticket;
  Institution.findById = () => ({
    select: async () => ({ configuration: { supportGroups: ['Support'] } }),
  });

  try {
    let forwardedError;
    await ticketController.update(
      {
        params: { id: 'ticket-id' },
        body: { supportGroup: 'Unconfigured' },
        user: { _id: 'admin-id', name: 'Admin', role: 'admin', institution: 'institution-id' },
      },
      {},
      (error) => { forwardedError = error; }
    );
    assert.equal(forwardedError.status, 400);
    assert.equal(ticket.supportGroup, 'Existing');
  } finally {
    Ticket.findOne = originalFindOne;
    Institution.findById = originalFindById;
  }
});
