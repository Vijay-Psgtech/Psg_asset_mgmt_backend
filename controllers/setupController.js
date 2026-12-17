const Institution = require('../models/Institution');
const Asset = require('../models/Asset');
const Accessory = require('../models/Accessory');
const Maintenance = require('../models/Maintenance');
const { scopeInstitution } = require('../utils/institutionScope');
const { ConflictError, ForbiddenError, NotFoundError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');

const getInstitutionId = (req) => {
  const scope = scopeInstitution(req, {});
  return scope.institution || null;
};

exports.get = asyncHandler(async (req, res) => {
  const institutionId = getInstitutionId(req);
  if (!institutionId) throw new ForbiddenError('Select an institution to view setup configuration');
  const institution = await Institution.findById(institutionId).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');
  res.json({ configuration: institution.configuration || {} });
});

exports.update = asyncHandler(async (req, res) => {
  const institutionId = getInstitutionId(req) || req.body.institutionId;
  if (!institutionId) throw new ForbiddenError('Select an institution to update setup configuration');
  if (Array.isArray(req.body.assetCategories)) {
    const institution = await Institution.findById(institutionId).select('configuration.assetCategories');
    const removed = (institution?.configuration?.assetCategories || []).filter((category) => !req.body.assetCategories.includes(category));
    if (removed.length && (await Asset.exists({ institution: institutionId, category: { $in: removed } })
      || await Accessory.exists({ institution: institutionId, category: { $in: removed } }))) {
      throw new ConflictError('Categories assigned to inventory items cannot be removed');
    }
  }
  if (Array.isArray(req.body.assetModels)) {
    const institution = await Institution.findById(institutionId).select('configuration.assetModels');
    const removed = (institution?.configuration?.assetModels || []).filter((model) => !req.body.assetModels.includes(model));
    if (removed.length && await Asset.exists({ institution: institutionId, model: { $in: removed } })) {
      throw new ConflictError('Models assigned to assets cannot be removed');
    }
  }
  if (Array.isArray(req.body.assetCustomFields)) {
    const institution = await Institution.findById(institutionId).select('configuration.assetCustomFields');
    const nextKeys = new Set(req.body.assetCustomFields.map((field) => field.key));
    const removedFields = (institution?.configuration?.assetCustomFields || []).filter((field) => !nextKeys.has(field.key));
    for (const field of removedFields) {
      if (await Asset.exists({ institution: institutionId, [`customFields.${field.key}`]: { $exists: true } })) {
        throw new ConflictError(`Custom field "${field.label}" has saved asset values and cannot be removed`);
      }
    }
  }
  if (Array.isArray(req.body.maintenanceTypes)) {
    const institution = await Institution.findById(institutionId).select('configuration.maintenanceTypes');
    const removed = (institution?.configuration?.maintenanceTypes || ['Repair', 'Scheduled Service', 'Inspection', 'Upgrade', 'Other']).filter((type) => !req.body.maintenanceTypes.includes(type));
    if (removed.length && await Maintenance.exists({ institution: institutionId, type: { $in: removed } })) {
      throw new ConflictError('Maintenance types used by existing records cannot be removed');
    }
  }
  const updates = {};
  Object.entries(req.body).forEach(([key, value]) => {
    if (key !== 'institutionId') updates[`configuration.${key}`] = value;
  });
  const institution = await Institution.findByIdAndUpdate(
    institutionId,
    { $set: updates },
    { returnDocument: 'after', runValidators: true },
  ).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');
  await recordAudit({
    req,
    action: 'update',
    entityType: 'Institution',
    entityId: institution._id,
    entityLabel: 'Setup configuration',
    changes: Object.keys(req.body).filter((key) => key !== 'institutionId'),
  });
  res.json({ configuration: institution.configuration });
});
