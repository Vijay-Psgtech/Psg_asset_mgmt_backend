const Vendor = require('../models/Vendor');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, ConflictError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');

exports.list = asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, {});
  if (req.query.status && req.query.status !== 'all') query.status = req.query.status;
  if (req.query.search) query.name = { $regex: req.query.search, $options: 'i' };
  const vendors = await Vendor.find(query).sort({ name: 1 }).limit(200);
  res.json({ data: vendors });
});

exports.create = asyncHandler(async (req, res) => {
  const tenantScope = scopeInstitution(req, {});
  const institution = tenantScope.institution || req.body.institutionId;
  if (!institution) throw new ForbiddenError('Select an institution before creating vendors');
  let vendor;
  try {
    vendor = await Vendor.create({ ...req.body, institution, createdBy: req.user._id });
  } catch (error) {
    if (error.code === 11000) throw new ConflictError('A vendor with this name already exists in this institution');
    throw error;
  }
  await recordAudit({ req, action: 'create', entityType: 'Vendor', entityId: vendor._id, entityLabel: vendor.name });
  res.status(201).json(vendor);
});

exports.update = asyncHandler(async (req, res) => {
  let vendor;
  try {
    vendor = await Vendor.findOneAndUpdate(
      { _id: req.params.id, ...scopeInstitution(req, {}) },
      req.body,
      { returnDocument: 'after', runValidators: true },
    );
  } catch (error) {
    if (error.code === 11000) throw new ConflictError('A vendor with this name already exists in this institution');
    throw error;
  }
  if (!vendor) return res.status(404).json({ message: 'Vendor not found' });
  await recordAudit({ req, action: 'update', entityType: 'Vendor', entityId: vendor._id, entityLabel: vendor.name });
  res.json(vendor);
});

exports.remove = asyncHandler(async (req, res) => {
  const vendor = await Vendor.findOne({ _id: req.params.id, ...scopeInstitution(req, {}) });
  if (!vendor) return res.status(404).json({ message: 'Vendor not found' });
  const [assets, licenses] = await Promise.all([
    require('../models/Asset').exists({ institution: vendor.institution, vendorId: vendor._id }),
    require('../models/License').exists({ institution: vendor.institution, vendorId: vendor._id }),
  ]);
  if (assets || licenses) throw new ConflictError('Vendor is linked to assets or licenses. Mark it inactive instead.');
  await vendor.deleteOne();
  await recordAudit({ req, action: 'delete', entityType: 'Vendor', entityId: vendor._id, entityLabel: vendor.name });
  res.status(204).send();
});
