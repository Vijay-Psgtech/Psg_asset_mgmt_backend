const test = require('node:test');
const assert = require('node:assert/strict');
const { addBusinessHours, calculateSlaDeadlines } = require('../utils/ticketSla');

const calendar = {
  timezone: 'UTC',
  workingDays: [1, 2, 3, 4, 5],
  startTime: '09:00',
  endTime: '17:00',
  holidays: [],
};

test('calculates SLA due times inside business hours', () => {
  const deadlines = calculateSlaDeadlines({
    priority: 'high',
    slaRules: [{ priority: 'high', responseHours: 2, resolutionHours: 4 }],
    businessHours: calendar,
    now: new Date('2024-01-08T16:00:00.000Z'),
  });

  assert.equal(deadlines.responseDueAt.toISOString(), '2024-01-09T10:00:00.000Z');
  assert.equal(deadlines.resolutionDueAt.toISOString(), '2024-01-09T12:00:00.000Z');
});

test('skips weekends and configured holidays', () => {
  const dueAt = addBusinessHours(new Date('2024-01-05T16:00:00.000Z'), 2, {
    ...calendar,
    holidays: [{ date: '2024-01-08', name: 'Holiday' }],
  });

  assert.equal(dueAt.toISOString(), '2024-01-09T10:00:00.000Z');
});

test('keeps wall-clock SLA behavior when no business calendar is configured', () => {
  const deadlines = calculateSlaDeadlines({
    priority: 'normal',
    slaRules: [{ priority: 'normal', responseHours: 1, resolutionHours: 4 }],
    now: new Date('2024-01-05T16:00:00.000Z'),
  });

  assert.equal(deadlines.responseDueAt.toISOString(), '2024-01-05T17:00:00.000Z');
});

test('uses the institution timezone across a daylight-saving transition', () => {
  const dueAt = addBusinessHours(new Date('2024-03-08T21:00:00.000Z'), 2, {
    ...calendar,
    timezone: 'America/New_York',
  });

  assert.equal(dueAt.toISOString(), '2024-03-11T14:00:00.000Z');
});
