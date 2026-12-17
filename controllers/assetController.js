const QRCode = require('qrcode');
const Asset = require('../models/Asset');
const Assignment = require('../models/Assignment');
const Maintenance = require('../models/Maintenance');
const AuditLog = require('../models/AuditLog');
const Institution = require('../models/Institution');
const Vendor = require('../models/Vendor');
const Location = require('../models/Location');
const { nextAssetTag } = require('../utils/assetTag');
const { recordAudit } = require('../utils/audit');
const { NotFoundError, ConflictError, ForbiddenError, ValidationError } = require('../utils/errors');
const { scopeInstitution } = require('../utils/institutionScope');
const asyncHandler = require('../utils/asyncHandler');

const normalizeSerialNumber = (value) => String(value || '').trim().toLocaleLowerCase('en-US');
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const assertUniqueSerialNumber = async ({ institution, serialNumber, assetId }) => {
  const normalized = normalizeSerialNumber(serialNumber);
  if (!normalized) return;
  const existing = await Asset.findOne({
    institution,
    ...(assetId ? { _id: { $ne: assetId } } : {}),
    $or: [
      { serialNumberNormalized: normalized },
      { serialNumber: new RegExp(`^${escapeRegex(String(serialNumber).trim())}$`, 'i') },
    ],
  }).select('_id').lean();
  if (existing) throw new ConflictError('Serial number is already in use at this institution');
};

const normalizeInstitutionId = (value) => {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    const id = value._id || value.id || value.toString();
    return id ? String(id) : null;
  }
  return String(value);
};

const getTenantFilter = (req, extraFilter = {}) => scopeInstitution(req, extraFilter);

const ensureTenantAccess = async (req, asset) => {
  if (!asset) return;
  if (req.user?.role === 'superadmin') return;

  const tenantId = normalizeInstitutionId(req.user?.institution?._id || req.user?.institution);
  const assetInstitutionId = normalizeInstitutionId(asset.institution);

  if (!tenantId || !assetInstitutionId || tenantId !== assetInstitutionId) {
    throw new ForbiddenError('This institution cannot access that asset');
  }
};

const validateAssetConfiguration = async (institutionId, values, { requireCustomFields = false } = {}) => {
  const institution = await Institution.findById(institutionId).select('configuration.assetCategories configuration.assetCustomFields');
  if (!institution) throw new NotFoundError('Institution not found');
  const config = institution.configuration || {};
  const categories = config.assetCategories?.length ? config.assetCategories : Asset.CATEGORIES;
  if (values.category !== undefined && !categories.includes(values.category)) {
    throw new ValidationError('Choose a configured asset category');
  }

  if (values.customFields === undefined && !requireCustomFields) return;
  const definitions = config.assetCustomFields || [];
  const allowed = new Map(definitions.map((field) => [field.key, field]));
  const customFields = values.customFields || {};
  for (const [key, value] of Object.entries(customFields)) {
    const field = allowed.get(key);
    if (!field) throw new ValidationError(`Unknown custom asset field: ${key}`);
    const validType = field.type === 'number' ? typeof value === 'number'
      : field.type === 'checkbox' ? typeof value === 'boolean'
        : typeof value === 'string';
    if (!validType) throw new ValidationError(`Invalid value for custom field: ${field.label}`);
    if (field.type === 'date' && value !== '') {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
      if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new ValidationError(`Enter a valid date for ${field.label}`);
      }
    }
    if (field.type === 'select' && value !== '' && !field.options.includes(value)) {
      throw new ValidationError(`Choose a configured option for ${field.label}`);
    }
  }
  for (const field of definitions) {
    if (field.required && (customFields[field.key] === undefined || customFields[field.key] === '' || customFields[field.key] === null)) {
      throw new ValidationError(`${field.label} is required`);
    }
  }
};

const getConfiguration = asyncHandler(async (req, res) => {
  const institutionId = normalizeInstitutionId(req.user?.institution);
  if (!institutionId) {
    return res.json({
      configuration: {
        assetCategories: Asset.CATEGORIES,
        assetModels: [],
        assetStatusLabels: [],
        assetCustomFields: [],
        assetTag: { prefix: 'AST-', digits: 6, nextNumber: 1 },
      },
    });
  }
  const institution = await Institution.findById(institutionId).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');
  const configuration = institution.configuration || {};
  res.json({
    configuration: {
      assetCategories: configuration.assetCategories?.length ? configuration.assetCategories : Asset.CATEGORIES,
      assetModels: configuration.assetModels || [],
      assetStatusLabels: configuration.assetStatusLabels || [],
      assetCustomFields: configuration.assetCustomFields || [],
      assetTag: configuration.assetTag || { prefix: 'AST-', digits: 6, nextNumber: 1 },
    },
  });
});

// GET /api/assets?search=&category=&status=&page=&limit=&sort=
const list = asyncHandler(async (req, res) => {
  const { search, category, status, page = 1, limit = 20, sort = '-createdAt' } = req.query;

  const filter = getTenantFilter(req);
  if (category && category !== 'all') filter.category = category;
  if (status && status !== 'all') {
    if (status === 'deleted' && !['admin', 'superadmin'].includes(req.user?.role)) {
      throw new ForbiddenError('Only administrators can view deleted assets');
    }
    filter.status = status;
  } else {
    filter.status = { $nin: ['archived', 'deleted'] };
    filter.deletedAt = null;
  }
  if (search) filter.$text = { $search: search };

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

  const [items, total] = await Promise.all([
    Asset.find(filter)
      .sort(sort)
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .populate({ path: 'institution', select: 'name code' })
      .populate({ path: 'currentAssignment', select: 'assignedTo checkoutDate dueDate status' })
      .populate({ path: 'locationRecord', select: 'name type parent' }),
    Asset.countDocuments(filter),
  ]);

  res.json({
    items,
    pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
  });
});

const warrantyReminders = asyncHandler(async (req, res) => {
  const days = Number(req.query.days || 30);
  const now = new Date();
  const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const data = await Asset.find({
    ...getTenantFilter(req),
    status: { $nin: ['archived', 'deleted'] },
    deletedAt: null,
    warrantyExpiry: { $gte: now, $lte: until },
  })
    .select('name assetTag category warrantyExpiry status vendor')
    .sort({ warrantyExpiry: 1 })
    .limit(100)
    .lean();
  res.json({ data, days });
});

const getById = asyncHandler(async (req, res) => {
  if (req.limitedAssetRead) {
    const { asset, assignment } = req.limitedAssetRead;
    const value = asset.toObject();
    const safeAsset = Object.fromEntries(['_id', 'assetTag', 'name', 'category', 'brand', 'model', 'serialNumber', 'status', 'location', 'purchaseDate', 'warrantyExpiry']
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, value[key]]));
    const assignmentValue = assignment.toObject();
    for (const field of ['checkedOutBy', 'checkedInBy', 'acceptanceSigner', 'acceptanceSignatureHash']) delete assignmentValue[field];
    return res.json({ asset: safeAsset, assignmentHistory: [assignmentValue], maintenanceHistory: [], limitedView: true });
  }
  const asset = await Asset.findById(req.params.id).populate('currentAssignment').populate('locationRecord', 'name type parent');
  if (!asset) throw new NotFoundError('Asset not found');
  await ensureTenantAccess(req, asset);
  if ((asset.deletedAt || asset.status === 'deleted') && !['admin', 'superadmin'].includes(req.user?.role)) {
    throw new NotFoundError('Asset not found');
  }

  const [assignmentHistory, maintenanceHistory, activityHistory] = await Promise.all([
    Assignment.find({ asset: asset._id, institution: asset.institution }).sort('-checkoutDate'),
    Maintenance.find({ asset: asset._id, institution: asset.institution }).sort('-createdAt'),
    AuditLog.find({ institution: asset.institution, entityType: 'Asset', entityId: asset._id }).sort('-createdAt').limit(200).lean(),
  ]);

  res.json({ asset, assignmentHistory, maintenanceHistory, activityHistory });
});

const sanitizeAssetForScan = (asset) => {
  if (!asset) return null;

  return {
    _id: asset._id,
    assetTag: asset.assetTag,
    name: asset.name,
    category: asset.category,
    status: asset.status,
    location: asset.location,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    currentAssignment: asset.currentAssignment
      ? {
          _id: asset.currentAssignment._id,
          status: asset.currentAssignment.status,
          dueDate: asset.currentAssignment.dueDate,
          checkoutDate: asset.currentAssignment.checkoutDate,
          assignedTo: asset.currentAssignment.assignedTo
            ? {
                name: asset.currentAssignment.assignedTo.name,
                department: asset.currentAssignment.assignedTo.department || null,
              }
            : null,
        }
      : null,
  };
};

// Lookup by human-readable tag - used by the QR scan flow
const getByTag = asyncHandler(async (req, res) => {
  const rawTag = String(req.params.tag || '').trim();
  const filter = getTenantFilter(req, {
    assetTag: rawTag,
    status: { $nin: ['archived', 'deleted'] },
    deletedAt: null,
  });
  const asset = await Asset.findOne(filter)
    .populate({
      path: 'currentAssignment',
      select: 'assignedTo status dueDate checkoutDate',
    });

  if (!asset) throw new NotFoundError('No asset found for that tag');

  res.json({ asset: sanitizeAssetForScan(asset) });
});

const create = asyncHandler(async (req, res) => {
  const institutionId = req.user?.role === 'superadmin'
    ? normalizeInstitutionId(req.user.institution) || req.body.institutionId || req.body.institution || req.query.institutionId
    : normalizeInstitutionId(req.user?.institution);
  if (!institutionId) {
    throw new ForbiddenError('Select an institution before creating assets');
  }
  await validateAssetConfiguration(institutionId, req.body, { requireCustomFields: true });
  await assertUniqueSerialNumber({ institution: institutionId, serialNumber: req.body.serialNumber });
  const vendor = req.body.vendorId
    ? await Vendor.findOne({ _id: req.body.vendorId, institution: institutionId }).select('name')
    : null;
  if (req.body.vendorId && !vendor) throw new NotFoundError('Vendor not found');
  if (req.body.locationRecord) {
    const location = await Location.findOne({ _id: req.body.locationRecord, institution: institutionId }).select('name');
    if (!location) throw new NotFoundError('Location not found');
    req.body.location = location.name;
  }

  const assetTag = await nextAssetTag({ institutionId });

  const asset = new Asset({
    ...req.body,
    vendor: vendor?.name || req.body.vendor,
    institution: institutionId,  
    assetTag,
    createdBy: req.user._id,
  });
  asset.qrCode = await QRCode.toDataURL(JSON.stringify({ assetTag, id: asset._id.toString() }), { margin: 1, width: 300 });

  await asset.save();
  await recordAudit({ req, action: 'create', entityType: 'Asset', entityId: asset._id, entityLabel: asset.assetTag, changes: { after: asset.toObject() } });

  res.status(201).json({ asset });
});

const update = asyncHandler(async (req, res) => {
  const asset = await Asset.findById(req.params.id);
  if (!asset) throw new NotFoundError('Asset not found');
  await ensureTenantAccess(req, asset);
  if (req.body.locationRecord) {
    const location = await Location.findOne({ _id: req.body.locationRecord, institution: asset.institution }).select('name');
    if (!location) throw new NotFoundError('Location not found');
    req.body.location = location.name;
  }
  await validateAssetConfiguration(asset.institution, req.body);
  await assertUniqueSerialNumber({
    institution: asset.institution,
    serialNumber: req.body.serialNumber === undefined ? asset.serialNumber : req.body.serialNumber,
    assetId: asset._id,
  });

  if (req.body.vendorId) {
    const vendor = await Vendor.findOne({ _id: req.body.vendorId, institution: asset.institution }).select('name');
    if (!vendor) throw new NotFoundError('Vendor not found');
    req.body.vendor = vendor.name;
  } else if (req.body.vendorId === null) {
    if (req.body.vendor === undefined) req.body.vendor = '';
  } else if (req.body.vendor !== undefined) {
    req.body.vendorId = null;
  }
  const before = asset.toObject();
  if (req.body.status === 'deleted' && asset.status !== 'deleted') {
    if (asset.status === 'assigned') throw new ConflictError('Cannot delete an assigned asset - return it first');
    asset.deletedFromStatus = asset.status;
    asset.deletedAt = new Date();
    asset.deletedBy = req.user._id;
  } else if (req.body.status && req.body.status !== 'deleted' && asset.status === 'deleted') {
    asset.deletedAt = null;
    asset.deletedBy = null;
    asset.deletedFromStatus = null;
  }
  if (req.body.status === 'archived' && asset.status !== 'archived') {
    if (asset.status === 'assigned') throw new ConflictError('Cannot archive an assigned asset - return it first');
    asset.archivedFromStatus = asset.status;
    asset.archivedAt = new Date();
  } else if (req.body.status && req.body.status !== 'archived' && asset.status === 'archived') {
    asset.archivedAt = null;
    asset.archivedFromStatus = null;
  }
  Object.assign(asset, req.body);
  if (req.user?.institution && asset.institution?.toString() !== (req.user.institution._id || req.user.institution).toString()) {
    asset.institution = req.user.institution._id || req.user.institution;
  }
  await asset.save();

  await recordAudit({
    req,
    action: 'update',
    entityType: 'Asset',
    entityId: asset._id,
    entityLabel: asset.assetTag,
    changes: { before, after: asset.toObject() },
  });

  res.json({ asset });
});

const remove = asyncHandler(async (req, res) => {
  const asset = await Asset.findById(req.params.id);
  if (!asset) throw new NotFoundError('Asset not found');
  await ensureTenantAccess(req, asset);
  if (asset.status === 'assigned') {
    throw new ConflictError('Cannot delete an asset that is currently assigned - return it first');
  }
  if (asset.status === 'deleted' || asset.deletedAt) {
    throw new ConflictError('Asset is already deleted');
  }

  const before = asset.toObject();
  asset.deletedFromStatus = asset.status;
  asset.deletedAt = new Date();
  asset.deletedBy = req.user._id;
  asset.status = 'deleted';
  await asset.save();

  await recordAudit({ req, action: 'delete', entityType: 'Asset', entityId: asset._id, entityLabel: asset.assetTag, changes: { before, after: asset.toObject() } });

  res.json({ asset });
});

const restore = asyncHandler(async (req, res) => {
  const asset = await Asset.findById(req.params.id);
  if (!asset) throw new NotFoundError('Asset not found');
  await ensureTenantAccess(req, asset);
  if (!asset.deletedAt && asset.status !== 'deleted') throw new ConflictError('Asset is not deleted');

  const before = asset.toObject();
  const restoredStatus = asset.deletedFromStatus && asset.deletedFromStatus !== 'deleted'
    ? asset.deletedFromStatus
    : 'available';
  asset.status = restoredStatus;
  asset.deletedAt = null;
  asset.deletedBy = null;
  asset.deletedFromStatus = null;
  await asset.save();
  await recordAudit({ req, action: 'restore', entityType: 'Asset', entityId: asset._id, entityLabel: asset.assetTag, changes: { before, after: asset.toObject() } });
  res.json({ asset });
});

const archive = asyncHandler(async (req, res) => {
  const asset = await Asset.findById(req.params.id);
  if (!asset) throw new NotFoundError('Asset not found');
  await ensureTenantAccess(req, asset);
  if (asset.deletedAt || asset.status === 'deleted') throw new ConflictError('Restore the asset before archiving it');
  if (asset.status === 'assigned') throw new ConflictError('Cannot archive an assigned asset - return it first');
  if (asset.status === 'archived') throw new ConflictError('Asset is already archived');

  const before = asset.toObject();
  asset.archivedFromStatus = asset.status;
  asset.archivedAt = new Date();
  asset.status = 'archived';
  await asset.save();
  await recordAudit({ req, action: 'archive', entityType: 'Asset', entityId: asset._id, entityLabel: asset.assetTag, changes: { before, after: asset.toObject() } });
  res.json({ asset });
});

const unarchive = asyncHandler(async (req, res) => {
  const asset = await Asset.findById(req.params.id);
  if (!asset) throw new NotFoundError('Asset not found');
  await ensureTenantAccess(req, asset);
  if (asset.status !== 'archived') throw new ConflictError('Asset is not archived');

  const before = asset.toObject();
  asset.status = asset.archivedFromStatus && !['archived', 'deleted'].includes(asset.archivedFromStatus)
    ? asset.archivedFromStatus
    : 'available';
  asset.archivedAt = null;
  asset.archivedFromStatus = null;
  await asset.save();
  await recordAudit({ req, action: 'unarchive', entityType: 'Asset', entityId: asset._id, entityLabel: asset.assetTag, changes: { before, after: asset.toObject() } });
  res.json({ asset });
});

const regenerateQr = asyncHandler(async (req, res) => {
  const asset = await Asset.findById(req.params.id);
  if (!asset) throw new NotFoundError('Asset not found');
  await ensureTenantAccess(req, asset);

  asset.qrCode = await QRCode.toDataURL(JSON.stringify({ assetTag: asset.assetTag, id: asset._id.toString() }), { margin: 1, width: 300 });
  await asset.save();

  res.json({ qrCode: asset.qrCode });
});

module.exports = { list, getConfiguration, warrantyReminders, getById, getByTag, create, update, remove, restore, archive, unarchive, regenerateQr };
