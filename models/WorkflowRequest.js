const mongoose = require('mongoose');

const approvalTrailSchema = new mongoose.Schema({
  stage: { type: String, enum: ['L1', 'L2'], required: true },
  role: { type: String, enum: ['department_head', 'asset_manager'], required: true },
  decision: { type: String, enum: ['approved', 'rejected'], required: true },
  comments: { type: String, trim: true, default: '' },
  reviewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reviewedAt: { type: Date, default: Date.now },
}, { _id: false });

const workflowRequestSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  asset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', required: true, index: true },
  requester: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  status: {
    type: String,
    enum: ['draft', 'submitted', 'l1_approved', 'l2_approved', 'fulfilled', 'rejected'],
    default: 'draft',
    index: true,
  },
  approvalTrail: { type: [approvalTrailSchema], default: [] },
  assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', default: null },
  fulfilledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  fulfilledAt: { type: Date, default: null },
}, { timestamps: true });

workflowRequestSchema.index({ institution: 1, requester: 1, createdAt: -1 });

module.exports = mongoose.model('WorkflowRequest', workflowRequestSchema);
