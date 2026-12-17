const Institution = require('../models/Institution');
const { MODULES, MODULE_KEYS } = require('../utils/moduleCatalog');
const { ForbiddenError, NotFoundError, ValidationError } = require('../utils/errors');
const { scopeInstitution } = require('../utils/institutionScope');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');

const getInstitutionId = (req) => {
  const scope = scopeInstitution(req, {});
  return scope.institution || null;
};

const getInstitution = async (req, institutionId) => {
  const activeInstitution = req.user?.institution;
  const activeInstitutionId = activeInstitution?._id?.toString?.() || activeInstitution?.toString?.();
  if (activeInstitutionId === String(institutionId) && activeInstitution?.disabledModules) return activeInstitution;
  return Institution.findById(institutionId).select('disabledModules');
};

const list = asyncHandler(async (req, res) => {
  const institutionId = getInstitutionId(req);
  if (!institutionId && req.user?.role === 'superadmin') {
    return res.json({ modules: MODULES.map((module) => ({ ...module, enabled: true })) });
  }
  if (!institutionId) throw new ForbiddenError('Select an institution to manage modules');

  const institution = await getInstitution(req, institutionId);
  if (!institution) throw new NotFoundError('Institution not found');
  const disabled = new Set(institution.disabledModules || []);
  res.json({
    modules: MODULES.map((module) => ({ ...module, enabled: !disabled.has(module.key) })),
  });
});

const update = asyncHandler(async (req, res) => {
  const institutionId = getInstitutionId(req);
  if (!institutionId) throw new ForbiddenError('Select an institution to manage modules');
  const { key, enabled } = req.body;
  if (!MODULE_KEYS.has(key)) throw new NotFoundError('Module is not installed');
  if (typeof enabled !== 'boolean') throw new ValidationError('enabled must be a boolean');
  if (key === 'dashboard' && !enabled) throw new ValidationError('The dashboard is required and cannot be disabled');
  const module = MODULES.find((item) => item.key === key);
  const currentInstitution = await Institution.findById(institutionId).select('disabledModules');
  if (!currentInstitution) throw new NotFoundError('Institution not found');
  const disabled = new Set(currentInstitution.disabledModules || []);
  if (enabled) {
    const unavailableDependency = (module.requires || []).find((dependency) => disabled.has(dependency));
    if (unavailableDependency) throw new ValidationError(`${module.label} requires the ${MODULES.find((item) => item.key === unavailableDependency)?.label || unavailableDependency} module`);
  } else {
    const enabledDependent = MODULES.find((item) => item.requires?.includes(key) && !disabled.has(item.key));
    if (enabledDependent) throw new ValidationError(`Disable ${enabledDependent.label} before disabling ${module.label}`);
  }

  const updateOperation = enabled
    ? { $pull: { disabledModules: key }, $set: { modulesUpdatedBy: req.user._id } }
    : { $addToSet: { disabledModules: key }, $set: { modulesUpdatedBy: req.user._id } };
  const institution = await Institution.findByIdAndUpdate(institutionId, updateOperation, { returnDocument: 'after' })
    .select('disabledModules');
  if (!institution) throw new NotFoundError('Institution not found');

  await recordAudit({
    req,
    action: 'update',
    entityType: 'Institution',
    entityId: institution._id,
    entityLabel: key,
    changes: { module: key, enabled },
  });

  res.json({ module, enabled });
});

const requireEnabledModule = (key) => asyncHandler(async (req, res, next) => {
  if (req.apiToken && (req.method !== 'GET' || !req.apiToken.scopes.includes(`${key}:read`))) {
    throw new ForbiddenError('API token does not have read access to this module');
  }
  if (req.apiToken && key === 'assets' && ['asset_user', 'service_technician'].includes(req.user?.role)) {
    throw new ForbiddenError('This API token role cannot read the institution asset inventory');
  }
  if (req.user?.role === 'superadmin' && !req.user?.institution) return next();
  const institutionId = getInstitutionId(req);
  if (!institutionId) throw new ForbiddenError('Select an institution to access this module');
  const institution = await getInstitution(req, institutionId);
  if (!institution) throw new NotFoundError('Institution not found');
  if (institution.disabledModules?.includes(key)) throw new ForbiddenError('This module is disabled for this institution');
  next();
});

module.exports = { list, update, requireEnabledModule };
