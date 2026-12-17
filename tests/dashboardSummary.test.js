const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const Assignment = require('../models/Assignment');
const Accessory = require('../models/Accessory');
const Consumable = require('../models/Consumable');
const Component = require('../models/Component');
const License = require('../models/License');
const User = require('../models/User');
const Ticket = require('../models/Ticket');
const Institution = require('../models/Institution');
const Maintenance = require('../models/Maintenance');
const dashboardController = require('../controllers/dashboardController');

function mockMethod(target, method, implementation, restore) {
  const original = target[method];
  target[method] = implementation;
  restore.push(() => { target[method] = original; });
}

function setupDashboardMocks(disabledModules = []) {
  const restore = [];
  const institutionId = new mongoose.Types.ObjectId();
  let ticketAggregationCalled = false;
  mockMethod(Institution, 'findById', () => ({
    select() { return this; },
    lean: async () => ({ disabledModules }),
  }), restore);
  mockMethod(Asset, 'countDocuments', async () => 12, restore);
  mockMethod(Asset, 'aggregate', async (pipeline) => (
    pipeline[1].$group._id === '$status'
      ? [{ _id: 'available', count: 8 }, { _id: 'assigned', count: 4 }]
      : [{ _id: 'Laptop', count: 8 }, { _id: 'Monitor', count: 4 }]
  ), restore);
  mockMethod(Assignment, 'countDocuments', async (query) => query.status === 'assigned' ? 4 : 1, restore);
  mockMethod(License, 'countDocuments', async () => 3, restore);
  mockMethod(Accessory, 'countDocuments', async () => 2, restore);
  mockMethod(Consumable, 'countDocuments', async () => 1, restore);
  mockMethod(Component, 'countDocuments', async () => 7, restore);
  mockMethod(User, 'countDocuments', async () => 5, restore);
  mockMethod(Maintenance, 'countDocuments', async () => 2, restore);
  mockMethod(Ticket, 'aggregate', async () => {
    ticketAggregationCalled = true;
    return [
      { _id: 'open', count: 2 },
      { _id: 'in_progress', count: 3 },
      { _id: 'waiting', count: 1 },
      { _id: 'resolved', count: 4 },
    ];
  }, restore);
  return { institutionId, restore, ticketAggregationCalled: () => ticketAggregationCalled };
}

async function getSummary(institutionId) {
  let body;
  let failure;
  await dashboardController.getSummary(
    { user: { role: 'admin', institution: { _id: institutionId } } },
    { json(value) { body = value; } },
    (error) => { failure = error; },
  );
  if (failure) throw failure;
  return body;
}

test('dashboard summary returns asset totals and a live ticket status breakdown', async () => {
  const { institutionId, restore, ticketAggregationCalled } = setupDashboardMocks();
  try {
    const summary = await getSummary(institutionId);
    assert.equal(summary.totalAssets, 12);
    assert.equal(summary.totals.components, 7);
    assert.equal(summary.ticketDashboardEnabled, true);
    assert.equal(summary.openTickets, 6);
    assert.deepEqual(summary.ticketsByStatus, {
      open: 2,
      in_progress: 3,
      waiting: 1,
      resolved: 4,
      closed: 0,
    });
    assert.equal(ticketAggregationCalled(), true);
  } finally {
    restore.reverse().forEach((restoreMethod) => restoreMethod());
  }
});

test('dashboard summary omits ticket metrics when the institution disables tickets', async () => {
  const { institutionId, restore, ticketAggregationCalled } = setupDashboardMocks(['tickets']);
  try {
    const summary = await getSummary(institutionId);
    assert.equal(summary.ticketDashboardEnabled, false);
    assert.equal(summary.openTickets, 0);
    assert.deepEqual(summary.ticketsByStatus, {
      open: 0,
      in_progress: 0,
      waiting: 0,
      resolved: 0,
      closed: 0,
    });
    assert.equal(ticketAggregationCalled(), false);
  } finally {
    restore.reverse().forEach((restoreMethod) => restoreMethod());
  }
});
