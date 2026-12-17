const fs = require('node:fs/promises');
const path = require('node:path');
const Asset = require('../models/Asset');
const AssetAudit = require('../models/AssetAudit');
const AssetRequest = require('../models/AssetRequest');
const Assignment = require('../models/Assignment');
const Accessory = require('../models/Accessory');
const ApprovalRequest = require('../models/ApprovalRequest');
const AssetDisposal = require('../models/AssetDisposal');
const AuditLog = require('../models/AuditLog');
const Component = require('../models/Component');
const Consumable = require('../models/Consumable');
const Conversation = require('../models/Conversation');
const DataRetentionPolicy = require('../models/DataRetentionPolicy');
const DepreciationEntry = require('../models/DepreciationEntry');
const EmailOutbox = require('../models/EmailOutbox');
const Endpoint = require('../models/Endpoint');
const Eula = require('../models/Eula');
const Institution = require('../models/Institution');
const Kit = require('../models/Kit');
const KitCheckout = require('../models/KitCheckout');
const License = require('../models/License');
const Maintenance = require('../models/Maintenance');
const MaintenanceRecord = require('../models/MaintenanceRecord');
const Message = require('../models/Message');
const Notification = require('../models/Notification');
const PermissionGroup = require('../models/PermissionGroup');
const PrivacyConsent = require('../models/PrivacyConsent');
const PrivacyRequest = require('../models/PrivacyRequest');
const ApiToken = require('../models/ApiToken');
const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');
const Ticket = require('../models/Ticket');
const User = require('../models/User');
const WorkflowRequest = require('../models/WorkflowRequest');
const { UPLOAD_ROOT } = require('../middleware/upload');
const objectStorage = require('../utils/objectStorage');

const DAY_MS = 86400000;
const defaultPolicy = {
  deletedAssetDays: 90,
  deletedUserDays: 90,
  auditLogDays: 730,
  privacyRequestDays: 1095,
  automaticPurgeEnabled: false,
};

async function getPolicy() {
  let policy = await DataRetentionPolicy.findOne({ key: 'global' });
  if (!policy) policy = await DataRetentionPolicy.create({ key: 'global', ...defaultPolicy });
  return policy;
}

function oldEnough(days, now = new Date()) {
  return new Date(now.getTime() - days * DAY_MS);
}

async function purgeAsset(asset) {
  const assetWithPaths = await Asset.findById(asset._id).select('+documents.filePath').lean();
  const uploadRoot = path.resolve(UPLOAD_ROOT);
  for (const document of assetWithPaths?.documents || []) {
    const filePath = path.resolve(String(document.filePath || ''));
    const relative = path.relative(uploadRoot, filePath);
    if (relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
      await fs.unlink(filePath).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  const assetId = asset._id;
  await Promise.all([
    Assignment.deleteMany({ asset: assetId }),
    AssetRequest.deleteMany({ asset: assetId }),
    Maintenance.deleteMany({ asset: assetId }),
    MaintenanceRecord.deleteMany({ asset: assetId }),
    AssetDisposal.deleteMany({ asset: assetId }),
    DepreciationEntry.deleteMany({ asset: assetId }),
    Eula.deleteMany({ asset: assetId }),
    WorkflowRequest.deleteMany({ asset: assetId }),
    AssetAudit.deleteMany({ asset: assetId }),
    Kit.updateMany({ 'items.asset': assetId }, { $pull: { items: { asset: assetId } } }),
    KitCheckout.updateMany({ 'items.asset': assetId }, { $pull: { items: { asset: assetId } } }),
    AssetAudit.updateMany({ assets: assetId }, { $pull: { assets: assetId, scans: { asset: assetId } } }),
  ]);
  await Asset.deleteOne({ _id: assetId });
  return 1;
}

async function scrubUserReferences(user) {
  const userId = user._id;
  const email = String(user.email || '').toLowerCase();
  const actorFilter = { 'performedBy.id': userId };
  await Promise.all([
    Assignment.updateMany({ 'assignedTo.email': email }, {
      $set: { 'assignedTo.name': 'Former user' },
      $unset: { 'assignedTo.email': 1, 'assignedTo.department': 1 },
    }),
    Assignment.updateMany({
      $or: [{ checkedOutBy: userId }, { checkedInBy: userId }, { acceptanceSigner: userId }],
    }, {
      $unset: { checkedOutBy: 1, checkedInBy: 1, acceptanceSigner: 1, acceptanceSignature: 1, acceptanceSignatureHash: 1 },
    }),
    Asset.updateMany({ $or: [{ createdBy: userId }, { deletedBy: userId }] }, { $unset: { createdBy: 1, deletedBy: 1 } }),
    AuditLog.updateMany(actorFilter, {
      $set: { 'performedBy.name': 'Former user', 'performedBy.email': null, changes: null },
      $unset: { 'performedBy.id': 1, ipAddress: 1, userAgent: 1 },
    }),
    AuditLog.updateMany({ entityType: 'Auth', entityId: userId }, { $set: { entityLabel: 'Former user' }, $unset: { entityId: 1 } }),
    AssetAudit.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }),
    Maintenance.updateMany({ $or: [{ createdBy: userId }, { completedBy: userId }] }, { $unset: { createdBy: 1, completedBy: 1 } }),
    MaintenanceRecord.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }),
    Accessory.updateMany({ $or: [{ checkedOutBy: userId }, { checkedInBy: userId }] }, { $unset: { checkedOutBy: 1, checkedInBy: 1 } }),
    ApprovalRequest.updateMany({ $or: [{ requestedBy: userId }, { reviewedBy: userId }] }, { $unset: { requestedBy: 1, reviewedBy: 1 } }),
    AssetDisposal.updateMany({ disposedBy: userId }, { $unset: { disposedBy: 1 } }),
    Component.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }),
    Consumable.updateMany({ issuedBy: userId }, { $unset: { issuedBy: 1 } }),
    DepreciationEntry.updateMany({ postedBy: userId }, { $unset: { postedBy: 1 } }),
    Endpoint.updateMany({ importedBy: userId }, { $unset: { importedBy: 1 } }),
    Eula.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }),
    Institution.updateMany({ $or: [{ createdBy: userId }, { modulesUpdatedBy: userId }] }, { $unset: { createdBy: 1, modulesUpdatedBy: 1 } }),
    Kit.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }),
    KitCheckout.updateMany({ $or: [{ checkedOutBy: userId }, { checkedInBy: userId }] }, { $unset: { checkedOutBy: 1, checkedInBy: 1 } }),
    License.updateMany({ assignedBy: userId }, { $unset: { assignedBy: 1 } }),
    PermissionGroup.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }),
    ServiceWorkflowRecord.updateMany({ $or: [{ changedBy: userId }, { requestedBy: userId }, { assignee: userId }] }, { $unset: { changedBy: 1, requestedBy: 1, assignee: 1 } }),
    Ticket.updateMany({ $or: [{ author: userId }, { requester: userId }, { assignee: userId }] }, { $unset: { author: 1, requester: 1, assignee: 1 } }),
    WorkflowRequest.updateMany({ $or: [{ reviewer: userId }, { requester: userId }, { fulfilledBy: userId }] }, { $unset: { reviewer: 1, requester: 1, fulfilledBy: 1 } }),
    DataRetentionPolicy.updateMany({ updatedBy: userId }, { $unset: { updatedBy: 1 } }),
    ApiToken.deleteMany({ user: userId }),
    Notification.deleteMany({ recipient: userId }),
    AssetRequest.deleteMany({ requester: userId }),
    PrivacyConsent.deleteMany({ user: userId }),
    PrivacyRequest.updateMany({ reviewedBy: userId }, { $unset: { reviewedBy: 1 } }),
    EmailOutbox.deleteMany({ to: email }),
    KitCheckout.updateMany({ 'assignedTo.email': email }, { $set: { 'assignedTo.name': 'Former user' }, $unset: { 'assignedTo.email': 1, 'assignedTo.department': 1 } }),
  ]);

  const accessories = await Accessory.find({ $or: [
    { 'checkouts.checkedOutBy': userId }, { 'checkouts.checkedInBy': userId }, { 'checkouts.assignedTo.email': email },
  ] }).select('_id checkouts').lean();
  for (const accessory of accessories) {
    const checkouts = accessory.checkouts.map((checkout) => {
      const item = { ...checkout };
      if (String(item.checkedOutBy) === String(userId)) delete item.checkedOutBy;
      if (String(item.checkedInBy) === String(userId)) delete item.checkedInBy;
      if (String(item.assignedTo?.email || '').toLowerCase() === email) item.assignedTo = { name: 'Former user' };
      return item;
    });
    await Accessory.updateOne({ _id: accessory._id }, { $set: { checkouts } });
  }

  const uploadedAssets = await Asset.find({ 'documents.uploadedBy': userId }).select('_id documents').lean();
  for (const asset of uploadedAssets) {
    const documents = asset.documents.map((document) => {
      const item = { ...document };
      if (String(item.uploadedBy) === String(userId)) delete item.uploadedBy;
      return item;
    });
    await Asset.updateOne({ _id: asset._id }, { $set: { documents } });
  }

  const scannedAudits = await AssetAudit.find({ 'scans.scannedBy': userId }).select('_id scans').lean();
  for (const audit of scannedAudits) {
    const scans = audit.scans.map((scan) => {
      const item = { ...scan };
      if (String(item.scannedBy) === String(userId)) delete item.scannedBy;
      return item;
    });
    await AssetAudit.updateOne({ _id: audit._id }, { $set: { scans } });
  }

  const assignments = await Assignment.find({ $or: [
    { 'transferHistory.transferredBy': userId },
    { 'transferHistory.from.email': email },
    { 'transferHistory.to.email': email },
  ] }).select('_id transferHistory').lean();
  for (const assignment of assignments) {
    const history = assignment.transferHistory.map((entry) => {
      const item = { ...entry };
      if (String(item.transferredBy) === String(userId)) delete item.transferredBy;
      for (const side of ['from', 'to']) {
        if (String(item[side]?.email || '').toLowerCase() === email) item[side] = { name: 'Former user' };
      }
      return item;
    });
    await Assignment.updateOne({ _id: assignment._id }, { $set: { transferHistory: history } });
  }

  const workflowRecords = await ServiceWorkflowRecord.find({ 'history.changedBy': userId }).select('_id history').lean();
  for (const record of workflowRecords) {
    const history = record.history.map((entry) => {
      const item = { ...entry };
      if (String(item.changedBy) === String(userId)) delete item.changedBy;
      return item;
    });
    await ServiceWorkflowRecord.updateOne({ _id: record._id }, { $set: { history } });
  }

  const approvals = await ApprovalRequest.find({ $or: [
    { 'approvalStages.reviewedBy': userId }, { 'reviewHistory.reviewedBy': userId },
  ] }).select('_id approvalStages reviewHistory').lean();
  for (const approval of approvals) {
    const approvalStages = approval.approvalStages.map((stage) => {
      const item = { ...stage };
      if (String(item.reviewedBy) === String(userId)) delete item.reviewedBy;
      return item;
    });
    const reviewHistory = approval.reviewHistory.map((entry) => {
      const item = { ...entry };
      if (String(item.reviewedBy) === String(userId)) delete item.reviewedBy;
      return item;
    });
    await ApprovalRequest.updateOne({ _id: approval._id }, { $set: { approvalStages, reviewHistory } });
  }

  const workflowRequests = await WorkflowRequest.find({ 'approvalTrail.reviewer': userId }).select('_id approvalTrail').lean();
  for (const workflowRequest of workflowRequests) {
    const approvalTrail = workflowRequest.approvalTrail.map((entry) => {
      const item = { ...entry };
      if (String(item.reviewer) === String(userId)) delete item.reviewer;
      return item;
    });
    await WorkflowRequest.updateOne({ _id: workflowRequest._id }, { $set: { approvalTrail } });
  }

  const messages = await Message.find({ sender: userId }).select('+attachments.storageName').lean();
  const messageRoot = path.resolve(__dirname, '..', 'uploads', 'messages');
  for (const message of messages) {
    for (const attachment of message.attachments || []) {
      if (!attachment.storageName) continue;
      if (attachment.storageDriver === 's3') {
        await objectStorage.deleteObject(attachment.storageName);
      } else {
        const candidate = path.resolve(messageRoot, String(message.institution), String(message.conversation), path.basename(attachment.storageName));
        const relative = path.relative(messageRoot, candidate);
        if (relative && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
          await fs.unlink(candidate).catch((error) => { if (error.code !== 'ENOENT') throw error; });
        }
      }
    }
  }
  await Message.deleteMany({ sender: userId });
  await Conversation.updateMany({ 'members.user': userId }, { $pull: { members: { user: userId } } });
  const ownedConversations = await Conversation.find({ createdBy: userId }).select('_id members').lean();
  for (const conversation of ownedConversations) {
    const replacementOwner = conversation.members.find((member) => String(member.user) !== String(userId))?.user || null;
    if (replacementOwner) await Conversation.updateOne({ _id: conversation._id }, { $set: { createdBy: replacementOwner } });
    else await Conversation.deleteOne({ _id: conversation._id });
  }
}

async function previewPurge(now = new Date()) {
  const policy = await getPolicy();
  const [assets, users, auditLogs, privacyRequests] = await Promise.all([
    Asset.countDocuments({ status: 'deleted', deletedAt: { $lte: oldEnough(policy.deletedAssetDays, now) } }),
    User.countDocuments({ deletedAt: { $ne: null }, $or: [
      { scheduledPurgeAt: { $lte: now } },
      { scheduledPurgeAt: null, deletedAt: { $lte: oldEnough(policy.deletedUserDays, now) } },
    ] }),
    AuditLog.countDocuments({ createdAt: { $lte: oldEnough(policy.auditLogDays, now) } }),
    PrivacyRequest.countDocuments({ status: { $in: ['completed', 'rejected'] }, updatedAt: { $lte: oldEnough(policy.privacyRequestDays, now) } }),
  ]);
  return {
    policy: policy.toObject(),
    cutoff: {
      assets: oldEnough(policy.deletedAssetDays, now),
      users: oldEnough(policy.deletedUserDays, now),
      auditLogs: oldEnough(policy.auditLogDays, now),
      privacyRequests: oldEnough(policy.privacyRequestDays, now),
    },
    eligible: { assets, users, auditLogs, privacyRequests },
    automaticPurgeEnabled: policy.automaticPurgeEnabled,
  };
}

async function runDataRetention({ now = new Date() } = {}) {
  const policy = await getPolicy();
  const assets = await Asset.find({ status: 'deleted', deletedAt: { $lte: oldEnough(policy.deletedAssetDays, now) } }).select('_id');
  let purgedAssets = 0;
  for (const asset of assets) purgedAssets += await purgeAsset(asset);

  const users = await User.find({ deletedAt: { $ne: null }, $or: [
    { scheduledPurgeAt: { $lte: now } },
    { scheduledPurgeAt: null, deletedAt: { $lte: oldEnough(policy.deletedUserDays, now) } },
  ] }).select('+scheduledPurgeAt');
  for (const user of users) {
    await scrubUserReferences(user);
    await PrivacyRequest.updateMany({ requester: user._id }, {
      $set: { requester: null, details: '', response: 'Request processed; requester details were erased.' },
    });
    await User.deleteOne({ _id: user._id });
  }

  const auditResult = await AuditLog.deleteMany({ createdAt: { $lte: oldEnough(policy.auditLogDays, now) } });
  const requestResult = await PrivacyRequest.deleteMany({
    status: { $in: ['completed', 'rejected'] },
    updatedAt: { $lte: oldEnough(policy.privacyRequestDays, now) },
  });
  return {
    purgedAssets,
    purgedUsers: users.length,
    purgedAuditLogs: auditResult.deletedCount || 0,
    purgedPrivacyRequests: requestResult.deletedCount || 0,
  };
}

module.exports = { getPolicy, previewPurge, runDataRetention, defaultPolicy };
