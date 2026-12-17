import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { createRequire } from 'node:module';
import {
  app, Asset, Assignment, clearDatabase, connect, createTestAsset, createTestInstitution,
  createTestUser, disconnect, request, tokenFor,
} from './helpers/integrationApp.mjs';

const require = createRequire(import.meta.url);
const Component = require('../models/Component');
const Kit = require('../models/Kit');
const KitCheckout = require('../models/KitCheckout');
const PermissionGroup = require('../models/PermissionGroup');

beforeAll(async () => { await connect(); await Promise.all([Component.init(), Kit.init(), KitCheckout.init()]); });
beforeEach(async () => { await clearDatabase(); });
afterAll(async () => { await disconnect(); });

describe('kit checkout lifecycle API', () => {
  it('checks out serialized assets and component quantities atomically, then checks the whole kit in', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const asset = await createTestAsset(institution);
    const component = await Component.create({ institution: institution._id, name: 'Dock', quantity: 5 });
    const kit = await Kit.create({
      institution: institution._id,
      name: 'Desk setup',
      items: [
        { name: asset.name, asset: asset._id, quantity: 1 },
        { name: component.name, component: component._id, quantity: 2 },
      ],
    });
    const auth = { Authorization: `Bearer ${tokenFor(admin)}` };

    const checkout = await request(app).post(`/api/kits/${kit._id}/checkout`).set(auth).send({
      assignedTo: { name: 'Jamie User', email: 'jamie@example.test' },
      dueDate: '2026-12-31',
    });
    expect(checkout.status).toBe(201);
    expect(checkout.body.checkout.status).toBe('checked_out');
    expect((await Asset.findById(asset._id)).status).toBe('assigned');
    expect((await Component.findById(component._id)).quantity).toBe(3);
    expect(await Assignment.countDocuments({ asset: asset._id, status: 'assigned' })).toBe(1);

    const checkoutId = checkout.body.checkout._id;
    const checkin = await request(app).patch(`/api/kits/checkouts/${checkoutId}/checkin`).set(auth);
    expect(checkin.status).toBe(200);
    expect(checkin.body.checkout.status).toBe('checked_in');
    expect((await Asset.findById(asset._id)).status).toBe('available');
    expect((await Component.findById(component._id)).quantity).toBe(5);
    expect((await request(app).patch(`/api/kits/checkouts/${checkoutId}/checkin`).set(auth)).status).toBe(409);
  });

  it('rolls back every kit item when any component is unavailable', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const asset = await createTestAsset(institution);
    const component = await Component.create({ institution: institution._id, name: 'Adapter', quantity: 1 });
    const kit = await Kit.create({
      institution: institution._id,
      name: 'Unavailable kit',
      items: [
        { name: asset.name, asset: asset._id, quantity: 1 },
        { name: component.name, component: component._id, quantity: 2 },
      ],
    });
    const response = await request(app).post(`/api/kits/${kit._id}/checkout`)
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .send({ assignedTo: { name: 'Jamie User' } });

    expect(response.status).toBe(409);
    expect((await Asset.findById(asset._id)).status).toBe('available');
    expect((await Component.findById(component._id)).quantity).toBe(1);
    expect(await Assignment.countDocuments({ asset: asset._id })).toBe(0);
    expect(await KitCheckout.countDocuments({ kit: kit._id })).toBe(0);
  });

  it('allows a non-admin to check out kits only when granted that tenant-scoped action', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const employee = await createTestUser({ institution, role: 'employee' });
    const component = await Component.create({ institution: institution._id, name: 'Mouse', quantity: 2 });
    const kit = await Kit.create({ institution: institution._id, name: 'Workstation', items: [{ name: component.name, component: component._id, quantity: 1 }] });
    const group = await PermissionGroup.create({ institution: institution._id, name: 'Kit checkout', permissions: ['kits.checkout'], createdBy: admin._id });
    employee.permissionGroups = [group._id];
    await employee.save();

    const response = await request(app).post(`/api/kits/${kit._id}/checkout`)
      .set('Authorization', `Bearer ${tokenFor(employee)}`)
      .send({ assignedTo: { name: 'Employee User' } });
    expect(response.status).toBe(201);
    expect((await Component.findById(component._id)).quantity).toBe(1);
    expect((await request(app).post('/api/kits').set('Authorization', `Bearer ${tokenFor(employee)}`).send({ name: 'Forbidden kit' })).status).toBe(403);
  });
});
