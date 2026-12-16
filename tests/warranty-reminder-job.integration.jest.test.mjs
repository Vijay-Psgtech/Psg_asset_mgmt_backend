import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  Asset,
  clearDatabase,
  connect,
  createTestAsset,
  createTestInstitution,
  createTestUser,
  disconnect,
  EmailOutbox,
  Notification,
  User,
} from './helpers/integrationApp.mjs';
import { runWarrantyReminderJob, WARRANTY_WINDOWS } from '../services/warrantyReminderJob.js';

beforeAll(async () => {
  await connect();
  await Promise.all([Asset.init(), User.init(), Notification.init(), EmailOutbox.init()]);
});

beforeEach(async () => {
  await clearDatabase();
});

afterEach(() => {
  jest.useRealTimers();
});

afterAll(async () => {
  await disconnect();
});

describe('warranty reminder job', () => {
  it('notifies once at the 90/60/30/7-day windows and remains idempotent when rerun', async () => {
    const now = new Date('2025-01-01T12:00:00.000Z');
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    jest.setSystemTime(now);

    const institution = await createTestInstitution();
    const admin = await createTestUser({
      institution,
      role: 'admin',
      email: 'warranty-admin@example.test',
    });
    const manager = await createTestUser({
      institution,
      role: 'asset_manager',
      email: 'warranty-manager@example.test',
    });

    for (const days of WARRANTY_WINDOWS) {
      const expiry = new Date(Date.UTC(2025, 0, 1 + days, 12));
      await createTestAsset(institution, {
        assetTag: `AST-WARRANTY-${days}`,
        name: `Warranty ${days}`,
        warrantyExpiry: expiry,
      });
    }
    await createTestAsset(institution, {
      assetTag: 'AST-WARRANTY-DELETED',
      status: 'deleted',
      warrantyExpiry: new Date(Date.UTC(2025, 0, 31, 12)),
    });
    await createTestAsset(institution, {
      assetTag: 'AST-WARRANTY-OUTSIDE',
      warrantyExpiry: new Date(Date.UTC(2025, 1, 1, 12)),
    });

    const firstRun = await runWarrantyReminderJob();
    const secondRun = await runWarrantyReminderJob();

    expect(firstRun).toBe(8);
    expect(secondRun).toBe(0);
    expect(await Notification.countDocuments({})).toBe(8);
    expect(await Notification.distinct('entityId')).toHaveLength(4);
    expect(await EmailOutbox.countDocuments({ status: 'queued' })).toBe(8);
    expect(await Notification.countDocuments({ recipient: admin._id })).toBe(4);
    expect(await Notification.countDocuments({ recipient: manager._id })).toBe(4);
    expect(await Notification.countDocuments({ title: 'Warranty expires in 31 days' })).toBe(0);
  });
});
