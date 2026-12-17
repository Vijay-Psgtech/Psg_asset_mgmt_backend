const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const Assignment = require('../models/Assignment');
const Institution = require('../models/Institution');
const { assertAvailableStatusIsDeployable } = require('./assetStatusPolicy');
const { ConflictError, NotFoundError, ValidationError } = require('../utils/errors');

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

async function allocateInSession(session, {
  assetId,
  institution,
  assignedTo,
  checkedOutBy,
  dueDate,
  conditionOut,
  notes,
  acceptanceStatus = 'not_required',
  acceptanceTerms = '',
  availableStatusType,
}) {
  const asset = await Asset.findOne({ _id: assetId, institution }).session(session);
  if (!asset) throw new NotFoundError('Asset not found');
  if (asset.status !== 'available') {
    throw new ConflictError(`Asset is currently "${asset.status}" and cannot be checked out`);
  }
  assertAvailableStatusIsDeployable({ assetStatusLabels: availableStatusType ? [{ status: 'available', category: availableStatusType }] : [] });
  if (!assignedTo?.name) throw new ValidationError('assignedTo.name is required');

  const [assignment] = await Assignment.create([{
    institution: asset.institution,
    asset: asset._id,
    assignedTo,
    checkedOutBy,
    dueDate: dueDate || undefined,
    conditionOut,
    notes,
    status: 'assigned',
    acceptanceStatus,
    acceptanceTerms: acceptanceStatus === 'pending' ? acceptanceTerms : '',
  }], { session });

  asset.status = 'assigned';
  asset.currentAssignment = assignment._id;
  await asset.save({ session });
  return assignment;
}

async function allocateAsset(data) {
  const configuration = await Institution.findById(data.institution).select('configuration.assetStatusLabels').lean();
  const availableStatusType = configuration?.configuration?.assetStatusLabels?.find((entry) => entry.status === 'available')?.category;
  return inTransaction((session) => allocateInSession(session, { ...data, availableStatusType }));
}

async function allocateAssets({ assetIds, ...allocation }) {
  const uniqueAssetIds = [...new Set(assetIds.map((id) => id.toString().toLowerCase()))];
  if (uniqueAssetIds.length !== assetIds.length) {
    throw new ValidationError('Each asset can only appear once in a bulk checkout');
  }
  if (!uniqueAssetIds.length) throw new ValidationError('Select at least one asset');
  const configuration = await Institution.findById(allocation.institution).select('configuration.assetStatusLabels').lean();
  const availableStatusType = configuration?.configuration?.assetStatusLabels?.find((entry) => entry.status === 'available')?.category;
  return inTransaction(async (session) => {
    const assignments = [];
    for (const assetId of uniqueAssetIds) {
      assignments.push(await allocateInSession(session, { ...allocation, assetId, availableStatusType }));
    }
    return assignments;
  });
}

async function returnAsset({
  assignmentId,
  institution,
  checkedInBy,
  conditionIn,
  notes,
}) {
  return inTransaction(async (session) => {
    const assignment = await Assignment.findOne({ _id: assignmentId, institution })
      .session(session)
      .populate('asset');
    if (!assignment) throw new NotFoundError('Assignment not found');
    if (assignment.status === 'returned') {
      throw new ConflictError('This assignment has already been checked in');
    }

    assignment.status = 'returned';
    assignment.checkinDate = new Date();
    assignment.checkedInBy = checkedInBy;
    if (conditionIn) assignment.conditionIn = conditionIn;
    if (notes) assignment.notes = notes;
    await assignment.save({ session });

    if (assignment.asset) {
      assignment.asset.status = 'available';
      assignment.asset.currentAssignment = null;
      await assignment.asset.save({ session });
    }

    return assignment;
  });
}

function samePerson(first, second) {
  const firstEmail = first.email?.trim().toLowerCase();
  const secondEmail = second.email?.trim().toLowerCase();
  if (firstEmail && secondEmail) return firstEmail === secondEmail;
  return first.name.trim().toLowerCase() === second.name.trim().toLowerCase();
}

async function transferAssignment({
  assignmentId,
  institution,
  transferredBy,
  assignedTo,
  acceptanceStatus = 'not_required',
  acceptanceTerms = '',
}) {
  if (!assignedTo?.name?.trim()) throw new ValidationError('assignedTo.name is required');

  return inTransaction(async (session) => {
    const assignment = await Assignment.findOne({ _id: assignmentId, institution }).session(session);
    if (!assignment) throw new NotFoundError('Assignment not found');
    if (assignment.status === 'returned') throw new ConflictError('Cannot transfer a returned assignment');
    if (samePerson(assignment.assignedTo, assignedTo)) {
      throw new ConflictError('The asset is already assigned to this user');
    }

    assignment.transferHistory.push({
      from: assignment.assignedTo.toObject ? assignment.assignedTo.toObject() : assignment.assignedTo,
      to: assignedTo,
      transferredBy,
    });
    assignment.assignedTo = assignedTo;
    assignment.acceptanceStatus = acceptanceStatus;
    assignment.acceptanceTerms = acceptanceStatus === 'pending' ? acceptanceTerms : '';
    assignment.acceptedAt = null;
    await assignment.save({ session });
    return assignment;
  });
}

module.exports = {
  allocateAsset,
  allocateAssets,
  allocateInSession,
  returnAsset,
  transferAssignment,
};
