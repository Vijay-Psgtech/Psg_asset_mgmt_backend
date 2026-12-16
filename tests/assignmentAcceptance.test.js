const test = require('node:test');
const assert = require('node:assert/strict');
const Assignment = require('../models/Assignment');

test('assignments do not require acceptance unless the institution setting enables it', () => {
  const assignment = new Assignment({
    institution: '507f1f77bcf86cd799439011',
    asset: '507f191e810c19729de860ea',
    assignedTo: { name: 'Test User' },
  });
  assert.equal(assignment.acceptanceStatus, 'not_required');
  assert.equal(assignment.acceptedAt, null);
});

test('assignments support pending acceptance states', () => {
  const assignment = new Assignment({
    institution: '507f1f77bcf86cd799439011',
    asset: '507f191e810c19729de860ea',
    assignedTo: { name: 'Test User' },
    acceptanceStatus: 'pending',
  });
  assert.equal(assignment.acceptanceStatus, 'pending');
});
