import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { createRequire } from 'node:module';
import {
  app, Asset, Assignment, AuditLog, User, clearDatabase, connect, createTestAsset,
  createTestInstitution, createTestUser, disconnect, request, tokenFor,
} from './helpers/integrationApp.mjs';

const require = createRequire(import.meta.url);
const PrivacyConsent = require('../models/PrivacyConsent');
const PrivacyRequest = require('../models/PrivacyRequest');
const DataRetentionPolicy = require('../models/DataRetentionPolicy');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const EmailOutbox = require('../models/EmailOutbox');
const Ticket = require('../models/Ticket');
const { getPrivacyNotice } = require('../utils/privacyNotice');
const { previewPurge, runDataRetention } = require('../services/dataRetention');

beforeAll(async () => { await connect(); await Promise.all([PrivacyConsent.init(), PrivacyRequest.init(), DataRetentionPolicy.init(), EmailOutbox.init()]); });
beforeEach(async () => { await clearDatabase(); });
afterAll(async () => { await disconnect(); });

describe('privacy center and data retention', () => {
  it('records versioned notice acknowledgement and optional product-update consent', async () => {
    const user = await createTestUser();
    const auth = { Authorization: `Bearer ${tokenFor(user)}` };
    const notice = await request(app).get('/api/privacy/notice');
    expect(notice.status).toBe(200);
    expect(notice.body.sections.length).toBeGreaterThan(3);

    const stale = await request(app).put('/api/privacy/consent').set(auth).send({ noticeVersion: 'old', productUpdates: true });
    expect(stale.status).toBe(400);
    const saved = await request(app).put('/api/privacy/consent').set(auth).send({ noticeVersion: getPrivacyNotice().version, productUpdates: false });
    expect(saved.status).toBe(200);
    expect(saved.body.consent.productUpdates).toBe(false);
    expect(await PrivacyConsent.countDocuments({ user: user._id })).toBe(1);
  });

  it('allows a user to request and download only their own personal data export', async () => {
    const institution = await createTestInstitution();
    const requester = await createTestUser({ institution });
    const other = await createTestUser({ institution });
    const ownAsset = await createTestAsset(institution);
    const ownAssignment = await Assignment.create({
      institution: institution._id,
      asset: ownAsset._id,
      assignedTo: { name: requester.name, email: requester.email },
      checkedOutBy: requester._id,
    });
    await AuditLog.create({ action: 'assign', entityType: 'Assignment', entityId: ownAssignment._id, performedBy: { id: requester._id, name: requester.name, email: requester.email } });
    await Ticket.create({
      institution: institution._id,
      number: 'PRIVACY-EXPORT-1',
      title: 'My device issue',
      description: 'User submitted ticket data.',
      category: 'Hardware',
      requester: requester._id,
      author: requester._id,
      comments: [
        { author: requester._id, authorName: requester.name, body: 'My comment' },
        { author: other._id, authorName: other.name, body: 'Another person’s comment' },
      ],
    });
    const auth = { Authorization: `Bearer ${tokenFor(requester)}` };
    const created = await request(app).post('/api/privacy/requests').set(auth).send({ type: 'access' });
    expect(created.status).toBe(201);

    const exported = await request(app).get(`/api/privacy/requests/${created.body.request._id}/export`).set(auth);
    expect(exported.status).toBe(200);
    expect(exported.body.profile.email).toBe(requester.email);
    expect(exported.body.assignments).toHaveLength(1);
    expect(exported.body.tickets).toHaveLength(1);
    expect(exported.body.tickets[0].comments.map((comment) => comment.body)).toEqual(['My comment']);
    expect(exported.body.profile.password).toBeUndefined();
    expect(exported.body.profile.refreshTokenVersion).toBeUndefined();
    expect((await request(app).get(`/api/privacy/requests/${created.body.request._id}/export`).set('Authorization', `Bearer ${tokenFor(other)}`)).status).toBe(404);
  });

  it('notifies the requester when an administrator completes an account-erasure request', async () => {
    const requester = await createTestUser({ email: 'erase@example.test' });
    const superadmin = await createTestUser({ role: 'superadmin', email: 'privacy-admin@example.test' });
    const created = await request(app).post('/api/privacy/requests')
      .set({ Authorization: `Bearer ${tokenFor(requester)}` }).send({ type: 'deletion' });
    expect(created.status).toBe(201);

    const reviewed = await request(app).patch(`/api/admin-tools/privacy-requests/${created.body.request._id}`)
      .set({ Authorization: `Bearer ${tokenFor(superadmin)}` })
      .send({ status: 'completed', response: 'Your request has been accepted.' });
    expect(reviewed.status).toBe(200);
    expect((await User.findById(requester._id)).active).toBe(false);
    const notice = await EmailOutbox.findOne({ to: requester.email }).lean();
    expect(notice.status).toBe('queued');
    expect(notice.text).toContain('scheduled for erasure');
  });

  it('previews and purges expired users/assets while anonymizing remaining activity records', async () => {
    const institution = await createTestInstitution();
    const formerUser = await createTestUser({ institution, email: 'former@example.test', active: false, deletedAt: new Date('2020-01-01'), scheduledPurgeAt: new Date('2020-02-01') });
    const survivor = await createTestUser({ institution });
    const assetToPurge = await createTestAsset(institution, { status: 'deleted', deletedAt: new Date('2020-01-01') });
    const activeAsset = await createTestAsset(institution);
    await Assignment.create({ institution: institution._id, asset: activeAsset._id, assignedTo: { name: formerUser.name, email: formerUser.email }, checkedOutBy: formerUser._id });
    const conversation = await Conversation.create({
      institution: institution._id,
      type: 'space',
      name: 'Inventory team',
      createdBy: formerUser._id,
      members: [{ user: formerUser._id }, { user: survivor._id }],
    });
    await Message.create({ institution: institution._id, conversation: conversation._id, sender: formerUser._id, text: 'private user message' });
    await AuditLog.create({ action: 'login', entityType: 'Auth', entityId: formerUser._id, entityLabel: formerUser.email, performedBy: { id: formerUser._id, name: formerUser.name, email: formerUser.email }, ipAddress: '192.0.2.5', userAgent: 'test-browser' });

    const policy = await DataRetentionPolicy.create({ key: 'global', deletedAssetDays: 30, deletedUserDays: 30, auditLogDays: 730, privacyRequestDays: 1095, automaticPurgeEnabled: false });
    const preview = await previewPurge(new Date('2026-12-16'));
    expect(preview.eligible.assets).toBe(1);
    expect(preview.eligible.users).toBe(1);
    expect(policy.automaticPurgeEnabled).toBe(false);

    const result = await runDataRetention({ now: new Date('2026-12-16') });
    expect(result.purgedAssets).toBe(1);
    expect(result.purgedUsers).toBe(1);
    expect(await Asset.findById(assetToPurge._id)).toBeNull();
    expect(await Asset.findById(activeAsset._id)).not.toBeNull();
    expect(await User.findById(formerUser._id)).toBeNull();
    expect(await Message.countDocuments({ sender: formerUser._id })).toBe(0);
    const assignment = await Assignment.findOne({ asset: activeAsset._id }).lean();
    expect(assignment.assignedTo.name).toBe('Former user');
    expect(assignment.assignedTo.email).toBeUndefined();
    const log = await AuditLog.findOne({ entityType: 'Auth' }).lean();
    expect(log.entityLabel).toBe('Former user');
    expect(log.performedBy.email).toBeNull();
    expect(log.ipAddress).toBeUndefined();
    const updatedConversation = await Conversation.findById(conversation._id).lean();
    expect(updatedConversation.members).toHaveLength(1);
  });
});
