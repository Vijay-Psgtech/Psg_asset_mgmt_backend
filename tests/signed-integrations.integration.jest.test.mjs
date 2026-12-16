import crypto from 'node:crypto';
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
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Endpoint = require('../models/Endpoint');
const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');
const endpointSigningSecret = 'endpoint-collector-integration-secret-32-bytes-minimum';
const deploymentSigningSecret = 'deployment-callback-integration-secret-32-bytes-minimum';
process.env.ENDPOINT_COLLECTOR_SIGNING_SECRET = endpointSigningSecret;
process.env.DEPLOYMENT_CALLBACK_SIGNING_SECRET = deploymentSigningSecret;

const withAuth = (method, path, user) => request(app)[method](path)
  .set('Authorization', `Bearer ${tokenFor(user)}`);

function signedPost(path, body, credential, timestamp = Date.now().toString()) {
  const rawBody = JSON.stringify(body);
  const signature = crypto.createHmac('sha256', Buffer.from(credential.credentialSecret, 'hex'))
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex');
  return request(app)
    .post(path)
    .set('Content-Type', 'application/json')
    .set('X-Credential-Id', credential.credentialId)
    .set('X-Timestamp', timestamp)
    .set('X-Signature', signature)
    .send(rawBody);
}

beforeAll(async () => {
  await connect();
  await Promise.all([Endpoint.init(), ServiceWorkflowRecord.init()]);
});

beforeEach(async () => {
  await clearDatabase();
});

afterAll(async () => {
  await disconnect();
});

describe('signed endpoint inventory collector', () => {
  it('accepts inventory-only snapshots, blocks replay, and rejects unauthenticated or extra data', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const endpoint = await Endpoint.create({
      institution: institution._id,
      hostname: 'WS-101',
      serialNumber: 'SERIAL-101',
    });
    const issued = await withAuth('post', `/api/endpoints/${endpoint._id}/collector-credential`, admin);
    expect(issued.status).toBe(201);
    const credential = issued.body;
    const payload = {
      hostname: 'WS-101',
      serialNumber: 'SERIAL-101',
      operatingSystem: 'Windows',
      osVersion: '11',
      software: [{ name: 'Approved Inventory Client', version: '1.0' }],
    };
    const timestamp = Date.now().toString();
    const snapshot = await signedPost('/api/endpoint-collector/snapshot', payload, credential, timestamp);
    const replay = await signedPost('/api/endpoint-collector/snapshot', payload, credential, timestamp);
    const unsigned = await request(app).post('/api/endpoint-collector/snapshot').send(payload);
    const extraFields = await signedPost('/api/endpoint-collector/snapshot', {
      ...payload,
      vulnerabilities: [{ title: 'unsupported', severity: 'high' }],
    }, credential);

    expect(snapshot.status).toBe(200);
    expect(snapshot.body.endpoint.source).toBe('collector');
    expect(snapshot.body.endpoint.software).toHaveLength(1);
    expect(snapshot.body.endpoint).not.toHaveProperty('collectorCredentialHash');
    expect(replay.status).toBe(409);
    expect(unsigned.status).toBe(401);
    expect(extraFields.status).toBe(400);

    const listed = await withAuth('get', '/api/endpoints', admin);
    expect(listed.body.data[0].collectorEnabled).toBe(true);
    expect(listed.body.data[0]).not.toHaveProperty('collectorCredentialHash');
  });

  it('revokes a collector credential and rejects snapshots with a mismatched endpoint serial', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const endpoint = await Endpoint.create({
      institution: institution._id,
      hostname: 'WS-102',
      serialNumber: 'SERIAL-102',
    });
    const issued = await withAuth('post', `/api/endpoints/${endpoint._id}/collector-credential`, admin);
    const mismatch = await signedPost('/api/endpoint-collector/snapshot', {
      hostname: 'WS-102',
      serialNumber: 'OTHER-SERIAL',
    }, issued.body);
    const revoked = await withAuth('delete', `/api/endpoints/${endpoint._id}/collector-credential`, admin);
    const afterRevoke = await signedPost('/api/endpoint-collector/snapshot', {
      hostname: 'WS-102',
      serialNumber: 'SERIAL-102',
    }, issued.body);

    expect(mismatch.status).toBe(403);
    expect(revoked.status).toBe(204);
    expect(afterRevoke.status).toBe(401);
  });
});

describe('signed deployment status callbacks', () => {
  it('updates only allowed deployment status fields and rejects callback replays', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const created = await withAuth('post', '/api/deployments', admin)
      .send({ title: 'Quarterly security update', description: 'Tracked external deployment' });
    expect(created.status).toBe(201);
    const issued = await withAuth('post', `/api/deployments/${created.body._id}/callback-credential`, admin);
    expect(issued.status).toBe(201);
    const credential = issued.body;
    const payload = { status: 'completed', note: 'Completed by the approved deployment platform' };
    const timestamp = Date.now().toString();
    const callback = await signedPost('/api/deployment-callbacks/status', payload, credential, timestamp);
    const replay = await signedPost('/api/deployment-callbacks/status', payload, credential, timestamp);
    const unsafe = await signedPost('/api/deployment-callbacks/status', {
      status: 'completed',
      command: 'not accepted',
    }, credential);

    expect(callback.status).toBe(200);
    expect(callback.body.status).toBe('completed');
    expect(replay.status).toBe(409);
    expect(unsafe.status).toBe(400);
    const saved = await ServiceWorkflowRecord.findById(created.body._id);
    expect(saved.status).toBe('completed');
    expect(saved.history.at(-1).source).toBe('integration');
    expect(saved.history.at(-1).changedBy).toBeNull();
  });
});
