const mongoose = require('mongoose');

/**
 * ASSUMPTIONS — adjust to match your real schema:
 * - You have an Asset model at '../models/Asset' with at least: name, assetTag, status, assignedTo
 * - Auth middleware attaches req.user with at least { _id, name }
 * - "Assigned To" is a person who may or may not be a system user (e.g. staff/employee),
 *   so it's stored as an embedded snapshot rather than a hard ref. If you already have an
 *   Employee/User collection you want to ref instead, swap `assignedTo` for a ref + populate.
 */

const personSnapshotSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, trim: true, lowercase: true },
  department: { type: String, trim: true },
}, { _id: false });

const transferSchema = new mongoose.Schema({
  from: { type: personSnapshotSchema, required: true },
  to: { type: personSnapshotSchema, required: true },
  transferredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  transferredAt: { type: Date, default: Date.now },
}, { _id: false });

const assignmentSchema = new mongoose.Schema(
  {
    institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    asset: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Asset',
      required: true,
      index: true,
    },
    assignedTo: {
      name: { type: String, required: true, trim: true },
      email: { type: String, trim: true, lowercase: true },
      department: { type: String, trim: true },
    },
    transferHistory: { type: [transferSchema], default: [] },
    checkedOutBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    checkedInBy: {
      type: mongoose.Schema.Types.ObjectId,    
      ref: 'User',
    },
    checkoutDate: { type: Date, default: Date.now, required: true },
    dueDate: { type: Date },
    checkinDate: { type: Date },
    conditionOut: { type: String, trim: true }, // e.g. "Good", "Minor scratches"
    conditionIn: { type: String, trim: true },
    notes: { type: String, trim: true },
    status: {
      type: String,
      enum: ['assigned', 'returned', 'overdue'],
      default: 'assigned',
      index: true,
    },
    acceptanceStatus: {
      type: String,
      enum: ['not_required', 'pending', 'accepted'],
      default: 'not_required',
      index: true,
    },
    acceptanceTerms: { type: String, trim: true, maxlength: 10000, default: '' },
    acceptedAt: { type: Date, default: null },
    acceptanceSignature: { type: String, default: null, select: false, maxlength: 140000 },
    acceptanceSignatureHash: { type: String, default: null, select: true },
    acceptanceSigner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    toJSON: { transform: (doc, value) => { delete value.acceptanceSignature; return value; } },
    toObject: { transform: (doc, value) => { delete value.acceptanceSignature; return value; } },
  }
);

// Keep status honest: flip to overdue automatically when read past dueDate.
assignmentSchema.methods.computeStatus = function () {
  if (this.status === 'returned') return 'returned';
  if (this.dueDate && !this.checkinDate && new Date() > this.dueDate) return 'overdue';
  return 'assigned';
};

assignmentSchema.index({ 'assignedTo.name': 'text', 'assignedTo.email': 'text' });

module.exports = mongoose.model('Assignment', assignmentSchema);
