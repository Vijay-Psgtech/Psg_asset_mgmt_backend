import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  app, Accessory, Assignment, Asset, clearDatabase, connect, Consumable, createTestAsset, createTestInstitution,
  createTestUser, disconnect, request, tokenFor, User,
} from './helpers/integrationApp.mjs';
import License from '../models/License.js';

const call = (method, path, actor) => request(app)[method](path).set('Authorization', `Bearer ${tokenFor(actor)}`);

beforeAll(async () => {
  await connect();
  await Promise.all([User.init(), Asset.init(), Assignment.init()]);
});
beforeEach(async () => clearDatabase());
afterAll(async () => disconnect());

describe('People account lifecycle', () => {
  it('creates inventory-only people and blocks authentication for them', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const response = await call('post', '/api/users', admin).send({
      name: 'Inventory Recipient', email: 'recipient@example.test', loginEnabled: false,
    });
    expect(response.status).toBe(201);
    expect(response.body.user.loginEnabled).toBe(false);
    const login = await request(app).post('/api/auth/login').send({ email: 'recipient@example.test', password: 'TestPassword!234' });
    expect(login.status).toBe(401);
  });

  it('merges duplicate users and preserves their active assignment history', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const source = await createTestUser({ institution, role: 'asset_user', name: 'Duplicate Person', email: 'duplicate@example.test' });
    const target = await createTestUser({ institution, role: 'asset_user', name: 'Primary Person', email: 'primary@example.test' });
    const asset = await createTestAsset(institution, { status: 'available' });
    const checkout = await call('post', '/api/assignments/checkout', admin).send({
      assetId: asset._id,
      assignedTo: { name: source.name, email: source.email },
    });
    expect(checkout.status).toBe(201);

    const merged = await call('post', `/api/users/${source._id}/merge`, admin).send({ targetUserId: target._id.toString() });
    expect(merged.status).toBe(200);
    const assignment = await Assignment.findById(checkout.body._id);
    expect(assignment.assignedTo.email).toBe(target.email);
    expect(assignment.transferHistory).toHaveLength(0);
    const persistedSource = await User.findById(source._id);
    expect(persistedSource.deletedAt).toBeTruthy();
    expect(persistedSource.loginEnabled).toBe(false);
  });

  it('transfers active user inventory and bulk check-in returns the asset', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const source = await createTestUser({ institution, role: 'asset_user', name: 'Current Holder', email: 'holder@example.test' });
    const target = await createTestUser({ institution, role: 'asset_user', name: 'New Holder', email: 'new-holder@example.test' });
    const asset = await createTestAsset(institution, { status: 'available' });
    const accessory = await Accessory.create({ institution: institution._id, name: 'Transfer dock', category: 'Other', totalQty: 2, checkouts: [{ assignedTo: { name: source.name, email: source.email }, quantity: 1 }] });
    const consumable = await Consumable.create({ institution: institution._id, name: 'Transfer toner', totalQty: 5, issues: [{ assignedTo: { name: source.name, email: source.email }, quantity: 1 }] });
    const license = await License.create({ institution: institution._id, name: 'Transfer license', seats: 3, seatAssignments: [{ assignedTo: { name: source.name, email: source.email } }] });
    const checkout = await call('post', '/api/assignments/checkout', admin).send({ assetId: asset._id, assignedTo: { name: source.name, email: source.email } });
    expect(checkout.status).toBe(201);

    const transfer = await call('post', `/api/users/${source._id}/transfer-inventory`, admin).send({ targetUserId: target._id.toString() });
    expect(transfer.status).toBe(200);
    expect(transfer.body.transferred).toBe(4);
    const assignment = await Assignment.findById(checkout.body._id);
    expect(assignment.assignedTo.email).toBe(target.email);
    const transferredAccessory = await Accessory.findById(accessory._id);
    expect(transferredAccessory.checkouts[0].assignedTo.email).toBe(target.email);
    expect(transferredAccessory.checkouts[0].transferHistory).toHaveLength(1);
    const transferredConsumable = await Consumable.findById(consumable._id);
    expect(transferredConsumable.issues[0].assignedTo.email).toBe(target.email);
    expect(transferredConsumable.issues[0].transferHistory).toHaveLength(1);
    const transferredLicense = await License.findById(license._id);
    expect(transferredLicense.seatAssignments[0].assignedTo.email).toBe(target.email);
    expect(transferredLicense.seatAssignments[0].transferHistory).toHaveLength(1);

    const checkin = await call('post', '/api/users/bulk-actions', admin).send({ userIds: [target._id.toString()], action: 'checkin' });
    expect(checkin.status).toBe(200);
    expect(checkin.body.checkedIn).toBe(3);
    const returnedAsset = await Asset.findById(asset._id);
    expect(returnedAsset.status).toBe('available');
  });
});
