const test = require('node:test');
const assert = require('node:assert/strict');
const ApprovalRequest = require('../models/ApprovalRequest');
const Institution = require('../models/Institution');
const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');
const audit = require('../utils/audit');

const originalAudit = audit.recordAudit;
audit.recordAudit = async () => {};
const { review } = require('../controllers/approvalController');
audit.recordAudit = originalAudit;

const originalMethods = {
  findOne: ApprovalRequest.findOne,
  findOneAndUpdate: ApprovalRequest.findOneAndUpdate,
  institutionFindById: Institution.findById,
  workflowFindOne: ServiceWorkflowRecord.findOne,
};

function makeRequest() {
  return {
    _id: 'request-1',
    institution: 'institution-1',
    status: 'pending',
    requestType: 'change',
    title: 'Network upgrade',
    requestedBy: 'requester-1',
    requiredRole: 'admin',
    approvalStages: [
      { role: 'admin', status: 'pending' },
      { role: 'superadmin', status: 'pending' },
    ],
    currentStageIndex: 0,
    reviewHistory: [],
    relatedRecord: 'change-1',
  };
}

function makeChangeRecord() {
  return {
    status: 'pending_approval',
    history: [],
    save: async () => {},
  };
}

function installStubs(state) {
  ApprovalRequest.findOne = async () => state.request;
  ApprovalRequest.findOneAndUpdate = async (_filter, update) => {
    Object.entries(update.$set).forEach(([path, value]) => {
      const stageMatch = path.match(/^approvalStages\.(\d+)\.(\w+)$/);
      if (stageMatch) state.request.approvalStages[Number(stageMatch[1])][stageMatch[2]] = value;
      else state.request[path] = value;
    });
    state.request.reviewHistory.push(update.$push.reviewHistory);
    return state.request;
  };
  Institution.findById = () => ({ select: async () => ({ configuration: { automationRules: [] } }) });
  ServiceWorkflowRecord.findOne = async () => state.change;
}

async function performReview({ role, decision = 'approved', notes = 'Reviewed' }) {
  let response;
  let error;
  await review(
    {
      params: { id: 'request-1' },
      query: {},
      body: { decision, notes },
      user: { _id: `${role}-1`, role, institution: 'institution-1' },
    },
    { json: (body) => { response = body; } },
    (requestError) => { error = requestError; },
  );
  return { response, error };
}

test('sequential change approvals require each configured role and update the change at final approval', async () => {
  const state = { request: makeRequest(), change: makeChangeRecord() };
  installStubs(state);
  try {
    const firstStage = await performReview({ role: 'admin' });
    assert.equal(firstStage.error, undefined);
    assert.equal(firstStage.response.status, 'pending');
    assert.equal(firstStage.response.currentStageIndex, 1);
    assert.equal(firstStage.response.reviewHistory.length, 1);
    assert.equal(state.change.status, 'pending_approval');

    const wrongReviewer = await performReview({ role: 'admin' });
    assert.equal(wrongReviewer.error?.status, 403);
    assert.equal(state.request.reviewHistory.length, 1);

    const finalStage = await performReview({ role: 'superadmin', notes: 'Approved for release' });
    assert.equal(finalStage.error, undefined);
    assert.equal(finalStage.response.status, 'approved');
    assert.equal(finalStage.response.reviewHistory.length, 2);
    assert.equal(state.change.status, 'approved');
    assert.equal(state.change.history[0].status, 'approved');

    state.request = makeRequest();
    state.change = makeChangeRecord();
    const rejected = await performReview({ role: 'admin', decision: 'rejected' });
    assert.equal(rejected.error, undefined);
    assert.equal(rejected.response.status, 'rejected');
    assert.equal(state.change.status, 'rejected');
  } finally {
    ApprovalRequest.findOne = originalMethods.findOne;
    ApprovalRequest.findOneAndUpdate = originalMethods.findOneAndUpdate;
    Institution.findById = originalMethods.institutionFindById;
    ServiceWorkflowRecord.findOne = originalMethods.workflowFindOne;
  }
});
