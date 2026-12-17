const PermissionGroup = require('../models/PermissionGroup');
const User = require('../models/User');
const { ConflictError, ForbiddenError, NotFoundError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { scopeInstitution } = require('../utils/institutionScope');
const { recordAudit } = require('../utils/audit');

const institutionIdFor = (req) => scopeInstitution(req, {}).institution;

async function validateMembers(institution, memberIds) {
  const uniqueIds = [...new Set(memberIds.map(String))];
  if (uniqueIds.length !== memberIds.length) throw new ConflictError('Group members must be unique');
  if (!uniqueIds.length) return uniqueIds;
  const count = await User.countDocuments({ _id: { $in: uniqueIds }, institution, deletedAt: null });
  if (count !== uniqueIds.length) throw new ForbiddenError('All group members must be active users in the selected institution');
  return uniqueIds;
}

exports.list = asyncHandler(async (req, res) => {
  const institution = institutionIdFor(req);
  if (!institution) throw new ForbiddenError('Select an institution to manage permission groups');
  const groups = await PermissionGroup.find({ institution }).sort({ name: 1 }).lean();
  const members = await User.find({ institution, permissionGroups: { $in: groups.map((group) => group._id) }, deletedAt: null })
    .select('name email role permissionGroups').lean();
  res.json({
    groups: groups.map((group) => ({
      ...group,
      members: members.filter((user) => user.permissionGroups.some((id) => id.toString() === group._id.toString()))
        .map(({ _id, name, email, role }) => ({ _id, name, email, role })),
    })),
  });
});

exports.create = asyncHandler(async (req, res) => {
  const institution = institutionIdFor(req);
  if (!institution) throw new ForbiddenError('Select an institution to manage permission groups');
  const memberIds = await validateMembers(institution, req.body.memberIds || []);
  const group = await PermissionGroup.create({
    institution,
    name: req.body.name,
    description: req.body.description || '',
    modules: req.body.modules || [],
    permissions: req.body.permissions || [],
    createdBy: req.user._id,
  });
  if (memberIds.length) {
    await User.updateMany({ _id: { $in: memberIds }, institution }, { $addToSet: { permissionGroups: group._id } });
  }
  await recordAudit({ req, action: 'create', entityType: 'PermissionGroup', entityId: group._id, entityLabel: group.name });
  res.status(201).json({ group: { ...group.toObject(), members: memberIds } });
});

exports.update = asyncHandler(async (req, res) => {
  const institution = institutionIdFor(req);
  if (!institution) throw new ForbiddenError('Select an institution to manage permission groups');
  const group = await PermissionGroup.findOne({ _id: req.params.id, institution });
  if (!group) throw new NotFoundError('Permission group not found');
  let memberIds;
  if (req.body.memberIds !== undefined) memberIds = await validateMembers(institution, req.body.memberIds);
  if (req.body.name !== undefined) group.name = req.body.name;
  if (req.body.description !== undefined) group.description = req.body.description;
  if (req.body.modules !== undefined) group.modules = req.body.modules;
  if (req.body.permissions !== undefined) group.permissions = req.body.permissions;
  await group.save();
  if (memberIds) {
    await User.updateMany({ institution, permissionGroups: group._id }, { $pull: { permissionGroups: group._id } });
    if (memberIds.length) {
      await User.updateMany({ _id: { $in: memberIds }, institution }, { $addToSet: { permissionGroups: group._id } });
    }
  }
  await recordAudit({ req, action: 'update', entityType: 'PermissionGroup', entityId: group._id, entityLabel: group.name });
  const members = await User.find({ institution, permissionGroups: group._id, deletedAt: null }).select('_id name email role').lean();
  res.json({ group: { ...group.toObject(), members } });
});

exports.remove = asyncHandler(async (req, res) => {
  const institution = institutionIdFor(req);
  if (!institution) throw new ForbiddenError('Select an institution to manage permission groups');
  const group = await PermissionGroup.findOneAndDelete({ _id: req.params.id, institution });
  if (!group) throw new NotFoundError('Permission group not found');
  await User.updateMany({ institution, permissionGroups: group._id }, { $pull: { permissionGroups: group._id } });
  await recordAudit({ req, action: 'delete', entityType: 'PermissionGroup', entityId: group._id, entityLabel: group.name });
  res.status(204).send();
});
