const ApprovalRequest = require('../models/ApprovalRequest');
const Institution = require('../models/Institution');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, NotFoundError, ConflictError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');
const User = require('../models/User');
const { notifyUser, notifySafely } = require('../utils/notifications');
const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');

const runApprovalAutomations = async ({ request, institution, trigger }) => {
  const rules = institution.configuration?.automationRules || [];
  for (const rule of rules.filter((item) => item.enabled && item.trigger === trigger)) {
    let recipients = [];
    if (rule.action === 'notify_requester') {
      const requester = await User.findById(request.requestedBy).select('name email');
      if (requester) recipients = [requester];
    } else if (rule.action === 'notify_admin') {
      recipients = await User.find({
        institution: request.institution,
        role: { $in: ['admin', 'superadmin'] },
        active: true,
        deletedAt: null,
      }).select('name email').limit(50);
    }
    for (const recipient of recipients) {
      await notifySafely(() => notifyUser({
        user: recipient,
        type: 'system',
        title: `Approval ${trigger.replace('approval_', '')}`,
        message: `Approval request "${request.title}" is ${request.status}.`,
        entityType: 'ApprovalRequest',
        entityId: request._id,
      }));
    }
  }
};

exports.list = asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, {});
  if (req.user.role === 'asset_user') query.requestedBy = req.user._id;
  if (req.query.status && req.query.status !== 'all') query.status = req.query.status;
  const data = await ApprovalRequest.find(query)
    .populate('requestedBy', 'name email')
    .populate('reviewedBy', 'name email')
    .sort({ createdAt: -1 })
    .limit(200);
  res.json({ data });
});

exports.create = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const institutionId = scope.institution || req.body.institutionId;
  if (!institutionId) throw new ForbiddenError('Select an institution before requesting approval');
  const institution = await Institution.findById(institutionId).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');
  const policy = institution.configuration?.approvalPolicies?.find((item) => item.requestType === req.body.requestType);
  const approverRoles = policy?.approverRoles?.length
    ? policy.approverRoles
    : [policy?.approverRole || 'admin'];
  const request = await ApprovalRequest.create({
    ...req.body,
    institution: institutionId,
    requestedBy: req.user._id,
    requiredRole: approverRoles[0],
    approvalStages: approverRoles.map((role) => ({ role, status: 'pending' })),
    currentStageIndex: 0,
  });
  await recordAudit({ req, action: 'create', entityType: 'ApprovalRequest', entityId: request._id, entityLabel: request.title });
  await runApprovalAutomations({ request, institution, trigger: 'approval_created' });
  res.status(201).json(request);
});

exports.review = asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, { _id: req.params.id });
  const request = await ApprovalRequest.findOne(query);
  if (!request) throw new NotFoundError('Approval request not found');
  if (request.status !== 'pending') throw new ConflictError('Only pending requests can be reviewed');
  const hasStages = request.approvalStages?.length > 0;
  const stageIndex = hasStages ? request.currentStageIndex : 0;
  const stage = hasStages ? request.approvalStages[stageIndex] : { role: request.requiredRole };
  if (!stage) throw new ConflictError('This approval request has no active approval stage');
  if (stage.role === 'superadmin' && req.user.role !== 'superadmin') {
    throw new ForbiddenError('This request requires superadmin approval at the current stage');
  }
  const isFinal = req.body.decision === 'rejected' || !hasStages || stageIndex >= request.approvalStages.length - 1;
  const reviewedAt = new Date();
  const update = {
    $set: {
      reviewNotes: req.body.notes || '',
      ...(isFinal ? {
        status: req.body.decision,
        reviewedBy: req.user._id,
        reviewedAt,
      } : {
        [`approvalStages.${stageIndex}.status`]: req.body.decision,
        [`approvalStages.${stageIndex}.reviewedBy`]: req.user._id,
        [`approvalStages.${stageIndex}.reviewedAt`]: reviewedAt,
        [`approvalStages.${stageIndex}.notes`]: req.body.notes || '',
        currentStageIndex: stageIndex + 1,
      }),
      ...(hasStages && isFinal ? {
        [`approvalStages.${stageIndex}.status`]: req.body.decision,
        [`approvalStages.${stageIndex}.reviewedBy`]: req.user._id,
        [`approvalStages.${stageIndex}.reviewedAt`]: reviewedAt,
        [`approvalStages.${stageIndex}.notes`]: req.body.notes || '',
      } : {}),
    },
    $push: {
      reviewHistory: {
        stage: stageIndex,
        role: stage.role,
        decision: req.body.decision,
        reviewedBy: req.user._id,
        reviewedAt,
        notes: req.body.notes || '',
      },
    },
  };
  const reviewFilter = {
    _id: request._id,
    institution: request.institution,
    status: 'pending',
    ...(hasStages ? {
      currentStageIndex: stageIndex,
      [`approvalStages.${stageIndex}.status`]: 'pending',
    } : {}),
  };
  const reviewedRequest = await ApprovalRequest.findOneAndUpdate(
    reviewFilter,
    update,
    { returnDocument: 'after', runValidators: true },
  );
  if (!reviewedRequest) throw new ConflictError('This request was already reviewed');
  if (isFinal && reviewedRequest.relatedRecord) {
    const record = await ServiceWorkflowRecord.findOne({
      _id: reviewedRequest.relatedRecord,
      institution: reviewedRequest.institution,
      workflowType: 'changes',
      status: 'pending_approval',
    });
    if (record) {
      record.status = req.body.decision;
      record.history.push({
        status: req.body.decision,
        note: `Approval ${req.body.decision}${req.body.notes ? `: ${req.body.notes}` : ''}`,
        changedBy: req.user._id,
      });
      await record.save();
    }
  }
  await recordAudit({
    req,
    action: req.body.decision,
    entityType: 'ApprovalRequest',
    entityId: reviewedRequest._id,
    entityLabel: reviewedRequest.title,
    changes: { decision: reviewedRequest.status, notes: reviewedRequest.reviewNotes },
  });
  const institution = await Institution.findById(reviewedRequest.institution).select('configuration');
  if (institution) {
    if (isFinal) {
      await runApprovalAutomations({ request: reviewedRequest, institution, trigger: `approval_${reviewedRequest.status}` });
    }
  }
  res.json(reviewedRequest);
});
