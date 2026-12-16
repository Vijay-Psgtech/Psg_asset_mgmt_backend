import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, jest } from '@jest/globals';

const require = createRequire(import.meta.url);
const cron = require('node-cron');

async function assertScheduler({
  schedulerPath,
  schedulerFunction,
  servicePath,
  jobFunction,
  schedule,
  timezone,
  result,
}) {
  const service = require(servicePath);
  const originalJob = service[jobFunction];
  const jobMock = jest.fn().mockResolvedValue(result);
  service[jobFunction] = jobMock;
  const scheduleSpy = jest.spyOn(cron, 'schedule').mockImplementation((...args) => ({
    expression: args[0],
    callback: args[1],
    options: args[2],
  }));
  delete require.cache[require.resolve(schedulerPath)];

  try {
    const scheduler = require(schedulerPath);
    const task = scheduler[schedulerFunction]();

    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    expect(task.expression).toBe(schedule);
    if (timezone) expect(task.options).toMatchObject({ timezone });

    await task.callback();
    expect(jobMock).toHaveBeenCalledTimes(1);
  } finally {
    service[jobFunction] = originalJob;
    scheduleSpy.mockRestore();
    delete require.cache[require.resolve(schedulerPath)];
  }
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('cron scheduler wiring', () => {
  it('runs warranty reminders daily at the configured timezone', async () => {
    await assertScheduler({
      schedulerPath: '../utils/warrantyReminderScheduler.js',
      schedulerFunction: 'startWarrantyReminderScheduler',
      servicePath: '../services/warrantyReminderJob.js',
      jobFunction: 'runWarrantyReminderJob',
      schedule: '0 8 * * *',
      timezone: process.env.WARRANTY_REMINDER_TIMEZONE || 'UTC',
      result: 4,
    });
  });

  it('runs scheduled maintenance ticket generation daily', async () => {
    await assertScheduler({
      schedulerPath: '../utils/maintenanceScheduler.js',
      schedulerFunction: 'startMaintenanceScheduler',
      servicePath: '../services/maintenanceTicketJob.js',
      jobFunction: 'runMaintenanceTicketJob',
      schedule: '0 0 * * *',
      timezone: process.env.MAINTENANCE_TIMEZONE || 'UTC',
      result: 1,
    });
  });

  it('processes the email outbox every minute', async () => {
    await assertScheduler({
      schedulerPath: '../utils/emailQueueScheduler.js',
      schedulerFunction: 'startEmailQueueScheduler',
      servicePath: '../services/emailOutbox.service.js',
      jobFunction: 'processEmailQueue',
      schedule: '* * * * *',
      result: { sent: 1, failed: 0 },
    });
  });
});
