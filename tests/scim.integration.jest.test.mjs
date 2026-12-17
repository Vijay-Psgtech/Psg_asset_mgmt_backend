import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  app, clearDatabase, connect, createTestInstitution, disconnect, request, User,
} from './helpers/integrationApp.mjs';

const TOKEN = 'test-scim-provisioning-token-with-adequate-length';
const auth = { Authorization: `Bearer ${TOKEN}` };

beforeAll(async () => { process.env.SCIM_BEARER_TOKEN = TOKEN; await connect(); });
beforeEach(async () => { await clearDatabase(); });
afterAll(async () => { delete process.env.SCIM_BEARER_TOKEN; delete process.env.SCIM_INSTITUTION_ID; await disconnect(); });

describe('SCIM provisioning API', () => {
  it('creates, updates, deactivates, and reactivates institution-scoped asset users', async () => {
    const institution = await createTestInstitution();
    process.env.SCIM_INSTITUTION_ID = institution._id.toString();
    const created = await request(app).post('/api/scim/v2/Users').set(auth).send({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: 'provisioned@example.test',
      name: { givenName: 'New', familyName: 'Member' },
      active: true,
    });
    expect(created.status).toBe(201);
    expect(created.body.name.formatted).toBe('New Member');
    expect(created.body.password).toBeUndefined();
    const user = await User.findOne({ email: 'provisioned@example.test' }).select('+password');
    expect(user.role).toBe('asset_user');
    expect(user.password).not.toBe('');

    const deactivated = await request(app).patch(`/api/scim/v2/Users/${created.body.id}`).set(auth).send({ Operations: [{ op: 'Replace', path: 'active', value: false }] });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.active).toBe(false);
    const reactivated = await request(app).patch(`/api/scim/v2/Users/${created.body.id}`).set(auth).send({ active: true });
    expect(reactivated.body.active).toBe(true);
    expect((await User.findById(user._id)).deletedAt).toBeNull();
  });

  it('rejects wrong credentials and prevents provisioning outside the configured institution', async () => {
    const institution = await createTestInstitution();
    const otherInstitution = await createTestInstitution();
    process.env.SCIM_INSTITUTION_ID = institution._id.toString();
    expect((await request(app).get('/api/scim/v2/Users').set('Authorization', 'Bearer incorrect')).status).toBe(403);
    const created = await request(app).post('/api/scim/v2/Users').set(auth).send({ userName: 'scoped@example.test', name: { formatted: 'Scoped User' } });
    expect(created.status).toBe(201);
    process.env.SCIM_INSTITUTION_ID = otherInstitution._id.toString();
    expect((await request(app).patch(`/api/scim/v2/Users/${created.body.id}`).set(auth).send({ active: false })).status).toBe(404);
  });
});
