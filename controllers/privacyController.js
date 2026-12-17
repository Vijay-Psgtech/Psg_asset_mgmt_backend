const crypto = require('node:crypto');
const User = require('../models/User');
const Asset = require('../models/Asset');
const AssetAudit = require('../models/AssetAudit');
const Accessory = require('../models/Accessory');
const Assignment = require('../models/Assignment');
const ApprovalRequest = require('../models/ApprovalRequest');
const AssetRequest = require('../models/AssetRequest');
const AuditLog = require('../models/AuditLog');
const KitCheckout = require('../models/KitCheckout');
const License = require('../models/License');
const Maintenance = require('../models/Maintenance');
const Message = require('../models/Message');
const Notification = require('../models/Notification');
const PrivacyConsent = require('../models/PrivacyConsent');
const PrivacyRequest = require('../models/PrivacyRequest');
const DataRetentionPolicy = require('../models/DataRetentionPolicy');
const ApiToken = require('../models/ApiToken');
const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');
const Ticket = require('../models/Ticket');
const WorkflowRequest = require('../models/WorkflowRequest');
const { getPrivacyNotice } = require('../utils/privacyNotice');
const { recordAudit } = require('../utils/audit');
const { enqueueEmail } = require('../services/emailOutbox.service');
const logger = require('../utils/logger');
const { NotFoundError, ValidationError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');

exports.notice = asyncHandler(async (_req, res) => res.json(getPrivacyNotice()));

exports.getConsent = asyncHandler(async (req, res) => {
  const consent = await PrivacyConsent.findOne({ user: req.user._id }).lean();
  res.json({ notice: getPrivacyNotice(), consent });
});

exports.saveConsent = asyncHandler(async (req, res) => {
  const notice = getPrivacyNotice();
  if (req.body.noticeVersion !== notice.version) throw new ValidationError('The privacy notice changed. Review the current notice and submit again.');
  const now = new Date();
  const previous = await PrivacyConsent.findOne({ user: req.user._id });
  const consent = await PrivacyConsent.findOneAndUpdate(
    { user: req.user._id },
    {
      $set: {
        noticeVersion: notice.version,
        acknowledgedAt: now,
        productUpdates: req.body.productUpdates,
        productUpdatesChangedAt: previous?.productUpdates === req.body.productUpdates ? previous.productUpdatesChangedAt : now,
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
  );
  await recordAudit({ req, action: 'privacy_consent', entityType: 'PrivacyConsent', entityId: consent._id, entityLabel: notice.version, changes: { productUpdates: req.body.productUpdates } });
  res.json({ consent });
});

exports.createRequest = asyncHandler(async (req, res) => {
  const openCount = await PrivacyRequest.countDocuments({ requester: req.user._id, status: { $in: ['pending', 'in_review', 'awaiting_identity'] } });
  if (openCount >= 3) throw new ValidationError('You already have three open privacy requests. Wait for a response before submitting another.');
  const privacyRequest = await PrivacyRequest.create({
    requester: req.user._id,
    institution: req.user.institution?._id || req.user.institution || null,
    type: req.body.type,
    details: req.body.details || '',
  });
  await recordAudit({ req, action: 'privacy_request', entityType: 'PrivacyRequest', entityId: privacyRequest._id, entityLabel: privacyRequest.type });
  res.status(201).json({ request: privacyRequest });
});

exports.listMyRequests = asyncHandler(async (req, res) => {
  const requests = await PrivacyRequest.find({ requester: req.user._id }).sort({ createdAt: -1 }).lean();
  res.json({ requests });
});

exports.exportMyData = asyncHandler(async (req, res) => {
  const privacyRequest = await PrivacyRequest.findOne({ _id: req.params.id, requester: req.user._id, type: 'access' });
  if (!privacyRequest) throw new NotFoundError('Access request not found');
  const email = req.user.email.toLowerCase();
  const [assignments, auditEvents, assetRequests, messages, tokens, tickets, workflows, workflowRequests, approvals, assetAudits, accessories, kitCheckouts, licenses, maintenance, notifications, createdAssets] = await Promise.all([
    Assignment.find({ $or: [{ 'assignedTo.email': email }, { checkedOutBy: req.user._id }, { checkedInBy: req.user._id }, { acceptanceSigner: req.user._id }, { 'transferHistory.transferredBy': req.user._id }, { 'transferHistory.from.email': email }, { 'transferHistory.to.email': email }] })
      .select('-acceptanceSignature -acceptanceSignatureHash').lean(),
    AuditLog.find({ 'performedBy.id': req.user._id }).sort({ createdAt: -1 }).lean(),
    AssetRequest.find({ requester: req.user._id }).lean(),
    Message.find({ sender: req.user._id }).select('-attachments.storageName').sort({ createdAt: -1 }).lean(),
    ApiToken.find({ user: req.user._id }).select('name scopes expiresAt lastUsedAt revokedAt createdAt').lean(),
    Ticket.find({ $or: [{ requester: req.user._id }, { author: req.user._id }, { assignee: req.user._id }, { 'comments.author': req.user._id }] }).lean(),
    ServiceWorkflowRecord.find({ $or: [{ requestedBy: req.user._id }, { assignee: req.user._id }, { 'history.changedBy': req.user._id }] }).lean(),
    WorkflowRequest.find({ $or: [{ requester: req.user._id }, { fulfilledBy: req.user._id }, { 'approvalTrail.reviewer': req.user._id }] }).lean(),
    ApprovalRequest.find({ $or: [{ requestedBy: req.user._id }, { reviewedBy: req.user._id }, { 'reviewHistory.reviewedBy': req.user._id }, { 'approvalStages.reviewedBy': req.user._id }] }).lean(),
    AssetAudit.find({ $or: [{ createdBy: req.user._id }, { 'scans.scannedBy': req.user._id }] }).lean(),
    Accessory.find({ $or: [{ 'checkouts.checkedOutBy': req.user._id }, { 'checkouts.checkedInBy': req.user._id }, { 'checkouts.assignedTo.email': email }] }).select('name category checkouts').lean(),
    KitCheckout.find({ $or: [{ checkedOutBy: req.user._id }, { checkedInBy: req.user._id }, { 'assignedTo.email': email }] }).lean(),
    License.find({ assignedBy: req.user._id }).select('-licenseKey -productKey').lean(),
    Maintenance.find({ $or: [{ createdBy: req.user._id }, { completedBy: req.user._id }] }).lean(),
    Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).lean(),
    Asset.find({ createdBy: req.user._id }).select('-documents.filePath -qrCode').lean(),
  ]);
  const assetIds = [...new Set(assignments.map((assignment) => assignment.asset?.toString()).filter(Boolean))];
  const assets = assetIds.length ? await Asset.find({ _id: { $in: assetIds } }).select('-documents.filePath -qrCode').lean() : [];
  const data = {
    exportedAt: new Date().toISOString(),
    notice: getPrivacyNotice().version,
    profile: req.user.toSafeJSON(),
    assignments,
    assets,
    assetRequests,
    messages,
    auditEvents,
    apiTokens: tokens,
    tickets: tickets.map((ticket) => ({ ...ticket, comments: (ticket.comments || []).filter((comment) => String(comment.author) === String(req.user._id)) })),
    serviceWorkflows: workflows.map((workflow) => ({ ...workflow, history: (workflow.history || []).filter((entry) => String(entry.changedBy) === String(req.user._id)) })),
    workflowRequests: workflowRequests.map((item) => ({ ...item, approvalTrail: (item.approvalTrail || []).filter((entry) => String(entry.reviewer) === String(req.user._id)) })),
    approvals: approvals.map((item) => ({ ...item, approvalStages: (item.approvalStages || []).filter((entry) => String(entry.reviewedBy) === String(req.user._id)), reviewHistory: (item.reviewHistory || []).filter((entry) => String(entry.reviewedBy) === String(req.user._id)) })),
    assetAudits: assetAudits.map((item) => ({ ...item, scans: (item.scans || []).filter((scan) => String(scan.scannedBy) === String(req.user._id)) })),
    accessories: accessories.map((item) => ({ ...item, checkouts: (item.checkouts || []).filter((checkout) => String(checkout.checkedOutBy) === String(req.user._id) || String(checkout.checkedInBy) === String(req.user._id) || String(checkout.assignedTo?.email || '').toLowerCase() === email) })),
    kitCheckouts,
    licenses,
    maintenance,
    notifications,
    createdAssets,
  };
  const filename = `personal-data-${crypto.randomBytes(6).toString('hex')}.json`;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(JSON.stringify(data, null, 2));
});

exports.listRequestsForAdmin = asyncHandler(async (req, res) => {
  const requests = await PrivacyRequest.find().sort({ createdAt: 1 }).limit(500)
    .populate('requester', 'name email active').populate('reviewedBy', 'name email').lean();
  res.json({ requests });
});

exports.reviewRequest = asyncHandler(async (req, res) => {
  const privacyRequest = await PrivacyRequest.findById(req.params.id);
  if (!privacyRequest) throw new NotFoundError('Privacy request not found');
  privacyRequest.status = req.body.status;
  privacyRequest.response = req.body.response || '';
  privacyRequest.reviewedBy = req.user._id;
  privacyRequest.reviewedAt = new Date();

  if (privacyRequest.status === 'completed') {
    if (privacyRequest.type === 'deletion') {
      const policy = await DataRetentionPolicy.findOne({ key: 'global' }).lean();
      const retentionDays = policy?.deletedUserDays || 90;
      await User.updateOne(
        { _id: privacyRequest.requester },
        { $set: { active: false, deletedAt: new Date(), scheduledPurgeAt: new Date(Date.now() + retentionDays * 86400000) }, $inc: { refreshTokenVersion: 1 } },
      );
    }
    privacyRequest.completedAt = new Date();
  }
  await privacyRequest.save();
  const requester = await User.findById(privacyRequest.requester).select('email name').lean();
  if (requester?.email) {
    try {
      await enqueueEmail({
        to: requester.email,
        subject: `Privacy request update: ${privacyRequest.status.replaceAll('_', ' ')}`,
        text: `Hello ${requester.name},\n\nYour ${privacyRequest.type} privacy request is now ${privacyRequest.status.replaceAll('_', ' ')}.${privacyRequest.response ? `\n\nResponse: ${privacyRequest.response}` : ''}${privacyRequest.type === 'deletion' && privacyRequest.status === 'completed' ? '\n\nYour account has been disabled and its data is scheduled for erasure according to the configured retention period.' : ''}\n\nYou can contact your organization’s privacy contact for questions.`,
      });
    } catch (error) {
      logger.warn('privacy_request_email_enqueue_failed', { requestId: privacyRequest._id, errorName: error.name });
    }
  }
  await recordAudit({ req, action: 'privacy_request_review', entityType: 'PrivacyRequest', entityId: privacyRequest._id, entityLabel: privacyRequest.type, changes: { status: privacyRequest.status } });
  res.json({ request: privacyRequest });
});
