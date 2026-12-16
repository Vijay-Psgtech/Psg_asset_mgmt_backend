const mongoose = require('mongoose');

const WORKFLOW_TYPES = ['tasks', 'problems', 'changes', 'releases', 'knowledge-base', 'deployment-tracking'];
const WORKFLOW_STATUSES = [
  'open', 'in_progress', 'blocked', 'completed', 'cancelled',
  'investigating', 'known_error', 'resolved', 'closed',
  'draft', 'pending_approval', 'approved', 'rejected', 'scheduled', 'implementing',
  'testing', 'ready', 'deployed', 'rolled_back', 'published', 'archived', 'planned', 'failed',
];

const historySchema = new mongoose.Schema({
  status: { type: String, enum: WORKFLOW_STATUSES, required: true },
  note: { type: String, trim: true, maxlength: 1000 },
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  source: { type: String, enum: ['user', 'integration'], default: 'user' },
  changedAt: { type: Date, default: Date.now },
}, { _id: false });

const serviceWorkflowRecordSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  workflowType: { type: String, enum: WORKFLOW_TYPES, required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 180 },
  description: { type: String, trim: true, maxlength: 5000, default: '' },
  status: { type: String, enum: WORKFLOW_STATUSES, required: true, index: true },
  priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], default: 'normal' },
  category: { type: String, trim: true, maxlength: 100 },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  dueAt: { type: Date },
  impact: { type: String, trim: true, maxlength: 1000 },
  risk: { type: String, trim: true, maxlength: 1000 },
  rootCause: { type: String, trim: true, maxlength: 3000 },
  resolution: { type: String, trim: true, maxlength: 3000 },
  windowStart: { type: Date },
  windowEnd: { type: Date },
  version: { type: String, trim: true, maxlength: 120 },
  environment: { type: String, trim: true, maxlength: 120 },
  body: { type: String, trim: true, maxlength: 20000 },
  tags: { type: [String], default: [] },
  approvalRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'ApprovalRequest' },
  history: { type: [historySchema], default: [] },
  callbackCredentialHash: { type: String, select: false, default: null },
  callbackLastRequestAt: { type: Date, select: false, default: null },
}, { timestamps: true });

serviceWorkflowRecordSchema.index({ institution: 1, workflowType: 1, status: 1, createdAt: -1 });
serviceWorkflowRecordSchema.index({ institution: 1, assignee: 1, status: 1 });

module.exports = mongoose.model('ServiceWorkflowRecord', serviceWorkflowRecordSchema);
module.exports.WORKFLOW_TYPES = WORKFLOW_TYPES;
module.exports.WORKFLOW_STATUSES = WORKFLOW_STATUSES;
