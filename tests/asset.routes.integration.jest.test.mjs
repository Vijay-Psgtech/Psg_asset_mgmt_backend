import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  app,
  Asset,
  clearDatabase,
  connect,
  createTestAsset,
  createTestInstitution,
  createTestUser,
  disconnect,
  request,
  tokenFor,
  User,
} from './helpers/integrationApp.mjs';

const roles = ['admin', 'superadmin', 'asset_user', 'service_technician'];

beforeAll(async () => {
  await connect();
  await Promise.all([User.init(), Asset.init()]);
});

beforeEach(async () => {
  await clearDatabase();
});

afterAll(async () => {
  await disconnect();
});

async function authenticatedUser(role, institution) {
  return createTestUser({
    institution,
    email: `${role}-${Math.random().toString(16).slice(2)}@example.test`,
    role,
  });
}

function routeRequest(method, path, token, body) {
  const call = request(app)[method.toLowerCase()](path);
  if (token) call.set('Authorization', `Bearer ${token}`);
  if (body) call.send(body);
  return call;
}

describe('asset route RBAC', () => {
  it('checks authenticated and unauthenticated callers against a role matrix', async () => {
    const users = {};
    for (const role of roles) {
      const institution = await createTestInstitution();
      users[role] = await authenticatedUser(role, institution);
    }

    const cases = [
      { method: 'GET', path: '/api/assets', allowedRoles: ['admin', 'superadmin', 'asset_manager', 'auditor'], expectedAllowed: 200 },
      {
        method: 'POST',
        path: '/api/assets',
        allowedRoles: ['admin', 'superadmin'],
        expectedAllowed: 201,
        body: { name: 'RBAC Laptop', category: 'Laptop' },
      },
      {
        method: 'GET',
        path: '/api/assets/warranty-reminders',
        allowedRoles: ['admin', 'superadmin'],
        expectedAllowed: 200,
      },
    ];

    for (const { method, path, allowedRoles, expectedAllowed, body } of cases) {
      const anonymous = await routeRequest(method, path, null, body);
      expect(anonymous.status).toBe(401);

      for (const role of roles) {
        const response = await routeRequest(method, path, tokenFor(users[role]), body);
        const expectedStatus = allowedRoles.includes(role) ? expectedAllowed : 403;
        if (response.status !== expectedStatus) {
          throw new Error(`${method} ${path} as ${role}: expected ${expectedStatus}, received ${response.status}: ${response.text}`);
        }
      }
    }
  }, 30_000);
});

describe('asset CRUD routes', () => {
  it('creates valid assets, rejects missing fields, and enforces serial uniqueness per institution', async () => {
    const institution = await createTestInstitution();
    const otherInstitution = await createTestInstitution();
    const admin = await authenticatedUser('admin', institution);
    const token = tokenFor(admin);
    await createTestAsset(institution, {
      assetTag: 'AST-000010',
      name: 'Existing serial record',
      serialNumber: 'serial-duplicate',
    });

    const valid = await request(app)
      .post('/api/assets')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Second Laptop',
        category: 'Laptop',
        serialNumber: 'SERIAL-DUPLICATE',
      });
    const missingFields = await request(app)
      .post('/api/assets')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Missing category' });
    expect(valid.status).toBe(409);
    expect(valid.body.message).toMatch(/serial number is already in use/i);
    expect(missingFields.status).toBe(400);
    expect(await Asset.countDocuments({ institution: institution._id, serialNumberNormalized: 'serial-duplicate' })).toBe(1);
    await createTestAsset(otherInstitution, { serialNumber: 'SERIAL-DUPLICATE' });
    expect(await Asset.countDocuments({ institution: otherInstitution._id, serialNumberNormalized: 'serial-duplicate' })).toBe(1);
  });

  it('paginates, searches, filters, sorts, and returns an empty result set', async () => {
    const institution = await createTestInstitution();
    const user = await authenticatedUser('admin', institution);
    const token = tokenFor(user);
    await createTestAsset(institution, { assetTag: 'AST-LIST-001', name: 'Alpha Laptop', category: 'Laptop', status: 'available' });
    await createTestAsset(institution, { assetTag: 'AST-LIST-002', name: 'Beta Laptop', category: 'Laptop', status: 'assigned' });
    await createTestAsset(institution, { assetTag: 'AST-LIST-003', name: 'Gamma Monitor', category: 'Monitor', status: 'available' });

    const page = await request(app)
      .get('/api/assets?page=2&limit=1&sort=name')
      .set('Authorization', `Bearer ${token}`);
    const filtered = await request(app)
      .get('/api/assets?search=Alpha&category=Laptop&status=available&sort=name')
      .set('Authorization', `Bearer ${token}`);
    const empty = await request(app)
      .get('/api/assets?search=no-such-asset')
      .set('Authorization', `Bearer ${token}`);

    expect(page.status).toBe(200);
    expect(page.body.items.map((asset) => asset.name)).toEqual(['Beta Laptop']);
    expect(page.body.pagination).toMatchObject({ page: 2, limit: 1, total: 3, pages: 3 });
    expect(filtered.status).toBe(200);
    expect(filtered.body.items.map((asset) => asset.name)).toEqual(['Alpha Laptop']);
    expect(empty.status).toBe(200);
    expect(empty.body.items).toEqual([]);
    expect(empty.body.pagination.total).toBe(0);
  });

  it('gets assets by valid id and distinguishes invalid ids from missing records', async () => {
    const institution = await createTestInstitution();
    const user = await authenticatedUser('admin', institution);
    const token = tokenFor(user);
    const asset = await createTestAsset(institution);

    const found = await request(app)
      .get(`/api/assets/${asset._id}`)
      .set('Authorization', `Bearer ${token}`);
    const invalidId = await request(app)
      .get('/api/assets/not-an-object-id')
      .set('Authorization', `Bearer ${token}`);
    const missing = await request(app)
      .get('/api/assets/64f8ff7f2e7f6d0012345681')
      .set('Authorization', `Bearer ${token}`);

    expect(found.status).toBe(200);
    expect(found.body.asset._id).toBe(asset._id.toString());
    expect(invalidId.status).toBe(400);
    expect(missing.status).toBe(404);
  });

  it('updates assets, rejects invalid enum values, soft-deletes records, and restores them', async () => {
    const institution = await createTestInstitution();
    const user = await authenticatedUser('admin', institution);
    const token = tokenFor(user);
    const asset = await createTestAsset(institution);

    const updated = await request(app)
      .put(`/api/assets/${asset._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Updated Asset', status: 'retired' });
    const invalidStatus = await request(app)
      .put(`/api/assets/${asset._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'pending' });
    const deleted = await request(app)
      .delete(`/api/assets/${asset._id}`)
      .set('Authorization', `Bearer ${token}`);
    const listedDeleted = await request(app)
      .get('/api/assets?status=deleted')
      .set('Authorization', `Bearer ${token}`);
    const restored = await request(app)
      .post(`/api/assets/${asset._id}/restore`)
      .set('Authorization', `Bearer ${token}`);

    expect(updated.status).toBe(200);
    expect(updated.body.asset.name).toBe('Updated Asset');
    expect(updated.body.asset.status).toBe('retired');
    expect(invalidStatus.status).toBe(400);
    expect(deleted.status).toBe(200);
    expect(deleted.body.asset.status).toBe('deleted');
    expect(listedDeleted.body.pagination.total).toBe(1);
    expect(restored.status).toBe(200);
    expect(restored.body.asset.status).toBe('retired');
    expect(await Asset.findById(asset._id)).not.toBeNull();
  });

  it('archives assets without treating retirement as archive', async () => {
    const institution = await createTestInstitution();
    const user = await authenticatedUser('admin', institution);
    const token = tokenFor(user);
    const retired = await createTestAsset(institution, { status: 'retired' });
    const archived = await request(app)
      .post(`/api/assets/${retired._id}/archive`)
      .set('Authorization', `Bearer ${token}`);
    const archivedList = await request(app)
      .get('/api/assets?status=archived')
      .set('Authorization', `Bearer ${token}`);
    const unarchived = await request(app)
      .post(`/api/assets/${retired._id}/unarchive`)
      .set('Authorization', `Bearer ${token}`);

    expect(archived.status).toBe(200);
    expect(archivedList.body.items.map((asset) => asset._id)).toContain(retired._id.toString());
    expect(unarchived.body.asset.status).toBe('retired');
  });

  it('restores a deleted archived asset to its archived lifecycle state', async () => {
    const institution = await createTestInstitution();
    const user = await authenticatedUser('admin', institution);
    const token = tokenFor(user);
    const asset = await createTestAsset(institution, { status: 'retired' });
    await request(app)
      .post(`/api/assets/${asset._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app)
      .delete(`/api/assets/${asset._id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const restored = await request(app)
      .post(`/api/assets/${asset._id}/restore`)
      .set('Authorization', `Bearer ${token}`);

    expect(restored.status).toBe(200);
    expect(restored.body.asset.status).toBe('archived');
    expect(restored.body.asset.archivedAt).toBeTruthy();
  });
});

describe('asset document uploads with mocked storage', () => {
  it('accepts an image and a mismatched filename extension when the MIME type is allowed', async () => {
    const institution = await createTestInstitution();
    const admin = await authenticatedUser('admin', institution);
    const asset = await createTestAsset(institution);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l8sAAAAASUVORK5CYII=',
      'base64'
    );

    const validImage = await request(app)
      .post(`/api/assets/${asset._id}/documents`)
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .field('label', 'Tiny image')
      .attach('file', png, { filename: 'tiny.png', contentType: 'image/png' });
    const fakeExtension = await request(app)
      .post(`/api/assets/${asset._id}/documents`)
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .attach('file', png, { filename: 'image.txt', contentType: 'image/png' });

    expect(validImage.status).toBe(201);
    expect(validImage.body.document.mimeType).toBe('image/png');
    expect(fakeExtension.status).toBe(201);
  });

  it('rejects oversized files and unsupported MIME types', async () => {
    const institution = await createTestInstitution();
    const admin = await authenticatedUser('admin', institution);
    const asset = await createTestAsset(institution);

    const oversized = await request(app)
      .post(`/api/assets/${asset._id}/documents`)
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), {
        filename: 'large.png',
        contentType: 'image/png',
      });
    const unsupportedMime = await request(app)
      .post(`/api/assets/${asset._id}/documents`)
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .attach('file', Buffer.from('not an image'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });

    expect(oversized.status).toBe(400);
    expect(oversized.body.message).toMatch(/10 MB/);
    expect(unsupportedMime.status).toBe(400);
    expect(unsupportedMime.body.message).toMatch(/Unsupported file type/);
  });
});
