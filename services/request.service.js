const mongoose = require('mongoose');
const WorkflowRequest = require('../models/WorkflowRequest');
const Asset = require('../models/Asset');
const User = require('../models/User');
const InstitutionModel = require('../models/Institution');
const allocationService = require('./allocation.service');
const { assertAvailableStatusIsDeployable } = require('./assetStatusPolicy');
const { ConflictError, ForbiddenError, NotFoundError, ValidationError } = require('../utils/errors');

async function inTransaction(operation) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await operation(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

function assertRequester(request, userId) {
  if (request.requester.toString() !== userId.toString()) {
    throw new ForbiddenError('Only the requester can submit this request');
  }
}

function assertNotSelfApproved(request, userId) {
  if (request.requester.toString() === userId.toString()) {
    throw new ForbiddenError('Requesters cannot approve or reject their own requests');
  }
}

async function createDraft({ institution, assetId, requester, note }) {
  return inTransaction(async (session) => {
    const asset = await Asset.findOne({ _id: assetId, institution }).session(session);
    if (!asset) throw new NotFoundError('Asset not found');
    if (asset.status !== 'available') throw new ConflictError('This asset is not currently requestable');
    const institutionConfig = await InstitutionModel.findById(institution).select('configuration.assetStatusLabels').session(session).lean();
    assertAvailableStatusIsDeployable(institutionConfig?.configuration);

    const [request] = await WorkflowRequest.create([{
      institution,
      asset: asset._id,
      requester,
      note: note || '',
      status: 'draft',
    }], { session });
    return request;
  });
}

async function submitRequest({ requestId, institution, requester }) {
  return inTransaction(async (session) => {
    const request = await WorkflowRequest.findOne({ _id: requestId, institution }).session(session);
    if (!request) throw new NotFoundError('Request not found');
    assertRequester(request, requester);
    if (request.status !== 'draft') throw new ConflictError('Only draft requests can be submitted');
    request.status = 'submitted';
    await request.save({ session });
    return request;
  });
}

function approvalStageFor(role, status) {
  if (status === 'submitted' && role === 'department_head') return 'L1';
  if (status === 'l1_approved' && role === 'asset_manager') return 'L2';
  throw new ForbiddenError('This role cannot review the request at its current stage');
}

async function reviewRequest({ requestId, institution, actor, decision, comments = '' }) {
  if (decision === 'rejected' && !comments.trim()) {
    throw new ValidationError('Comments are required when rejecting a request');
  }

  return inTransaction(async (session) => {
    const request = await WorkflowRequest.findOne({ _id: requestId, institution }).session(session);
    if (!request) throw new NotFoundError('Request not found');
    assertNotSelfApproved(request, actor._id);
    const stage = approvalStageFor(actor.role, request.status);

    request.approvalTrail.push({
      stage,
      role: actor.role,
      decision,
      comments: comments.trim(),
      reviewer: actor._id,
      reviewedAt: new Date(),
    });
    request.status = decision === 'rejected'
      ? 'rejected'
      : stage === 'L1' ? 'l1_approved' : 'l2_approved';
    await request.save({ session });
    return request;
  });
}

async function fulfillRequest({ requestId, institution, actor }) {
  return inTransaction(async (session) => {
    const request = await WorkflowRequest.findOne({ _id: requestId, institution }).session(session);
    if (!request) throw new NotFoundError('Request not found');
    if (request.status !== 'l2_approved') {
      throw new ConflictError('Only L2-approved requests can be fulfilled');
    }

    const requester = await User.findById(request.requester).session(session);
    if (!requester || !requester.active || requester.deletedAt) {
      throw new NotFoundError('Requesting user is no longer active');
    }
    const assignment = await allocationService.allocateInSession(session, {
      assetId: request.asset,
      institution,
      assignedTo: { name: requester.name, email: requester.email },
      checkedOutBy: actor._id,
    });

    request.status = 'fulfilled';
    request.assignment = assignment._id;
    request.fulfilledBy = actor._id;
    request.fulfilledAt = new Date();
    await request.save({ session });
    return { request, assignment };
  });
}

async function listRequests({ institution }) {
  return WorkflowRequest.find({ institution }).sort({ createdAt: -1 });
}

async function listMine({ institution, requester }) {
  return WorkflowRequest.find({ institution, requester }).sort({ createdAt: -1 });
}

module.exports = {
  createDraft,
  submitRequest,
  reviewRequest,
  fulfillRequest,
  listRequests,
  listMine,
};
