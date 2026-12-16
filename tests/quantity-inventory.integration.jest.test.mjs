import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  app,
  clearDatabase,
  connect,
  createTestInstitution,
  createTestUser,
  disconnect,
  request,
  tokenFor,
} from './helpers/integrationApp.mjs';
import Accessory from '../models/Accessory.js';
import Consumable from '../models/Consumable.js';

const withAuth = (method, path, user) => request(app)[method](path)
  .set('Authorization', `Bearer ${tokenFor(user)}`);

beforeAll(async () => {
  await connect();
  await Promise.all([Accessory.init(), Consumable.init()]);
});

beforeEach(async () => {
  await clearDatabase();
});

afterAll(async () => {
  await disconnect();
});

describe('accessory checkout routes', () => {
  it('creates stock, prevents over-checkout, and restores availability on check-in', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const created = await withAuth('post', '/api/accessories', admin).send({
      name: 'USB-C Dock',
      totalQty: 5,
      minQty: 1,
    });

    expect(created.status).toBe(201);
    expect(created.body.qtyAvailable).toBe(5);

    const checkout = await withAuth('post', `/api/accessories/${created.body._id}/checkout`, admin).send({
      name: 'Taylor User',
      email: 'taylor@example.test',
      department: 'Engineering',
      quantity: 3,
    });

    expect(checkout.status).toBe(201);
    expect(checkout.body.qtyCheckedOut).toBe(3);
    expect(checkout.body.qtyAvailable).toBe(2);
    const checkoutId = checkout.body.checkouts[0]._id;

    const overCheckout = await withAuth('post', `/api/accessories/${created.body._id}/checkout`, admin).send({
      name: 'Morgan User',
      quantity: 3,
    });
    expect(overCheckout.status).toBe(409);
    expect(overCheckout.body.message).toMatch(/Not enough stock/);

    const checkin = await withAuth(
      'patch',
      `/api/accessories/${created.body._id}/checkouts/${checkoutId}/checkin`,
      admin,
    );
    expect(checkin.status).toBe(200);
    expect(checkin.body.qtyCheckedOut).toBe(0);
    expect(checkin.body.qtyAvailable).toBe(5);

    const repeatedCheckin = await withAuth(
      'patch',
      `/api/accessories/${created.body._id}/checkouts/${checkoutId}/checkin`,
      admin,
    );
    expect(repeatedCheckin.status).toBe(409);
  });

  it('rejects unauthenticated and non-admin access', async () => {
    const institution = await createTestInstitution();
    const employee = await createTestUser({ institution, role: 'employee' });

    expect((await request(app).get('/api/accessories')).status).toBe(401);
    expect((await withAuth('get', '/api/accessories', employee)).status).toBe(403);
  });
});

describe('consumable issue routes', () => {
  it('tracks issued stock, rejects over-issuance, and permits restocking', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const created = await withAuth('post', '/api/consumables', admin).send({
      name: 'Printer Toner',
      totalQty: 10,
      minQty: 2,
    });

    expect(created.status).toBe(201);
    expect(created.body.qtyRemaining).toBe(10);

    const issue = await withAuth('post', `/api/consumables/${created.body._id}/issue`, admin).send({
      name: 'Taylor User',
      quantity: 7,
    });
    expect(issue.status).toBe(201);
    expect(issue.body.qtyIssued).toBe(7);
    expect(issue.body.qtyRemaining).toBe(3);

    const overIssue = await withAuth('post', `/api/consumables/${created.body._id}/issue`, admin).send({
      name: 'Morgan User',
      quantity: 4,
    });
    expect(overIssue.status).toBe(409);
    expect(overIssue.body.message).toMatch(/Not enough stock/);

    const restock = await withAuth('patch', `/api/consumables/${created.body._id}`, admin).send({
      totalQty: 15,
    });
    expect(restock.status).toBe(200);
    expect(restock.body.qtyRemaining).toBe(8);
  });
});
