const mongoose = require('mongoose');

const privacyConsentSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
  noticeVersion: { type: String, required: true },
  acknowledgedAt: { type: Date, required: true },
  productUpdates: { type: Boolean, default: false },
  productUpdatesChangedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('PrivacyConsent', privacyConsentSchema);
