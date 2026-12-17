const Asset = require('../models/Asset');
const Assignment = require('../models/Assignment');
const { ForbiddenError, NotFoundError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');

const INVENTORY_READ_ROLES = ['admin', 'asset_manager', 'auditor'];

function hasInventoryReadPermission(req) {
  if (req.apiToken) {
    return req.apiToken.scopes.includes('assets:read')
      && !['asset_user', 'service_technician'].includes(req.user?.role);
  }
  if (req.user?.role === 'superadmin' || INVENTORY_READ_ROLES.includes(req.user?.role)) return true;
  const institutionId = req.user?.institution?._id?.toString?.() || req.user?.institution?.toString?.();
  return (req.user?.permissionGroups || []).some((group) => {
    const groupInstitution = group?.institution?._id?.toString?.() || group?.institution?.toString?.();
    return groupInstitution === institutionId && group.permissions?.includes('assets.read');
  });
}

function requireAssetInventoryRead({ allowAssignedAsset = false } = {}) {
  return asyncHandler(async (req, _res, next) => {
    if (hasInventoryReadPermission(req)) return next();
    if (allowAssignedAsset && !req.apiToken && req.user?.email) {
      const institution = req.user.institution?._id || req.user.institution;
      const asset = await Asset.findOne({
        _id: req.params.id,
        institution,
        status: { $nin: ['deleted', 'archived'] },
        deletedAt: null,
      });
      const assignment = asset && await Assignment.findOne({
        asset: asset._id,
        institution,
        'assignedTo.email': req.user.email.toLowerCase(),
        status: { $in: ['assigned', 'overdue'] },
        checkinDate: null,
      }).sort({ checkoutDate: -1 });
      if (asset && assignment) {
        req.limitedAssetRead = { asset, assignment };
        return next();
      }
      throw new NotFoundError('Asset not found');
    }
    throw new ForbiddenError('Missing required permission: assets.read');
  });
}

module.exports = { hasInventoryReadPermission, requireAssetInventoryRead };
