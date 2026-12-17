import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  clearDatabase, connect, createTestInstitution, createTestUser, disconnect,
  EmailOutbox, License, Notification, User,
} from './helpers/integrationApp.mjs';
import { runLicenseReminderJob } from '../services/licenseReminderJob.js';

beforeAll(async () => {
  await connect();
  await Promise.all([User.init(), License.init(), Notification.init(), EmailOutbox.init()]);
});
beforeEach(async () => { await clearDatabase(); });
afterAll(async () => { await disconnect(); });

describe('license expiry reminder job', () => {
  it('queues email and in-app reminders at configured windows, once per recipient and license', async () => {
    const now = new Date('2025-01-01T12:00:00.000Z');
    const institution = await createTestInstitution({
      configuration: { notificationSettings: { licenseReminderDays: [30], alertEmails: ['ops@example.test'] } },
    });
    const admin = await createTestUser({ institution, role: 'admin', email: 'license-admin@example.test' });
    await createTestUser({ institution, role: 'employee', email: 'ops@example.test' });
    await License.create({
      institution: institution._id,
      name: 'Design Suite',
      seats: 20,
      expirationDate: new Date(Date.UTC(2025, 0, 31, 12)),
    });

    expect(await runLicenseReminderJob({ now })).toBe(2);
    expect(await runLicenseReminderJob({ now })).toBe(0);
    expect(await Notification.countDocuments({ title: 'License expires in 30 days' })).toBe(2);
    expect(await EmailOutbox.countDocuments({ status: 'queued', subject: 'License expires in 30 days' })).toBe(2);
    expect(await Notification.countDocuments({ recipient: admin._id })).toBe(1);
  });
});
