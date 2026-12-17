const mongoose = require('mongoose');
const Kit = require('../models/Kit');
const Component = require('../models/Component');
const Asset = require('../models/Asset');
const Assignment = require('../models/Assignment');
const Institution = require('../models/Institution');
const KitCheckout = require('../models/KitCheckout');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, NotFoundError, ValidationError, ConflictError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');
const { notifySafely, sendAssignmentWebhook } = require('../utils/notifications');
const { assertAvailableStatusIsDeployable } = require('../services/assetStatusPolicy');

async function validateKitReferences(items, tenantScope) {
  for (const item of items) {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || !Number.isInteger(Number(item.quantity || 1)) || Number(item.quantity || 1) < 1) {
      throw new ValidationError('Each kit item needs a name and a positive whole-number quantity');
    }
    if (Boolean(item.asset) === Boolean(item.component)) {
      throw new ValidationError('Each kit item must reference exactly one asset or component');
    }
    if (item.asset && Number(item.quantity || 1) !== 1) {
      throw new ValidationError('Serialized assets in a kit must have quantity one');
    }
  }
  const componentIds = [...new Set(items.map((item) => item.component).filter(Boolean).map(String))];
  const assetIds = [...new Set(items.map((item) => item.asset).filter(Boolean).map(String))];
  const [components, assets] = await Promise.all([
    componentIds.length ? Component.find({ _id: { $in: componentIds }, ...tenantScope }).select('_id') : [],
    assetIds.length ? Asset.find({ _id: { $in: assetIds }, ...tenantScope }).select('_id') : [],
  ]);
  if (components.length !== componentIds.length || assets.length !== assetIds.length) {
    throw new NotFoundError('A referenced component or asset was not found');
  }
}

exports.list = async (req, res, next) => {
  try {
    const { search, active, category, page = 1, limit = 20 } = req.query;
    const query = scopeInstitution(req, {});

    if (category && category !== 'all') query.category = category;
    if (active !== undefined && active !== 'all') query.active = active === 'true';
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { category: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const [data, total] = await Promise.all([
      Kit.find(query)
        .populate('institution', 'name code')
        .populate('items.component', 'name modelNumber')
        .populate('items.asset', 'name assetTag')
        .sort({ name: 1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
      Kit.countDocuments(query),
    ]);

    res.json({ data, pagination: { total, page: pageNum, limit: limitNum, pages: Math.ceil(total / limitNum) } });
  } catch (error) { next(error); }
};

exports.create = async (req, res, next) => {
  try {
    if (req.body.active !== undefined && typeof req.body.active !== 'boolean') {
      throw new ValidationError('active must be a boolean');
    }
    const tenantScope = scopeInstitution(req, {});
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const institution = tenantScope.institution || req.body.institutionId || req.body.institution;
    if (!institution) throw new ForbiddenError('Select an institution before creating kits');
    await validateKitReferences(items, { ...tenantScope, institution });

    const payload = {
      institution,
      name: req.body.name,
      category: req.body.category || 'Other',
      description: req.body.description || '',
      active: req.body.active !== undefined ? req.body.active : true,
      items: items.map((item) => ({
        name: item.name,
        quantity: Number(item.quantity || 1),
        component: item.component || null,
        asset: item.asset || null,
      })),
      createdBy: req.user._id,
    };
    res.status(201).json(await Kit.create(payload));
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    if (req.body.active !== undefined && typeof req.body.active !== 'boolean') {
      throw new ValidationError('active must be a boolean');
    }
    const tenantScope = scopeInstitution(req, {});
    const editable = ['name', 'category', 'description', 'active', 'items'];
    const updates = Object.fromEntries(editable.filter((field) => req.body[field] !== undefined).map((field) => [field, req.body[field]]));
    if (updates.items) await validateKitReferences(updates.items, tenantScope);
    const item = await Kit.findOneAndUpdate(
      { _id: req.params.id, ...tenantScope },
      updates,
      { returnDocument: 'after', runValidators: true }
    );
    if (!item) return res.status(404).json({ message: 'Kit not found' });
    res.json(item);
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    const item = await Kit.findOneAndDelete({ _id: req.params.id, ...scopeInstitution(req, {}) });
    if (!item) return res.status(404).json({ message: 'Kit not found' });
    res.status(204).send();
  } catch (error) { next(error); }
};

exports.listCheckouts = asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, {});
  if (req.query.status && ['checked_out', 'checked_in'].includes(req.query.status)) query.status = req.query.status;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const data = await KitCheckout.find(query)
    .populate('kit', 'name category')
    .populate('items.asset', 'name assetTag status')
    .populate('items.component', 'name category quantity')
    .populate('checkedOutBy checkedInBy', 'name email')
    .sort({ checkedOutAt: -1 }).limit(limit).lean();
  res.json({ data });
});

exports.checkout = asyncHandler(async (req, res) => {
  const tenant = scopeInstitution(req, {});
  if (!tenant.institution) throw new ForbiddenError('Select an institution before checking out a kit');
  const { assignedTo, dueDate, notes = '' } = req.body;
  let created;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const kit = await Kit.findOne({ _id: req.params.id, ...tenant, active: true }).session(session);
      if (!kit) throw new NotFoundError('Active kit not found');
      if (!kit.items.length) throw new ValidationError('Add at least one item to the kit before checkout');
      const institution = await Institution.findById(tenant.institution).select('configuration.generalSettings.requireAssetAcceptance configuration.generalSettings.assetAcceptanceTerms configuration.assetStatusLabels').session(session);
      if (!institution) throw new NotFoundError('Institution not found');
      const items = [];
      const seenAssets = new Set();
      for (const kitItem of kit.items) {
        if (kitItem.asset) {
          const assetId = kitItem.asset.toString();
          if (seenAssets.has(assetId)) throw new ValidationError('A kit cannot contain the same serialized asset more than once');
          seenAssets.add(assetId);
          if (kitItem.quantity !== 1) throw new ValidationError('Serialized assets in a kit must have quantity one');
          const asset = await Asset.findOne({ _id: kitItem.asset, institution: tenant.institution }).session(session);
          if (!asset) throw new NotFoundError(`Kit asset not found: ${kitItem.name}`);
          if (asset.status !== 'available') throw new ConflictError(`${asset.name} is not available for checkout`);
          assertAvailableStatusIsDeployable(institution.configuration);
          const [assignment] = await Assignment.create([{
            institution: tenant.institution,
            asset: asset._id,
            assignedTo,
            checkedOutBy: req.user._id,
            dueDate: dueDate || undefined,
            notes,
            status: 'assigned',
            acceptanceStatus: institution.configuration?.generalSettings?.requireAssetAcceptance ? 'pending' : 'not_required',
            acceptanceTerms: institution.configuration?.generalSettings?.assetAcceptanceTerms || 'I acknowledge receipt of this asset and agree to follow the organization\'s acceptable use and care policies.',
          }], { session });
          asset.status = 'assigned';
          asset.currentAssignment = assignment._id;
          await asset.save({ session });
          items.push({ name: kitItem.name, quantity: 1, asset: asset._id, assignment: assignment._id });
        } else if (kitItem.component) {
          const component = await Component.findOne({ _id: kitItem.component, institution: tenant.institution }).session(session);
          if (!component) throw new NotFoundError(`Kit component not found: ${kitItem.name}`);
          if (component.status === 'retired' || component.status === 'in_maintenance' || component.quantity < kitItem.quantity) {
            throw new ConflictError(`Insufficient available quantity for ${component.name}`);
          }
          component.quantity -= kitItem.quantity;
          component.status = component.quantity === 0 ? 'assigned' : 'available';
          await component.save({ session });
          items.push({ name: kitItem.name, quantity: kitItem.quantity, component: component._id });
        } else {
          throw new ValidationError(`Kit item "${kitItem.name}" must reference an asset or component`);
        }
      }
      [created] = await KitCheckout.create([{
        institution: tenant.institution,
        kit: kit._id,
        checkedOutBy: req.user._id,
        assignedTo,
        dueDate: dueDate || null,
        items,
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  await recordAudit({ req, action: 'assign', entityType: 'KitCheckout', entityId: created._id, entityLabel: created._id.toString(), changes: { kit: req.params.id, assignedTo } });
  await Promise.all(created.items.filter((item) => item.asset).map(async (item) => {
    const asset = await Asset.findById(item.asset).select('assetTag').lean();
    if (asset) await recordAudit({ req, action: 'checkout', entityType: 'Asset', entityId: item.asset, entityLabel: asset.assetTag, changes: { kitCheckout: created._id, assignedTo } });
  }));
  await notifySafely(() => Promise.all(created.items.filter((item) => item.asset).map(async (item) => {
    const asset = await Asset.findById(item.asset).select('name assetTag').lean();
    return sendAssignmentWebhook({ event: 'checkout', asset, assignedTo, actor: req.user.name, dueDate });
  })));
  const result = await KitCheckout.findById(created._id)
    .populate('kit', 'name category')
    .populate('items.asset', 'name assetTag status')
    .populate('items.component', 'name category quantity')
    .lean();
  res.status(201).json({ checkout: result });
});

exports.checkin = asyncHandler(async (req, res) => {
  const tenant = scopeInstitution(req, {});
  if (!tenant.institution) throw new ForbiddenError('Select an institution before checking in a kit');
  const session = await mongoose.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const checkout = await KitCheckout.findOne({ _id: req.params.checkoutId, ...tenant }).session(session);
      if (!checkout) throw new NotFoundError('Kit checkout not found');
      if (checkout.status !== 'checked_out') throw new ConflictError('This kit has already been checked in');
      for (const item of checkout.items) {
        if (item.assignment) {
          const assignment = await Assignment.findOne({ _id: item.assignment, institution: tenant.institution }).session(session);
          if (!assignment || assignment.status === 'returned') throw new ConflictError(`Assignment for ${item.name} cannot be checked in`);
          assignment.status = 'returned';
          assignment.checkinDate = new Date();
          assignment.checkedInBy = req.user._id;
          await assignment.save({ session });
          const asset = await Asset.findOne({ _id: item.asset, institution: tenant.institution }).session(session);
          if (!asset || asset.currentAssignment?.toString() !== assignment._id.toString()) throw new ConflictError(`Asset assignment for ${item.name} no longer matches`);
          asset.status = 'available';
          asset.currentAssignment = null;
          await asset.save({ session });
        }
        if (item.component) {
          const component = await Component.findOne({ _id: item.component, institution: tenant.institution }).session(session);
          if (!component) throw new NotFoundError(`Kit component not found: ${item.name}`);
          component.quantity += item.quantity;
          if (component.status === 'assigned' && component.quantity > 0) component.status = 'available';
          await component.save({ session });
        }
      }
      checkout.status = 'checked_in';
      checkout.checkedInAt = new Date();
      checkout.checkedInBy = req.user._id;
      await checkout.save({ session });
      updated = checkout;
    });
  } finally {
    await session.endSession();
  }
  await recordAudit({ req, action: 'return', entityType: 'KitCheckout', entityId: updated._id, entityLabel: updated._id.toString() });
  await Promise.all(updated.items.filter((item) => item.asset).map(async (item) => {
    const asset = await Asset.findById(item.asset).select('assetTag').lean();
    if (asset) await recordAudit({ req, action: 'return', entityType: 'Asset', entityId: item.asset, entityLabel: asset.assetTag, changes: { kitCheckout: updated._id, assignedTo: updated.assignedTo } });
  }));
  await notifySafely(() => Promise.all(updated.items.filter((item) => item.asset).map(async (item) => {
    const asset = await Asset.findById(item.asset).select('name assetTag').lean();
    return sendAssignmentWebhook({ event: 'checkin', asset, assignedTo: updated.assignedTo, actor: req.user.name });
  })));
  res.json({ checkout: updated });
});
