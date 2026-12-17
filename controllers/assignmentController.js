const Assignment = require('../models/Assignment');
const Asset = require('../models/Asset'); // ASSUMPTION: path/name of your Asset model
const License = require('../models/License');
const Accessory = require('../models/Accessory');
const Consumable = require('../models/Consumable');
const AssetRequest = require('../models/AssetRequest');
const Eula = require('../models/Eula');
const Institution = require('../models/Institution');
const { recordAudit } = require('../utils/audit');
const { ConflictError, ForbiddenError, NotFoundError, ValidationError } = require('../utils/errors');
const { findUserByPerson, notifySafely, notifyUser, sendAssignmentWebhook } = require('../utils/notifications');
const { scopeInstitution } = require('../utils/institutionScope');
const allocationService = require('../services/allocation.service');
const asyncHandler = require('../utils/asyncHandler');
const crypto = require('node:crypto');

// GET /api/assignments/my-dashboard
exports.getMyDashboard = async (req, res, next) => {
  try {
    const email = String(req.user.email || '').trim().toLowerCase();
    const personMatch = { 'assignedTo.email': email };
    const tenantScope = scopeInstitution(req, {});

    const [assignments, licenses, accessories, consumables, allRequestable, requested, eulas] = await Promise.all([
      Assignment.find({ ...tenantScope, ...personMatch }).populate('asset', 'name assetTag category brand model serialNumber status location warrantyExpiry qrCode').sort({ checkoutDate: -1 }).lean(),
      License.find({ ...tenantScope, 'seatAssignments.assignedTo': { $exists: true } }).select('name vendor category expirationDate seatAssignments').lean(),
      Accessory.find({ ...tenantScope, 'checkouts.assignedTo': { $exists: true } }).select('name category manufacturer modelNumber checkouts').lean(),
      Consumable.find({ ...tenantScope, 'issues.assignedTo': { $exists: true } }).select('name category manufacturer modelNumber issues').lean(),
      Asset.find({ ...tenantScope, status: 'available' }).select('name assetTag category brand model serialNumber location status').sort({ createdAt: -1 }).limit(50).lean(),
      AssetRequest.find({ ...tenantScope, requester: req.user._id }).populate('asset', 'name assetTag category model location status').sort({ createdAt: -1 }).lean(),
      Eula.find({ ...tenantScope, 'assignedTo.email': email }).populate('asset', 'name assetTag').populate('license', 'name vendor').sort({ createdAt: -1 }).lean(),
    ]);

    const matchesPerson = (entry) => {
      const assignedEmail = entry.assignedTo?.email;
      return Boolean(assignedEmail) && assignedEmail.trim().toLowerCase() === email;
    };
    const myLicenses = licenses.flatMap((license) => license.seatAssignments.filter(matchesPerson).map((seat) => ({ ...license, seatAssignments: undefined, assignedDate: seat.assignedDate, notes: seat.notes })));
    const myAccessories = accessories.flatMap((accessory) => accessory.checkouts.filter((checkout) => !checkout.checkinDate && matchesPerson(checkout)).map((checkout) => ({ ...accessory, checkouts: undefined, quantity: checkout.quantity, checkoutDate: checkout.checkoutDate, notes: checkout.notes })));
    const myConsumables = consumables.flatMap((consumable) => consumable.issues.filter(matchesPerson).map((issue) => ({ ...consumable, issues: undefined, quantity: issue.quantity, issuedDate: issue.issuedDate, notes: issue.notes })));

    const normalizedAssignments = assignments.map((assignment) => ({
      ...assignment,
      status: assignment.status === 'returned' ? 'returned' : (assignment.dueDate && new Date(assignment.dueDate) < new Date() ? 'overdue' : 'assigned'),
    }));

    res.json({
      user: req.user.toSafeJSON(),
      assets: normalizedAssignments,
      licenses: myLicenses,
      accessories: myAccessories,
      consumables: myConsumables,
      eulas,
      requestable: allRequestable.filter((asset) => !requested.some((request) => request.asset?._id?.toString() === asset._id.toString() && request.status === 'pending')),
      requested,
      summary: {
        assets: normalizedAssignments.filter((item) => item.status !== 'returned').length,
        licenses: myLicenses.length,
        accessories: myAccessories.reduce((total, item) => total + item.quantity, 0),
        consumables: myConsumables.reduce((total, item) => total + item.quantity, 0),
      },
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/assignments?status=assigned&search=john&page=1&limit=20
exports.getAssignments = async (req, res, next) => {
  try {
    const { status, search, page = 1, limit = 20 } = req.query;
    const query = scopeInstitution(req, {});

    if (status && status !== 'all') {
      if (status === 'overdue') {
        query.status = { $ne: 'returned' };
        query.dueDate = { $lt: new Date() };
      } else {
        query.status = status;
      }
    }

    if (search) {
      query.$or = [
        { 'assignedTo.name': { $regex: search, $options: 'i' } },
        { 'assignedTo.email': { $regex: search, $options: 'i' } },
        { 'assignedTo.department': { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [items, total] = await Promise.all([
      Assignment.find(query)
        .populate('asset', 'name assetTag category status')
        .populate('checkedOutBy', 'name')
        .populate('checkedInBy', 'name')
        .sort({ checkoutDate: -1 })
        .skip(skip)
        .limit(Number(limit)),
      Assignment.countDocuments(query),
    ]);

    // Normalize computed "overdue" status for display without mutating stale docs.
    const data = items.map((doc) => {
      const obj = doc.toObject();
      obj.status = doc.computeStatus();
      return obj;
    });

    res.json({
      data,
      pagination: { total, page: Number(page), limit: Number(limit), pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
};

exports.getUnacceptedAssignments = asyncHandler(async (req, res) => {
  const filter = { ...scopeInstitution(req, {}), acceptanceStatus: 'pending', status: { $ne: 'returned' } };
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const [data, total] = await Promise.all([
    Assignment.find(filter)
      .populate('asset', 'name assetTag category status')
      .populate('checkedOutBy', 'name email')
      .sort({ checkoutDate: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Assignment.countDocuments(filter),
  ]);
  res.json({ data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

exports.acceptAssignment = asyncHandler(async (req, res) => {
  const assignment = await Assignment.findOne({
    _id: req.params.id,
    ...scopeInstitution(req, {}),
  });
  if (!assignment) throw new NotFoundError('Assignment not found');
  if (!assignment.assignedTo.email || assignment.assignedTo.email.toLowerCase() !== req.user.email.toLowerCase()) {
    throw new ForbiddenError('Only the assigned user can accept this asset');
  }
  if (assignment.status === 'returned') throw new ConflictError('This assignment has already been checked in');
  if (assignment.acceptanceStatus !== 'pending') throw new ConflictError('This assignment is not awaiting acceptance');
  const signature = req.body?.signature;
  if (typeof signature !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(signature) || signature.length > 140000) {
    throw new ValidationError('A valid PNG signature is required');
  }
  assignment.acceptanceSignature = signature;
  assignment.acceptanceSignatureHash = crypto.createHash('sha256').update(signature).digest('hex');
  assignment.acceptanceSigner = req.user._id;
  assignment.acceptanceStatus = 'accepted';
  assignment.acceptedAt = new Date();
  await assignment.save();
  await recordAudit({
    req,
    action: 'accept',
    entityType: 'Assignment',
    entityId: assignment._id,
    entityLabel: assignment.assetTag || assignment._id.toString(),
  });
  res.json({ assignment });
});

// GET /api/assignments/:id
exports.getAssignment = async (req, res, next) => {
  try {
    const assignment = await Assignment.findOne({ _id: req.params.id, ...scopeInstitution(req, {}) })
      .populate('asset')
      .populate('checkedOutBy', 'name')
      .populate('checkedInBy', 'name');

    if (!assignment) return res.status(404).json({ message: 'Assignment not found' });
    res.json(assignment);
  } catch (err) {
    next(err);
  }
};

// POST /api/assignments/checkout
// body: { assetId, assignedTo: { name, email, department }, dueDate, conditionOut, notes }
exports.checkoutAsset = async (req, res, next) => {
  try {
    const { assetId, assignedTo, dueDate, conditionOut, notes } = req.body;

    if (!assetId || !assignedTo?.name) {
      return res.status(400).json({ message: 'assetId and assignedTo.name are required' });
    }

    const institutionId = scopeInstitution(req, {}).institution;
    const institution = institutionId ? await Institution.findById(institutionId).select('configuration.generalSettings.requireAssetAcceptance configuration.generalSettings.assetAcceptanceTerms').lean() : null;
    const assignment = await allocationService.allocateAsset({
      assetId,
      institution: institutionId,
      assignedTo,
      checkedOutBy: req.user?._id,
      dueDate,
      conditionOut,
      notes,
      acceptanceStatus: institution?.configuration?.generalSettings?.requireAssetAcceptance ? 'pending' : 'not_required',
      acceptanceTerms: institution?.configuration?.generalSettings?.assetAcceptanceTerms || 'I acknowledge receipt of this asset and agree to follow the organization\'s acceptable use and care policies.',
    });
    const populated = await assignment.populate('asset', 'name assetTag category status');
    await recordAudit({ req, action: 'checkout', entityType: 'Asset', entityId: populated.asset._id, entityLabel: populated.asset.assetTag, changes: { assignment: assignment._id, assignedTo } });
    const assignedUser = await findUserByPerson(assignedTo);
    await notifySafely(() => notifyUser({
      user: assignedUser,
      type: 'assignment',
      title: 'Asset assigned to you',
      message: `${populated.asset?.assetTag || 'An asset'} (${populated.asset?.name || 'asset'}) was assigned to you${dueDate ? ` and is due back on ${new Date(dueDate).toLocaleDateString()}.` : '.'}`,
      entityType: 'Assignment',
      entityId: assignment._id,
    }));
    await notifySafely(() => sendAssignmentWebhook({ event: 'checkout', asset: populated.asset, assignedTo, actor: req.user.name, dueDate }));
    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
};

exports.bulkCheckoutAssets = async (req, res, next) => {
  try {
    const { assetIds, assignedTo, dueDate, conditionOut, notes } = req.body;
    const institutionId = scopeInstitution(req, {}).institution;
    const institution = institutionId ? await Institution.findById(institutionId).select('configuration.generalSettings.requireAssetAcceptance configuration.generalSettings.assetAcceptanceTerms').lean() : null;
    const assignments = await allocationService.allocateAssets({
      assetIds,
      institution: institutionId,
      assignedTo,
      checkedOutBy: req.user?._id,
      dueDate,
      conditionOut,
      notes,
      acceptanceStatus: institution?.configuration?.generalSettings?.requireAssetAcceptance ? 'pending' : 'not_required',
      acceptanceTerms: institution?.configuration?.generalSettings?.assetAcceptanceTerms || 'I acknowledge receipt of this asset and agree to follow the organization\'s acceptable use and care policies.',
    });
    const populated = await Promise.all(assignments.map((assignment) => assignment.populate('asset', 'name assetTag category status')));
    await Promise.all(populated.map((item) => recordAudit({ req, action: 'checkout', entityType: 'Asset', entityId: item.asset._id, entityLabel: item.asset.assetTag, changes: { assignment: item._id, assignedTo } })));
    const assignedUser = await findUserByPerson(assignedTo);
    await notifySafely(() => Promise.all(populated.map((assignment) => notifyUser({
      user: assignedUser,
      type: 'assignment',
      title: 'Assets assigned to you',
      message: `${assignment.asset?.assetTag || 'An asset'} (${assignment.asset?.name || 'asset'}) was assigned to you${dueDate ? ` and is due back on ${new Date(dueDate).toLocaleDateString()}.` : '.'}`,
      entityType: 'Assignment',
      entityId: assignment._id,
    }))));
    await notifySafely(() => Promise.all(populated.map((assignment) => sendAssignmentWebhook({ event: 'checkout', asset: assignment.asset, assignedTo, actor: req.user.name, dueDate }))));
    res.status(201).json({ assignments: populated });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/assignments/:id/checkin
// body: { conditionIn, notes }
exports.checkinAsset = async (req, res, next) => {
  try {
    const { conditionIn, notes } = req.body;
    const assignment = await allocationService.returnAsset({
      assignmentId: req.params.id,
      institution: scopeInstitution(req, {}).institution,
      checkedInBy: req.user?._id,
      conditionIn,
      notes,
    });
    await recordAudit({ req, action: 'return', entityType: 'Asset', entityId: assignment.asset?._id || assignment.asset, entityLabel: assignment.asset?.assetTag, changes: { assignment: assignment._id, assignedTo: assignment.assignedTo, conditionIn } });

    const assignedUser = await findUserByPerson(assignment.assignedTo);
    await notifySafely(() => notifyUser({
      user: assignedUser,
      type: 'assignment',
      title: 'Asset checked in',
      message: `${assignment.asset?.assetTag || 'An assigned asset'} has been checked in by ${req.user.name}.`,
      entityType: 'Assignment',
      entityId: assignment._id,
    }));
    await notifySafely(() => sendAssignmentWebhook({ event: 'checkin', asset: assignment.asset, assignedTo: assignment.assignedTo, actor: req.user.name }));
    res.json(assignment);
  } catch (err) {
    next(err);
  }
};

exports.transferAsset = async (req, res, next) => {
  try {
    const institutionId = scopeInstitution(req, {}).institution;
    const institution = institutionId ? await Institution.findById(institutionId).select('configuration.generalSettings.requireAssetAcceptance configuration.generalSettings.assetAcceptanceTerms').lean() : null;
    const assignment = await allocationService.transferAssignment({
      assignmentId: req.params.id,
      institution: institutionId,
      transferredBy: req.user?._id,
      assignedTo: req.body.assignedTo,
      acceptanceStatus: institution?.configuration?.generalSettings?.requireAssetAcceptance ? 'pending' : 'not_required',
      acceptanceTerms: institution?.configuration?.generalSettings?.assetAcceptanceTerms || 'I acknowledge receipt of this asset and agree to follow the organization\'s acceptable use and care policies.',
    });
    const populated = await assignment.populate('asset', 'name assetTag');
    await recordAudit({ req, action: 'transfer', entityType: 'Asset', entityId: populated.asset._id, entityLabel: populated.asset.assetTag, changes: { assignment: assignment._id, assignedTo: populated.assignedTo } });
    await notifySafely(() => sendAssignmentWebhook({ event: 'transfer', asset: populated.asset, assignedTo: populated.assignedTo, actor: req.user.name }));
    res.json(populated);
  } catch (err) {
    next(err);
  }
};

// DELETE /api/assignments/:id  (correcting a mis-logged entry, not a normal check-in)
exports.deleteAssignment = async (req, res, next) => {
  try {
    const assignment = await Assignment.findOneAndDelete({ _id: req.params.id, ...scopeInstitution(req, {}) });
    if (!assignment) return res.status(404).json({ message: 'Assignment not found' });
    res.json({ message: 'Assignment deleted' });
  } catch (err) {
    next(err);
  }
};
