const test = require('node:test');
const assert = require('node:assert/strict');
const controller = require('../controllers/serviceWorkflowController');

async function invokeCreate(workflowType, body) {
  let error;
  await controller.create(workflowType)(
    { body, user: { _id: 'admin-1', role: 'admin' } },
    {},
    (requestError) => { error = requestError; },
  );
  return error;
}

test('knowledge articles require content and changes require a planned-work description', async () => {
  const articleError = await invokeCreate('knowledge-base', { title: 'Printer setup' });
  const changeError = await invokeCreate('changes', { title: 'Network upgrade' });

  assert.equal(articleError?.status, 400);
  assert.equal(articleError?.message, 'Knowledge articles require article content');
  assert.equal(changeError?.status, 400);
  assert.equal(changeError?.message, 'Changes require a description of the planned work');
});
