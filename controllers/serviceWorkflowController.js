const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');
const ApprovalRequest = require('../models/ApprovalRequest');
const Institution = require('../models/Institution');
const User = require('../models/User');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, NotFoundError, ValidationError, ConflictError, UnauthorizedError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');
const { issueCredential, hashCredentialId } = require('../middleware/verifySignedIntegration');

const STATUS_BY_TYPE = {
  tasks: ['open', 'in_progress', 'blocked', 'completed', 'cancelled'],
  problems: ['open', 'investigating', 'known_error', 'resolved', 'closed'],
  changes: ['pending_approval', 'approved', 'rejected', 'scheduled', 'implementing', 'completed', 'cancelled'],
  releases: ['planned', 'testing', 'ready', 'deployed', 'rolled_back', 'cancelled'],
  'knowledge-base': ['draft', 'published', 'archived'],
  'deployment-tracking': ['planned', 'approved', 'scheduled', 'completed', 'failed', 'cancelled'],
};

const getInstitutionId = (req) => scopeInstitution(req, {}).institution || req.body.institutionId || null;

const list = (workflowType) => asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, { workflowType });
  if (req.query.status && req.query.status !== 'all') query.status = req.query.status;
  if (req.user.role === 'asset_user') {
    if (workflowType === 'knowledge-base') {
      query.status = 'published';
    } else {
      query.$or = [{ requestedBy: req.user._id }, { assignee: req.user._id }];
    }
  }
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const records = await ServiceWorkflowRecord.find(query)
    .populate('requestedBy', 'name email')
    .populate('assignee', 'name email')
    .sort({ updatedAt: -1 })
    .limit(limit);
  res.json({ data: records });
});

const create = (workflowType) => asyncHandler(async (req, res) => {
  if (workflowType === 'knowledge-base' && !req.body.body?.trim()) {
    throw new ValidationError('Knowledge articles require article content');
  }
  if (workflowType === 'changes' && !req.body.description?.trim()) {
    throw new ValidationError('Changes require a description of the planned work');
  }
  const institutionId = getInstitutionId(req);
  if (!institutionId) throw new ForbiddenError('Select an institution before creating this record');
  const institution = await Institution.findById(institutionId).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');

  const initialStatus = {
    tasks: 'open',
    problems: 'open',
    changes: 'pending_approval',
    releases: 'planned',
    'knowledge-base': 'draft',
    'deployment-tracking': 'planned',
  }[workflowType];
  if (req.body.assignee) {
    const assignee = await User.findOne({
      _id: req.body.assignee,
      active: true,
      deletedAt: null,
      $or: [{ institution: institutionId }, { institutions: institutionId }],
    }).select('_id');
    if (!assignee) throw new ValidationError('Assignee must be an active user in this institution');
  }
  const record = await ServiceWorkflowRecord.create({
    ...req.body,
    institution: institutionId,
    workflowType,
    status: initialStatus,
    requestedBy: req.user._id,
    history: [{ status: initialStatus, note: 'Created', changedBy: req.user._id }],
  });

  if (workflowType === 'changes') {
    const policy = institution.configuration?.approvalPolicies?.find((item) => item.requestType === 'change');
    const roles = policy?.approverRoles?.length ? policy.approverRoles : [policy?.approverRole || 'admin'];
    let approval;
    try {
      approval = await ApprovalRequest.create({
        institution: institutionId,
        requestType: 'change',
        title: record.title,
        description: record.description,
        requestedBy: req.user._id,
        requiredRole: roles[0],
        approvalStages: roles.map((role) => ({ role, status: 'pending' })),
        currentStageIndex: 0,
        relatedRecord: record._id,
      });
    } catch (error) {
      await record.deleteOne();
      throw error;
    }
    record.approvalRequest = approval._id;
    await record.save();
  }

  await recordAudit({ req, action: 'create', entityType: workflowType, entityId: record._id, entityLabel: record.title });
  res.status(201).json(record);
});

const update = (workflowType) => asyncHandler(async (req, res) => {
  const record = await ServiceWorkflowRecord.findOne({
    _id: req.params.id,
    workflowType,
    ...scopeInstitution(req, {}),
  });
  if (!record) throw new NotFoundError('Workflow record not found');
  if (workflowType === 'changes' && record.status === 'pending_approval') {
    throw new ConflictError('A change cannot be edited while its approval is pending');
  }
  if (req.body.status && !STATUS_BY_TYPE[workflowType].includes(req.body.status)) {
    throw new ValidationError('Status is not valid for this workflow');
  }
  if (workflowType === 'changes' && ['pending_approval', 'approved', 'rejected'].includes(req.body.status)) {
    throw new ValidationError('Change approval status is controlled by the approval workflow');
  }
  if (req.body.assignee) {
    const assignee = await User.findOne({
      _id: req.body.assignee,
      active: true,
      deletedAt: null,
      $or: [{ institution: record.institution }, { institutions: record.institution }],
    }).select('_id');
    if (!assignee) throw new ValidationError('Assignee must be an active user in this institution');
  }

  const mutableFields = [
    'title', 'description', 'status', 'priority', 'category', 'assignee', 'dueAt',
    'impact', 'risk', 'rootCause', 'resolution', 'windowStart', 'windowEnd',
    'version', 'environment', 'body', 'tags',
  ];
  const changes = {};
  for (const field of mutableFields) {
    if (req.body[field] !== undefined) {
      record[field] = req.body[field];
      changes[field] = req.body[field];
    }
  }
  if (req.body.status && req.body.status !== record.history.at(-1)?.status) {
    record.history.push({
      status: req.body.status,
      note: req.body.note || '',
      changedBy: req.user._id,
    });
  }
  await record.save();
  await recordAudit({ req, action: 'update', entityType: workflowType, entityId: record._id, entityLabel: record.title, changes });
  res.json(record);
});

const issueDeploymentCallback = asyncHandler(async (req, res) => {
  const record = await ServiceWorkflowRecord.findOne({
    _id: req.params.id,
    workflowType: 'deployment-tracking',
    ...scopeInstitution(req, {}),
  });
  if (!record) throw new NotFoundError('Deployment record not found');
  const credential = issueCredential('DEPLOYMENT_CALLBACK_SIGNING_SECRET');
  record.callbackCredentialHash = credential.credentialIdHash;
  record.callbackLastRequestAt = null;
  await record.save();
  res.status(201).json({
    credentialId: credential.credentialId,
    credentialSecret: credential.credentialSecret,
    signature: 'HMAC-SHA256 over "<timestamp>.<exact request body bytes>"',
    headers: ['X-Credential-Id', 'X-Timestamp', 'X-Signature'],
  });
});

const updateDeploymentStatusCallback = asyncHandler(async (req, res) => {
  const record = await ServiceWorkflowRecord.findOne({
    workflowType: 'deployment-tracking',
    callbackCredentialHash: hashCredentialId(req.integrationCredentialId),
  }).select('+callbackCredentialHash +callbackLastRequestAt');
  if (!record) throw new UnauthorizedError('Deployment callback credential has been revoked or is unknown');
  if (record.callbackLastRequestAt && record.callbackLastRequestAt >= req.integrationTimestamp) {
    throw new ConflictError('This deployment callback has already been processed');
  }
  const institution = await Institution.findById(record.institution).select('status disabledModules').lean();
  if (!institution || institution.status !== 'active' || institution.disabledModules?.includes('deployment-tracking')) {
    throw new ForbiddenError('Deployment tracking is not enabled for this institution');
  }

  const historyEntry = {
    status: req.body.status,
    note: req.body.note || 'Status reported by deployment integration',
    source: 'integration',
    changedAt: new Date(),
  };
  const updated = await ServiceWorkflowRecord.findOneAndUpdate(
    {
      _id: record._id,
      callbackCredentialHash: hashCredentialId(req.integrationCredentialId),
      $or: [
        { callbackLastRequestAt: null },
        { callbackLastRequestAt: { $lt: req.integrationTimestamp } },
      ],
    },
    {
      $set: {
        status: req.body.status,
        callbackLastRequestAt: req.integrationTimestamp,
        ...(req.body.note !== undefined ? { resolution: req.body.note } : {}),
      },
      $push: { history: historyEntry },
    },
    { returnDocument: 'after', runValidators: true },
  );
  if (!updated) throw new ConflictError('A newer deployment callback was already processed');
  res.json({ id: updated._id, status: updated.status, updatedAt: updated.updatedAt });
});

module.exports = { list, create, update, issueDeploymentCallback, updateDeploymentStatusCallback, STATUS_BY_TYPE };
