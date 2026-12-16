const mongoose = require('mongoose');

const approvalStageSchema = new mongoose.Schema({
  role: { type: String, enum: ['admin', 'superadmin'], required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: { type: Date },
  notes: { type: String, trim: true },
}, { _id: false });

const reviewHistorySchema = new mongoose.Schema({
  stage: { type: Number, required: true },
  role: { type: String, enum: ['admin', 'superadmin'], required: true },
  decision: { type: String, enum: ['approved', 'rejected'], required: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reviewedAt: { type: Date, required: true },
  notes: { type: String, trim: true },
}, { _id: false });

const approvalRequestSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  requestType: { type: String, enum: ['hardware', 'software', 'access', 'change'], required: true, index: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  category: { type: String, trim: true },
  amount: { type: Number, min: 0 },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
  requiredRole: { type: String, enum: ['admin', 'superadmin'], default: 'admin' },
  approvalStages: { type: [approvalStageSchema], default: [] },
  currentStageIndex: { type: Number, min: 0, default: 0 },
  reviewHistory: { type: [reviewHistorySchema], default: [] },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: { type: Date },
  reviewNotes: { type: String, trim: true },
  relatedRecord: { type: mongoose.Schema.Types.ObjectId, ref: 'ServiceWorkflowRecord' },
}, { timestamps: true });

approvalRequestSchema.index({ institution: 1, status: 1, createdAt: -1 });
module.exports = mongoose.model('ApprovalRequest', approvalRequestSchema);
