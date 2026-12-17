import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import mongoose from 'mongoose';
import { app, Asset, clearDatabase, connect, createTestAsset, createTestInstitution, createTestUser, disconnect, request, tokenFor, User } from './helpers/integrationApp.mjs';
import Location from '../models/Location.js';

beforeAll(async () => { await connect(); await Promise.all([Location.init(), Asset.init(), User.init()]); });
beforeEach(async () => { await clearDatabase(); });
afterAll(async () => { await disconnect(); });

describe('hierarchical locations', () => {
  it('creates a tree, scopes it by institution, links assets, and blocks deleting referenced nodes', async () => {
    const institution = await createTestInstitution();
    const otherInstitution = await createTestInstitution();
    const suffix = new mongoose.Types.ObjectId().toString();
    const admin = await createTestUser({ institution, role: 'admin', email: `admin-${suffix}@example.test` });
    const otherAdmin = await createTestUser({ institution: otherInstitution, role: 'admin', email: `other-${suffix}@example.test` });
    const manager = await createTestUser({ institution, role: 'asset_manager', email: `manager-${suffix}@example.test` });
    const auth = (user) => ({ Authorization: `Bearer ${tokenFor(user)}` });
    expect((await request(app).post('/api/locations').send({ name: 'Unauthenticated' })).status).toBe(401);
    expect((await request(app).post('/api/locations').set(auth(manager)).send({ name: 'Forbidden' })).status).toBe(403);
    const country = await request(app).post('/api/locations').set(auth(admin)).send({ name: 'India', type: 'country' });
    expect(country.status).toBe(201);
    expect((await request(app).post('/api/locations').set(auth(admin)).send({ name: 'Bad type', type: 'warehouse' })).status).toBe(400);
    const foreignParent = await request(app).post('/api/locations').set(auth(otherAdmin)).send({ name: 'Foreign parent', type: 'campus' });
    const campus = await request(app).post('/api/locations').set(auth(admin)).send({ name: 'North Campus', type: 'campus', parent: country.body.location._id });
    expect(campus.status).toBe(201);
    const duplicate = await request(app).post('/api/locations').set(auth(admin)).send({ name: 'North Campus', type: 'campus', parent: country.body.location._id });
    expect(duplicate.status).toBe(409);
    expect((await request(app).patch(`/api/locations/${campus.body.location._id}`).set(auth(admin)).send({ parent: foreignParent.body.location._id })).status).toBe(404);
    const crossTenantParent = await request(app).post('/api/locations').set(auth(admin)).send({ name: 'Cross tenant child', parent: foreignParent.body.location._id });
    expect(crossTenantParent.status).toBe(404);
    const cycle = await request(app).patch(`/api/locations/${country.body.location._id}`).set(auth(admin)).send({ parent: campus.body.location._id });
    expect(cycle.status).toBe(400);

    const updated = await request(app).patch(`/api/locations/${campus.body.location._id}`).set(auth(admin)).send({ name: 'North Campus Updated', color: '#123456' });
    expect(updated.status).toBe(200);
    expect(updated.body.location.name).toBe('North Campus Updated');
    const listed = await request(app).get('/api/locations?search=North%20Campus').set(auth(admin));
    expect(listed.body.locations).toHaveLength(1);
    expect(listed.body.locations[0].color).toBe('#123456');
    expect((await Location.findById(campus.body.location._id)).name).toBe('North Campus Updated');

    const asset = await createTestAsset(institution);
    expect((await request(app).put(`/api/assets/${asset._id}`).set(auth(admin)).send({ locationRecord: foreignParent.body.location._id })).status).toBe(404);
    const linked = await request(app).put(`/api/assets/${asset._id}`).set(auth(admin)).send({ locationRecord: campus.body.location._id });
    expect(linked.status).toBe(200);
    const assetDetails = await request(app).get(`/api/assets/${asset._id}`).set(auth(admin));
    expect(assetDetails.body.asset.locationRecord._id).toBe(campus.body.location._id);
    expect((await Asset.findById(asset._id)).locationRecord.toString()).toBe(campus.body.location._id);
    const blocked = await request(app).delete(`/api/locations/${campus.body.location._id}`).set(auth(admin));
    expect(blocked.status).toBe(409);
    const list = await request(app).get('/api/locations').set(auth(otherAdmin));
    expect(list.body.locations.map((location) => location.name)).toEqual(['Foreign parent']);
    const removed = await request(app).delete(`/api/locations/${country.body.location._id}`).set(auth(admin));
    expect(removed.status).toBe(409);
    const unlinked = await request(app).put(`/api/assets/${asset._id}`).set(auth(admin)).send({ locationRecord: null });
    expect(unlinked.status).toBe(200);
    expect((await request(app).delete(`/api/locations/${campus.body.location._id}`).set(auth(admin))).status).toBe(204);
    expect(await Location.findById(campus.body.location._id)).toBeNull();
    expect((await request(app).delete(`/api/locations/${country.body.location._id}`).set(auth(admin))).status).toBe(204);
    expect(await Location.findById(country.body.location._id)).toBeNull();
  });
});
