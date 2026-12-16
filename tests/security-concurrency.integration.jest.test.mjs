import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  app,
  Asset,
  Accessory,
  Assignment,
  authRequest,
  clearDatabase,
  connect,
  createTestAsset,
  createTestInstitution,
  createTestUser,
  disconnect,
  License,
  Consumable,
  request,
  tokenFor,
  User,
} from './helpers/integrationApp.mjs';
import Eula from '../models/Eula.js';

beforeAll(async () => {
  await connect();
  await Promise.all([User.init(), Asset.init(), Assignment.init()]);
});

beforeEach(async () => {
  await clearDatabase();
});

afterAll(async () => {
  await disconnect();
});

function withAuth(method, path, user) {
  return request(app)[method.toLowerCase()](path)
    .set('Authorization', `Bearer ${tokenFor(user)}`);
}

describe('security and concurrency integration', () => {
  it('rejects NoSQL operators in login identity and asset search input', async () => {
    const login = await authRequest('POST', '/api/auth/login')
      .send({ email: { $ne: null }, password: 'anything' });
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const search = await withAuth('GET', '/api/assets', admin)
      .query({ 'search[$ne]': 'null' });

    expect(login.status).toBe(400);
    expect(search.status).toBe(400);
  });

  it('does not expose another employee assignment through the personal dashboard', async () => {
    const institution = await createTestInstitution();
    const manager = await createTestUser({ institution, role: 'asset_manager' });
    const owner = await createTestUser({
      institution,
      role: 'employee',
      name: 'Shared Employee Name',
      email: 'assignment-owner@example.test',
    });
    const otherEmployee = await createTestUser({
      institution,
      role: 'employee',
      name: owner.name,
      email: 'different-employee@example.test',
    });
    const asset = await createTestAsset(institution, { status: 'assigned' });
    const assignment = await Assignment.create({
      institution: institution._id,
      asset: asset._id,
      assignedTo: { name: owner.name, email: owner.email },
      checkedOutBy: manager._id,
      status: 'assigned',
    });
    await Promise.all([
      License.create({
        institution: institution._id,
        name: 'Owner License',
        seats: 2,
        seatAssignments: [{ assignedTo: { name: owner.name, email: owner.email } }],
      }),
      Accessory.create({
        institution: institution._id,
        name: 'Owner Accessory',
        totalQty: 2,
        checkouts: [{ assignedTo: { name: owner.name, email: owner.email }, quantity: 1 }],
      }),
      Consumable.create({
        institution: institution._id,
        name: 'Owner Consumable',
        totalQty: 2,
        issues: [{ assignedTo: { name: owner.name, email: owner.email }, quantity: 1 }],
      }),
      Eula.create({
        institution: institution._id,
        title: 'Owner agreement',
        assignedTo: { name: owner.name, email: owner.email },
      }),
    ]);
    asset.currentAssignment = assignment._id;
    await asset.save();

    const response = await withAuth('GET', '/api/assignments/my-dashboard', otherEmployee);

    expect(response.status).toBe(200);
    expect(response.body.assets).toHaveLength(0);
    expect(response.body.licenses).toHaveLength(0);
    expect(response.body.accessories).toHaveLength(0);
    expect(response.body.consumables).toHaveLength(0);
    expect(response.body.eulas).toHaveLength(0);
  });

  it('ignores a mass-assigned role on profile update', async () => {
    const institution = await createTestInstitution();
    const employee = await createTestUser({ institution, role: 'employee' });

    const response = await withAuth('PATCH', '/api/auth/me', employee)
      .send({ name: 'Updated Employee Name', role: 'Admin' });

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe('employee');
    expect((await User.findById(employee._id)).role).toBe('employee');
  });

  it('rejects a tampered access-token signature', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const [header, payload, signature] = tokenFor(admin).split('.');
    const changedSignature = `${signature.slice(0, -1)}${signature.endsWith('a') ? 'b' : 'a'}`;

    const response = await request(app)
      .get('/api/assets')
      .set('Authorization', `Bearer ${header}.${payload}.${changedSignature}`);

    expect(response.status).toBe(401);
  });

  it('stores XSS-like asset names as data for safe client-side rendering', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const name = '<img src=x onerror=alert(1)>';

    const response = await withAuth('POST', '/api/assets', admin)
      .send({ name, category: 'Laptop' });

    expect(response.status).toBe(201);
    expect(response.body.asset.name).toBe(name);
    expect((await Asset.findById(response.body.asset._id)).name).toBe(name);
  });

  it('allows only one of ten concurrent checkouts for the same asset', async () => {
    const institution = await createTestInstitution();
    const manager = await createTestUser({ institution, role: 'asset_manager' });
    const asset = await createTestAsset(institution);

    const responses = await Promise.all(Array.from({ length: 10 }, (_, index) =>
      withAuth('POST', '/api/assignments/checkout', manager)
        .send({
          assetId: asset._id.toString(),
          assignedTo: {
            name: `Concurrent employee ${index}`,
            email: `concurrent-${index}@example.test`,
          },
        })
    ));

    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 409)).toHaveLength(9);
    expect(await Assignment.countDocuments({ asset: asset._id })).toBe(1);
    expect((await Asset.findById(asset._id)).status).toBe('assigned');
  }, 30_000);
});
