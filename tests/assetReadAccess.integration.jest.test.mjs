import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  app,
  Assignment,
  clearDatabase,
  connect,
  createTestAsset,
  createTestInstitution,
  createTestUser,
  disconnect,
  request,
  tokenFor,
} from './helpers/integrationApp.mjs';

beforeAll(async () => { await connect(); });
beforeEach(async () => { await clearDatabase(); });
afterAll(async () => { await disconnect(); });

describe('asset inventory read permissions', () => {
  it('limits asset users to their active assignment and blocks inventory and QR enumeration', async () => {
    const institution = await createTestInstitution();
    const employee = await createTestUser({ institution, role: 'asset_user' });
    const assignedAsset = await createTestAsset(institution, { purchasePrice: 850, location: 'Lab 2' });
    const otherAsset = await createTestAsset(institution, { purchasePrice: 1400, location: 'Executive office' });
    await Assignment.create({
      institution: institution._id,
      asset: assignedAsset._id,
      assignedTo: { name: employee.name, email: employee.email },
      status: 'assigned',
    });
    const auth = { Authorization: `Bearer ${tokenFor(employee)}` };

    expect((await request(app).get('/api/assets').set(auth)).status).toBe(403);
    expect((await request(app).get(`/api/assets/tag/${assignedAsset.assetTag}`).set(auth)).status).toBe(403);

    const ownDetail = await request(app).get(`/api/assets/${assignedAsset._id}`).set(auth);
    expect(ownDetail.status).toBe(200);
    expect(ownDetail.body.asset._id).toBe(assignedAsset._id.toString());
    expect(ownDetail.body.asset.location).toBe('Lab 2');
    expect(ownDetail.body.asset.purchasePrice).toBeUndefined();
    expect(ownDetail.body.limitedView).toBe(true);
    expect(ownDetail.body.assignmentHistory).toHaveLength(1);

    const otherDetail = await request(app).get(`/api/assets/${otherAsset._id}`).set(auth);
    expect(otherDetail.status).toBe(404);
  });

  it('allows admins to search institution inventory', async () => {
    const institution = await createTestInstitution();
    await createTestAsset(institution);
    const admin = await createTestUser({ institution, role: 'admin' });
    const response = await request(app).get('/api/assets')
      .set({ Authorization: `Bearer ${tokenFor(admin)}` });
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
  });
});
