const test = require('node:test');
const assert = require('node:assert/strict');

const { sendAssignmentWebhook } = require('../utils/notifications');

test('assignment webhook dispatch is a no-op when no providers are configured', async () => {
  const slack = process.env.SLACK_ASSIGNMENT_WEBHOOK_URL;
  const teams = process.env.TEAMS_ASSIGNMENT_WEBHOOK_URL;
  delete process.env.SLACK_ASSIGNMENT_WEBHOOK_URL;
  delete process.env.TEAMS_ASSIGNMENT_WEBHOOK_URL;
  const oldFetch = global.fetch;
  global.fetch = async () => { throw new Error('unexpected request'); };
  try { assert.deepEqual(await sendAssignmentWebhook({ event: 'checkout' }), []); }
  finally {
    global.fetch = oldFetch;
    if (slack !== undefined) process.env.SLACK_ASSIGNMENT_WEBHOOK_URL = slack;
    if (teams !== undefined) process.env.TEAMS_ASSIGNMENT_WEBHOOK_URL = teams;
  }
});

test('assignment webhook sends checkout details to configured providers', async () => {
  const old = {
    slack: process.env.SLACK_ASSIGNMENT_WEBHOOK_URL,
    teams: process.env.TEAMS_ASSIGNMENT_WEBHOOK_URL,
    fetch: global.fetch,
  };
  process.env.SLACK_ASSIGNMENT_WEBHOOK_URL = 'https://hooks.slack.test/secret';
  process.env.TEAMS_ASSIGNMENT_WEBHOOK_URL = 'https://teams.test/secret';
  const calls = [];
  global.fetch = async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok: true }; };
  try {
    assert.deepEqual(await sendAssignmentWebhook({ event: 'checkout', asset: { name: 'Laptop', assetTag: 'AST-1' }, assignedTo: { name: 'A User' }, actor: 'Manager' }), [true, true]);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.body.text.includes('Laptop (AST-1) checked out to A User by Manager')));
  } finally {
    global.fetch = old.fetch;
    if (old.slack === undefined) delete process.env.SLACK_ASSIGNMENT_WEBHOOK_URL; else process.env.SLACK_ASSIGNMENT_WEBHOOK_URL = old.slack;
    if (old.teams === undefined) delete process.env.TEAMS_ASSIGNMENT_WEBHOOK_URL; else process.env.TEAMS_ASSIGNMENT_WEBHOOK_URL = old.teams;
  }
});
