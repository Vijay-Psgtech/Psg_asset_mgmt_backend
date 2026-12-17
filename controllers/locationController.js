const Location = require('../models/Location');
const Asset = require('../models/Asset');
const { scopeInstitution } = require('../utils/institutionScope');
const { recordAudit } = require('../utils/audit');
const { ConflictError, NotFoundError, ValidationError, ForbiddenError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');

const list = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const query = { ...scope };
  if (req.query.search) query.name = { $regex: String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  if (req.query.parent === 'root') query.parent = null;
  else if (req.query.parent) query.parent = req.query.parent;
  const locations = await Location.find(query).populate('parent', 'name type').sort({ name: 1 }).lean();
  res.json({ locations });
});

const create = asyncHandler(async (req, res) => {
  const institution = scopeInstitution(req, {}).institution || req.body.institutionId;
  if (!institution) throw new ForbiddenError('Select an institution before creating locations');
  const parentId = req.body.parent || null;
  if (parentId && !(await Location.exists({ _id: parentId, institution }))) throw new NotFoundError('Parent location not found');
  const location = await Location.create({ ...req.body, institution, parent: parentId });
  await recordAudit({ req, action: 'create', entityType: 'Location', entityId: location._id, entityLabel: location.name });
  res.status(201).json({ location });
});

const update = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const current = await Location.findOne({ _id: req.params.id, ...scope });
  if (!current) throw new NotFoundError('Location not found');
  const parent = req.body.parent === undefined ? current.parent : req.body.parent || null;
  if (parent && (parent.toString() === current._id.toString() || await Location.exists({ _id: parent, institution: current.institution }))) {
    if (parent.toString() === current._id.toString()) throw new ValidationError('A location cannot be its own parent');
    // Walk ancestors to prevent cycles.
    let ancestor = await Location.findOne({ _id: parent, institution: current.institution }).select('parent');
    if (!ancestor) throw new NotFoundError('Parent location not found');
    while (ancestor?.parent) {
      if (ancestor.parent.toString() === current._id.toString()) throw new ValidationError('Location hierarchy cannot contain a cycle');
      ancestor = await Location.findOne({ _id: ancestor.parent, institution: current.institution }).select('parent');
    }
  } else if (parent) throw new NotFoundError('Parent location not found');
  const before = current.toObject();
  for (const key of ['name', 'type', 'country', 'state', 'city', 'color', 'notes']) if (req.body[key] !== undefined) current[key] = req.body[key];
  current.parent = parent;
  await current.save();
  await recordAudit({ req, action: 'update', entityType: 'Location', entityId: current._id, entityLabel: current.name, changes: { before, after: current.toObject() } });
  res.json({ location: current });
});

const remove = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const location = await Location.findOne({ _id: req.params.id, ...scope });
  if (!location) throw new NotFoundError('Location not found');
  const hasChildren = await Location.exists({ parent: location._id, institution: location.institution });
  const hasAssets = await Asset.exists({ locationRecord: location._id, institution: location.institution });
  if (hasChildren || hasAssets) throw new ConflictError('Reassign child locations and assets before deleting this location');
  await location.deleteOne();
  await recordAudit({ req, action: 'delete', entityType: 'Location', entityId: location._id, entityLabel: location.name });
  res.status(204).send();
});

module.exports = { list, create, update, remove };
