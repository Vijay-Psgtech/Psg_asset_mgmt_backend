const test = require('node:test');
const assert = require('node:assert/strict');
const Assignment = require('../models/Assignment');
const crypto = require('node:crypto');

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

test('assignment acceptance stores signer and a verifiable signature digest', () => {
  const signature = 'data:image/png;base64,aGVsbG8=';
  const assignment = new Assignment({
    institution: '507f1f77bcf86cd799439011',
    asset: '507f191e810c19729de860ea',
    assignedTo: { name: 'Test User' },
    acceptanceStatus: 'accepted',
    acceptanceSignature: signature,
    acceptanceSignatureHash: crypto.createHash('sha256').update(signature).digest('hex'),
    acceptanceSigner: '507f191e810c19729de860eb',
  });
  assert.equal(assignment.acceptanceSignatureHash, crypto.createHash('sha256').update(signature).digest('hex'));
  assert.equal(assignment.acceptanceSigner.toString(), '507f191e810c19729de860eb');
  assert.equal(assignment.toJSON().acceptanceSignature, undefined);
});
