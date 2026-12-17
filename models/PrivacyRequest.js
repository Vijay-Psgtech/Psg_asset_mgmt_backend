const mongoose = require('mongoose');

const privacyRequestSchema = new mongoose.Schema({
  requester: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', default: null, index: true },
  type: { type: String, enum: ['access', 'correction', 'deletion', 'restriction'], required: true, index: true },
  details: { type: String, trim: true, maxlength: 2000, default: '' },
  status: { type: String, enum: ['pending', 'in_review', 'awaiting_identity', 'completed', 'rejected'], default: 'pending', index: true },
  response: { type: String, trim: true, maxlength: 2000, default: '' },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
}, { timestamps: true });

privacyRequestSchema.index({ createdAt: 1, status: 1 });
module.exports = mongoose.model('PrivacyRequest', privacyRequestSchema);
