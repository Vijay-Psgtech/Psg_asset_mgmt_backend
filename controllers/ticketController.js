const Ticket = require('../models/Ticket');
const Institution = require('../models/Institution');
const { scopeInstitution } = require('../utils/institutionScope');
const { ForbiddenError, NotFoundError, ValidationError, ConflictError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');
const { calculateSlaDeadlines } = require('../utils/ticketSla');

exports.configuration = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const institutionId = scope.institution || req.query.institutionId;
  if (!institutionId) throw new ForbiddenError('Select an institution to load ticket setup');
  const institution = await Institution.findById(institutionId)
    .select('configuration.ticketCategories configuration.supportGroups configuration.templates');
  if (!institution) throw new NotFoundError('Institution not found');
  res.json({ configuration: institution.configuration || {} });
});

exports.list = asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, {});
  if (req.user.role === 'asset_user') query.requester = req.user._id;
  for (const field of ['status', 'priority']) {
    if (req.query[field] && req.query[field] !== 'all') query[field] = req.query[field];
  }
  const data = await Ticket.find(query)
    .populate('requester', 'name email')
    .populate('assignee', 'name email')
    .sort({ createdAt: -1 })
    .limit(200);
  res.json({ data });
});

exports.create = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const institutionId = scope.institution || req.body.institutionId;
  if (!institutionId) throw new ForbiddenError('Select an institution before creating tickets');
  const institution = await Institution.findById(institutionId).select('configuration');
  if (!institution) throw new NotFoundError('Institution not found');
  const config = institution.configuration || {};
  if (config.ticketCategories?.length && !config.ticketCategories.includes(req.body.category)) {
    throw new ValidationError('Select a category configured for this institution');
  }
  if (req.body.supportGroup && config.supportGroups?.length && !config.supportGroups.includes(req.body.supportGroup)) {
    throw new ValidationError('Select a support group configured for this institution');
  }
  const priority = req.body.priority || 'normal';
  const now = new Date();
  const ticket = new Ticket({
    ...req.body,
    institution: institutionId,
    requester: req.user._id,
    priority,
    ...calculateSlaDeadlines({ priority, slaRules: config.slaRules || [], businessHours: config.businessHours, now }),
  });
  ticket.number = `TKT-${ticket._id.toString().toUpperCase()}`;
  await ticket.save();
  await recordAudit({ req, action: 'create', entityType: 'Ticket', entityId: ticket._id, entityLabel: ticket.number });
  res.status(201).json(ticket);
});

exports.update = asyncHandler(async (req, res) => {
  const ticket = await Ticket.findOne({ _id: req.params.id, ...scopeInstitution(req, {}) });
  if (!ticket) throw new NotFoundError('Ticket not found');
  const changes = {};
  for (const field of ['status', 'priority', 'supportGroup', 'assignee']) {
    if (req.body[field] !== undefined) changes[field] = req.body[field];
  }
  if (req.body.assignee) {
    const User = require('../models/User');
    const assignee = await User.findOne({
      _id: req.body.assignee,
      institution: ticket.institution,
      active: true,
      role: { $in: ['admin', 'superadmin'] },
    }).select('_id');
    if (!assignee) throw new ValidationError('Assignee must be an active administrator in this institution');
  }
  if (req.body.supportGroup) {
    const institution = await Institution.findById(ticket.institution).select('configuration.supportGroups');
    if (institution?.configuration?.supportGroups?.length && !institution.configuration.supportGroups.includes(req.body.supportGroup)) {
      throw new ValidationError('Select a support group configured for this institution');
    }
  }
  if (req.body.priority && req.body.priority !== ticket.priority) {
    const institution = await Institution.findById(ticket.institution).select('configuration.slaRules configuration.businessHours');
    Object.assign(ticket, calculateSlaDeadlines({
      priority: req.body.priority,
      slaRules: institution?.configuration?.slaRules || [],
      businessHours: institution?.configuration?.businessHours,
    }));
  }
  Object.assign(ticket, changes);
  if (req.body.comment) {
    if (ticket.comments.length >= 100) throw new ConflictError('Ticket comment limit reached; create a follow-up ticket for additional discussion');
    ticket.comments.push({ author: req.user._id, authorName: req.user.name, body: req.body.comment });
  }
  if (!ticket.firstResponseAt && (req.body.comment || req.body.status || req.body.assignee)) {
    ticket.firstResponseAt = new Date();
  }
  if (['resolved', 'closed'].includes(ticket.status) && !ticket.resolvedAt) ticket.resolvedAt = new Date();
  if (ticket.status === 'open' || ticket.status === 'in_progress' || ticket.status === 'waiting') ticket.resolvedAt = undefined;
  await ticket.save();
  await recordAudit({ req, action: 'update', entityType: 'Ticket', entityId: ticket._id, entityLabel: ticket.number, changes: req.body });
  res.json(ticket);
});
