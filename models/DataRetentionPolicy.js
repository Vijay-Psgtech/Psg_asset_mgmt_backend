const mongoose = require('mongoose');

const dataRetentionPolicySchema = new mongoose.Schema({
  key: { type: String, enum: ['global'], default: 'global', unique: true },
  deletedAssetDays: { type: Number, min: 30, max: 3650, default: 90 },
  deletedUserDays: { type: Number, min: 30, max: 3650, default: 90 },
  auditLogDays: { type: Number, min: 90, max: 3650, default: 730 },
  privacyRequestDays: { type: Number, min: 365, max: 3650, default: 1095 },
  automaticPurgeEnabled: { type: Boolean, default: false },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

module.exports = mongoose.model('DataRetentionPolicy', dataRetentionPolicySchema);
