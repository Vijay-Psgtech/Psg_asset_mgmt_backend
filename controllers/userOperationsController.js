const crypto = require('node:crypto');
const User = require('../models/User');
const Institution = require('../models/Institution');
const Assignment = require('../models/Assignment');
const Accessory = require('../models/Accessory');
const Consumable = require('../models/Consumable');
const License = require('../models/License');
const AssetRequest = require('../models/AssetRequest');
const WorkflowRequest = require('../models/WorkflowRequest');
const ApprovalRequest = require('../models/ApprovalRequest');
const Ticket = require('../models/Ticket');
const PrivacyRequest = require('../models/PrivacyRequest');
const Notification = require('../models/Notification');
const PrivacyConsent = require('../models/PrivacyConsent');
const PermissionGroup = require('../models/PermissionGroup');
const { recordAudit } = require('../utils/audit');
const notifications = require('../utils/notifications');
const { signAccessToken } = require('../utils/tokens');
const allocationService = require('../services/allocation.service');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, NotFoundError, ValidationError, ServiceUnavailableError } = require('../utils/errors');

function currentInstitution(req) {
  return scopeInstitution(req, {}).institution || req.user?.institution?._id || req.user?.institution;
}

function belongsTo(user, institution) {
  const id = institution?.toString?.();
  return Boolean(id && (user.institution?.toString() === id || (user.institutions || []).some((entry) => entry.toString() === id)));
}

async function managedUser(req, id) {
  const user = await User.findOne({ _id: id, deletedAt: null });
  if (!user) throw new NotFoundError('User not found');
  const activeInstitution = currentInstitution(req);
  if (req.user.role === 'superadmin') {
    if (!activeInstitution) throw new ForbiddenError('Select an institution before managing user inventory');
    if (!belongsTo(user, activeInstitution)) throw new NotFoundError('User not found');
  }
  if (req.user.role === 'admin') {
    const institution = currentInstitution(req)?.toString();
    if (!institution || !['asset_user', 'service_technician'].includes(user.role)
      || !(user.institutions || []).some((entry) => entry.toString() === institution)
      && user.institution?.toString() !== institution) throw new NotFoundError('User not found');
  }
  if (user._id.equals(req.user._id)) throw new ValidationError('This action cannot target your own account');
  return user;
}

const personMatch = (user) => ({
  $or: [
    { 'assignedTo.email': user.email },
    ...(user.name ? [{ 'assignedTo.email': { $in: [null, ''] }, 'assignedTo.name': user.name }] : []),
  ],
});

exports.assignedItems = async (req, res, next) => {
  try {
    const user = await managedUser(req, req.params.id);
    const institution = currentInstitution(req);
    const [assignments, accessories, consumables, licenses] = await Promise.all([
      Assignment.find({ institution, ...personMatch(user) }).populate('asset', 'name assetTag category status').sort({ checkoutDate: -1 }).lean(),
      Accessory.find({ institution, 'checkouts.assignedTo.email': user.email }).select('name category checkouts').lean(),
      Consumable.find({ institution, 'issues.assignedTo.email': user.email }).select('name category issues').lean(),
      License.find({ institution, 'seatAssignments.assignedTo.email': user.email }).select('name vendor category seatAssignments').lean(),
    ]);
    const accessoryItems = accessories.flatMap((item) => item.checkouts.filter((entry) => entry.assignedTo.email === user.email).map((entry) => ({ item: item.name, category: item.category, quantity: entry.quantity, checkoutDate: entry.checkoutDate, checkinDate: entry.checkinDate })));
    const consumableItems = consumables.flatMap((item) => item.issues.filter((entry) => entry.assignedTo.email === user.email).map((entry) => ({ item: item.name, category: item.category, quantity: entry.quantity, issuedDate: entry.issuedDate })));
    const licenseItems = licenses.flatMap((item) => item.seatAssignments.filter((entry) => entry.assignedTo.email === user.email).map((entry) => ({ item: item.name, vendor: item.vendor, category: item.category, assignedDate: entry.assignedDate })));
    res.json({ user: user.toSafeJSON(), assets: assignments, accessories: accessoryItems, consumables: consumableItems, licenses: licenseItems });
  } catch (error) { next(error); }
};

exports.bulkAction = async (req, res, next) => {
  try {
    const { userIds, action, updates = {} } = req.body;
    if (!Array.isArray(userIds) || userIds.length < 1 || userIds.length > 100) throw new ValidationError('Select between 1 and 100 users');
    const uniqueIds = [...new Set(userIds.map(String))];
    const users = await Promise.all(uniqueIds.map((id) => managedUser(req, id)));
    if (action === 'edit') {
      const editable = ['active', 'location', 'department', 'manager', 'phone', 'website', 'permissionGroups'];
      if (!Object.keys(updates).length || Object.keys(updates).some((key) => !editable.includes(key))) throw new ValidationError('Bulk edit includes unsupported fields');
      if (updates.active !== undefined && typeof updates.active !== 'boolean') throw new ValidationError('active must be a boolean');
      if (updates.permissionGroups !== undefined) {
        const institution = currentInstitution(req);
        const groupIds = [...new Set(updates.permissionGroups.map(String))];
        const groups = await PermissionGroup.find({ _id: { $in: groupIds }, institution }).select('_id');
        if (groups.length !== groupIds.length) throw new ValidationError('Select permission groups from the active institution');
        updates.permissionGroups = groupIds;
      }
      for (const user of users) {
        Object.assign(user, updates);
        await user.save();
      }
    } else if (action === 'checkin') {
      const institution = currentInstitution(req);
      let checkedIn = 0;
      for (const user of users) {
        const active = await Assignment.find({ institution, ...personMatch(user), checkinDate: null }).select('_id asset');
        for (const assignment of active) {
          await allocationService.returnAsset({ assignmentId: assignment._id, institution, checkedInBy: req.user._id, conditionIn: updates.conditionIn || 'Bulk check-in' });
          checkedIn += 1;
        }
        const accessories = await Accessory.find({ institution, 'checkouts.assignedTo.email': user.email });
        for (const item of accessories) {
          let changed = false;
          for (const checkout of item.checkouts) if (checkout.assignedTo.email === user.email && !checkout.checkinDate) { checkout.checkinDate = new Date(); checkout.checkedInBy = req.user._id; changed = true; checkedIn += 1; }
          if (changed) await item.save();
        }
        const licenses = await License.find({ institution, 'seatAssignments.assignedTo.email': user.email });
        for (const license of licenses) {
          const before = license.seatAssignments.length;
          license.seatAssignments = license.seatAssignments.filter((seat) => seat.assignedTo.email !== user.email);
          checkedIn += before - license.seatAssignments.length;
          if (before !== license.seatAssignments.length) await license.save();
        }
      }
      await Promise.all(users.map((user) => recordAudit({ req, action: 'return', entityType: 'User', entityId: user._id, entityLabel: user.email, changes: { bulkAction: action, checkedIn } })));
      res.json({ updated: users.length, checkedIn });
      return;
    } else if (action === 'delete') {
      for (const user of users) { user.active = false; user.deletedAt = new Date(); user.loginEnabled = false; user.refreshTokenVersion += 1; await user.save(); }
    } else if (action === 'password_reset') {
      if (!notifications.isPasswordResetDeliveryConfigured()) throw new ServiceUnavailableError('Password reset email delivery is not configured');
      let sent = 0;
      for (const user of users) {
        if (!user.active || user.loginEnabled === false || user.provisioningSource !== 'local' || !user.email) continue;
        const token = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        user.passwordResetTokenHash = tokenHash;
        user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
        await user.save();
        const url = new URL('/login', process.env.CLIENT_URL || 'http://localhost:5173');
        url.searchParams.set('resetToken', token);
        const delivered = await notifications.sendPasswordResetEmail({ to: user.email, subject: 'Reset your Asset Manager password', text: `An administrator requested a password reset link for your account. It expires in one hour:\n\n${url.toString()}` });
        if (!delivered) throw new ServiceUnavailableError('A password reset email could not be delivered; check SMTP settings');
        sent += 1;
      }
      res.json({ updated: users.length, sent });
      return;
    } else if (action === 'email_assigned') {
      if (!notifications.isEmailConfigured()) throw new ServiceUnavailableError('Email delivery is not configured');
      const institution = currentInstitution(req);
      let sent = 0;
      for (const user of users) {
        const [assignments, accessories, consumables, licenses] = await Promise.all([
          Assignment.find({ institution, ...personMatch(user), checkinDate: null }).populate('asset', 'name assetTag category').lean(),
          Accessory.find({ institution, 'checkouts.assignedTo.email': user.email }).select('name category checkouts').lean(),
          Consumable.find({ institution, 'issues.assignedTo.email': user.email }).select('name category issues').lean(),
          License.find({ institution, 'seatAssignments.assignedTo.email': user.email }).select('name category seatAssignments').lean(),
        ]);
        const rows = assignments.map((entry) => `Asset: ${entry.asset?.name || 'Asset'} (${entry.asset?.assetTag || ''})`);
        accessories.forEach((item) => item.checkouts.filter((entry) => entry.assignedTo.email === user.email && !entry.checkinDate).forEach((entry) => rows.push(`Accessory: ${item.name} × ${entry.quantity}`)));
        consumables.forEach((item) => item.issues.filter((entry) => entry.assignedTo.email === user.email).forEach((entry) => rows.push(`Consumable: ${item.name} × ${entry.quantity}`)));
        licenses.forEach((item) => item.seatAssignments.filter((entry) => entry.assignedTo.email === user.email).forEach(() => rows.push(`License: ${item.name}`)));
        if (user.email && await notifications.sendEmail({ to: user.email, subject: 'Your assigned inventory', text: `Hello ${user.name},\n\n${rows.length ? rows.join('\n') : 'No items are currently assigned to you.'}` })) sent += 1;
      }
      res.json({ updated: users.length, sent });
      return;
    } else throw new ValidationError('Unsupported bulk user action');

    await Promise.all(users.map((user) => recordAudit({ req, action: action === 'delete' ? 'delete' : 'update', entityType: 'User', entityId: user._id, entityLabel: user.email, changes: { bulkAction: action } })));
    res.json({ updated: users.length });
  } catch (error) { next(error); }
};

exports.transferInventory = async (req, res, next) => {
  try {
    const source = await managedUser(req, req.params.id);
    const target = await managedUser(req, req.body.targetUserId);
    const institution = currentInstitution(req);
    if (!belongsTo(source, institution) || !belongsTo(target, institution)) throw new ValidationError('Both users must belong to the selected institution');
    const institutionRecord = await Institution.findById(institution).select('configuration.generalSettings.requireAssetAcceptance configuration.generalSettings.assetAcceptanceTerms').lean();
    const acceptanceStatus = institutionRecord?.configuration?.generalSettings?.requireAssetAcceptance ? 'pending' : 'not_required';
    const acceptanceTerms = institutionRecord?.configuration?.generalSettings?.assetAcceptanceTerms || 'I acknowledge receipt of this asset and agree to follow the organization\'s acceptable use and care policies.';
    const match = personMatch(source);
    const activeAssignments = await Assignment.find({ institution, ...match, checkinDate: null }).select('_id');
    let transferred = 0;
    for (const assignment of activeAssignments) {
      await allocationService.transferAssignment({ assignmentId: assignment._id, institution, transferredBy: req.user._id, assignedTo: { name: target.name, email: target.email }, acceptanceStatus, acceptanceTerms });
      transferred += 1;
    }
    const accessories = await Accessory.find({ institution, 'checkouts.assignedTo.email': source.email });
    for (const item of accessories) {
      let changed = false;
      for (const checkout of item.checkouts) if (checkout.assignedTo.email === source.email && !checkout.checkinDate) {
        checkout.transferHistory.push({ from: checkout.assignedTo.toObject?.() || checkout.assignedTo, to: { name: target.name, email: target.email }, transferredBy: req.user._id });
        checkout.assignedTo = { ...(checkout.assignedTo.toObject?.() || checkout.assignedTo), name: target.name, email: target.email };
        changed = true; transferred += 1;
      }
      if (changed) await item.save();
    }
    const consumables = await Consumable.find({ institution, 'issues.assignedTo.email': source.email });
    for (const item of consumables) {
      let changed = false;
      for (const issue of item.issues) if (issue.assignedTo.email === source.email) {
        issue.transferHistory.push({ from: issue.assignedTo.toObject?.() || issue.assignedTo, to: { name: target.name, email: target.email }, transferredBy: req.user._id });
        issue.assignedTo = { ...(issue.assignedTo.toObject?.() || issue.assignedTo), name: target.name, email: target.email };
        changed = true; transferred += 1;
      }
      if (changed) await item.save();
    }
    const licenses = await License.find({ institution, 'seatAssignments.assignedTo.email': source.email });
    for (const license of licenses) {
      let changed = false;
      for (const seat of license.seatAssignments) if (seat.assignedTo.email === source.email) {
        seat.transferHistory.push({ from: seat.assignedTo.toObject?.() || seat.assignedTo, to: { name: target.name, email: target.email }, transferredBy: req.user._id });
        seat.assignedTo = { name: target.name, email: target.email };
        changed = true; transferred += 1;
      }
      if (changed) await license.save();
    }
    await recordAudit({ req, action: 'transfer', entityType: 'User', entityId: source._id, entityLabel: source.email, changes: { targetUserId: target._id, transferred } });
    res.json({ transferred, from: source.toSafeJSON(), to: target.toSafeJSON() });
  } catch (error) { next(error); }
};

exports.merge = async (req, res, next) => {
  const session = await User.startSession();
  try {
    const source = await managedUser(req, req.params.id);
    const target = await managedUser(req, req.body.targetUserId);
    if (!belongsTo(source, currentInstitution(req)) || !belongsTo(target, currentInstitution(req))) throw new ValidationError('Both users must belong to the selected institution');
    await session.withTransaction(async () => {
      const institution = currentInstitution(req);
      const assignments = await Assignment.find({ institution, ...personMatch(source) }).session(session);
      for (const item of assignments) {
        for (const key of ['assignedTo']) if (item[key]?.email === source.email) item[key] = { ...item[key].toObject(), name: target.name, email: target.email };
        for (const transfer of item.transferHistory || []) for (const key of ['from', 'to']) if (transfer[key]?.email === source.email) transfer[key] = { ...transfer[key].toObject(), name: target.name, email: target.email };
        await item.save({ session });
      }
      for (const Model of [Accessory, Consumable]) {
        const field = Model === Accessory ? 'checkouts' : 'issues';
        const records = await Model.find({ institution, [`${field}.assignedTo.email`]: source.email }).session(session);
        for (const item of records) {
          let changed = false;
          for (const entry of item[field]) if (entry.assignedTo.email === source.email) {
            entry.assignedTo = { ...(entry.assignedTo.toObject?.() || entry.assignedTo), name: target.name, email: target.email };
            for (const transfer of entry.transferHistory || []) for (const key of ['from', 'to']) if (transfer[key]?.email === source.email) transfer[key] = { ...(transfer[key].toObject?.() || transfer[key]), name: target.name, email: target.email };
            changed = true;
          }
          if (changed) await item.save({ session });
        }
      }
      const licenses = await License.find({ institution, 'seatAssignments.assignedTo.email': source.email }).session(session);
      for (const item of licenses) { for (const seat of item.seatAssignments) if (seat.assignedTo.email === source.email) seat.assignedTo = { name: target.name, email: target.email }; await item.save({ session }); }
      await AssetRequest.updateMany({ requester: source._id }, { $set: { requester: target._id } }, { session });
      await WorkflowRequest.updateMany({ requester: source._id }, { $set: { requester: target._id } }, { session });
      await ApprovalRequest.updateMany({ requestedBy: source._id }, { $set: { requestedBy: target._id } }, { session });
      await Ticket.updateMany({ requester: source._id }, { $set: { requester: target._id } }, { session });
      await PrivacyRequest.updateMany({ requester: source._id }, { $set: { requester: target._id } }, { session });
      await Notification.updateMany({ recipient: source._id }, { $set: { recipient: target._id } }, { session });
      const sourceConsent = await PrivacyConsent.findOne({ user: source._id }).session(session);
      if (sourceConsent) {
        const targetConsent = await PrivacyConsent.findOne({ user: target._id }).session(session);
        if (targetConsent) await sourceConsent.deleteOne({ session });
        else { sourceConsent.user = target._id; await sourceConsent.save({ session }); }
      }
      await User.updateOne({ _id: target._id }, { $addToSet: { institutions: { $each: source.institutions || [] }, permissionGroups: { $each: source.permissionGroups || [] } } }, { session });
      source.active = false; source.deletedAt = new Date(); source.loginEnabled = false; source.refreshTokenVersion += 1;
      await source.save({ session });
    });
    await recordAudit({ req, action: 'delete', entityType: 'User', entityId: source._id, entityLabel: source.email, changes: { mergedInto: target._id } });
    res.json({ merged: true, sourceUserId: source._id, target: target.toSafeJSON() });
  } catch (error) { next(error); }
  finally { await session.endSession(); }
};

exports.impersonate = async (req, res, next) => {
  try {
    const allowed = (process.env.ALLOW_USER_IMPERSONATION || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
    if (req.user.role !== 'superadmin' || !allowed.includes(req.user.email.toLowerCase())) throw new ForbiddenError('This superadmin is not allowlisted for impersonation');
    const reason = String(req.body.reason || '').trim();
    if (reason.length < 8 || reason.length > 500) throw new ValidationError('Provide an impersonation reason between 8 and 500 characters');
    const target = await managedUser(req, req.params.id);
    if (target.role === 'superadmin') throw new ForbiddenError('Superadmin accounts cannot be impersonated');
    if (!target.active || target.loginEnabled === false) throw new ValidationError('Only active login-enabled users can be impersonated');
    const token = signAccessToken(target, { impersonatorId: req.user._id.toString(), impersonationReason: reason }, '30m');
    await recordAudit({ req, action: 'update', entityType: 'User', entityId: target._id, entityLabel: target.email, changes: { impersonationStartedBy: req.user._id, reason } });
    res.json({ accessToken: token, user: target.toSafeJSON(), impersonation: { reason, expiresIn: '30m' } });
  } catch (error) { next(error); }
};
