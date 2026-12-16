import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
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

const require = createRequire(import.meta.url);
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const records = [Conversation, Message];
let uploadedFilePath;

beforeAll(async () => {
  await connect();
  await Promise.all(records.map((model) => model.init()));
});

beforeEach(async () => {
  await clearDatabase();
});

afterEach(async () => {
  if (uploadedFilePath) {
    await fs.unlink(uploadedFilePath).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    uploadedFilePath = null;
  }
});

afterAll(async () => {
  await disconnect();
});

function withAuth(method, url, user) {
  return request(app)[method.toLowerCase()](url)
    .set('Authorization', `Bearer ${tokenFor(user)}`);
}

describe('institution messaging', () => {
  it('creates institution-scoped spaces and rejects cross-institution members', async () => {
    const institution = await createTestInstitution();
    const otherInstitution = await createTestInstitution();
    const creator = await createTestUser({ institution, role: 'admin' });
    const member = await createTestUser({ institution, role: 'employee' });
    const outsider = await createTestUser({ institution: otherInstitution, role: 'employee' });

    const created = await withAuth('POST', '/api/messages/spaces', creator)
      .send({ name: 'Operations', memberIds: [member._id.toString()] });
    expect(created.status).toBe(201);
    expect(created.body.conversation.members).toHaveLength(2);

    const crossInstitution = await withAuth('POST', '/api/messages/spaces', creator)
      .send({ name: 'Private', memberIds: [outsider._id.toString()] });
    expect(crossInstitution.status).toBe(400);

    const visibleToMember = await withAuth('GET', '/api/messages/conversations', member);
    expect(visibleToMember.status).toBe(200);
    expect(visibleToMember.body.conversations.map((conversation) => conversation._id))
      .toContain(created.body.conversation._id);

    const hiddenFromOutsider = await withAuth('GET', '/api/messages/conversations', outsider);
    expect(hiddenFromOutsider.status).toBe(200);
    expect(hiddenFromOutsider.body.conversations).toHaveLength(0);
  });

  it('reuses direct conversations, sends threaded messages and serves member-only attachments', async () => {
    const institution = await createTestInstitution();
    const sender = await createTestUser({ institution, role: 'admin' });
    const recipient = await createTestUser({ institution, role: 'employee' });
    const outsider = await createTestUser({ institution, role: 'employee' });

    const firstStart = await withAuth('POST', '/api/messages/direct', sender)
      .send({ userId: recipient._id.toString() });
    const secondStart = await withAuth('POST', '/api/messages/direct', sender)
      .send({ userId: recipient._id.toString() });
    expect(firstStart.status).toBe(200);
    expect(secondStart.body.conversation._id).toBe(firstStart.body.conversation._id);

    const conversationId = firstStart.body.conversation._id;
    const firstMessage = await withAuth('POST', `/api/messages/${conversationId}/messages`, sender)
      .field('text', 'Please review this document')
      .attach('files', Buffer.from('internal note'), { filename: 'note.txt', contentType: 'text/plain' });
    expect(firstMessage.status).toBe(201);
    expect(firstMessage.body.message.attachments).toHaveLength(1);
    expect(firstMessage.body.message.attachments[0]).not.toHaveProperty('storageName');

    const savedMessage = await Message.findById(firstMessage.body.message._id).select('+attachments.storageName');
    uploadedFilePath = path.join(
      process.cwd(),
      'uploads',
      'messages',
      institution._id.toString(),
      conversationId,
      savedMessage.attachments[0].storageName
    );

    const reply = await withAuth('POST', `/api/messages/${conversationId}/messages`, recipient)
      .send({ text: 'Looks good', replyTo: firstMessage.body.message._id });
    expect(reply.status).toBe(201);
    expect(reply.body.message.replyTo.text).toBe('Please review this document');

    const unread = await withAuth('GET', '/api/messages/conversations', recipient);
    expect(unread.body.conversations[0].unreadCount).toBeGreaterThan(0);

    const download = await withAuth(
      'GET',
      `/api/messages/${conversationId}/messages/${firstMessage.body.message._id}/attachments/${firstMessage.body.message.attachments[0]._id}`,
      recipient
    );
    expect(download.status).toBe(200);
    expect(Buffer.from(download.body).toString()).toBe('internal note');

    const forbidden = await withAuth('GET', `/api/messages/${conversationId}/messages`, outsider);
    expect(forbidden.status).toBe(404);
  });
});
