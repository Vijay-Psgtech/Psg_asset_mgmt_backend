const mongoose = require('mongoose');

const scanSchema = new mongoose.Schema({
  asset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', required: true },
  result: { type: String, enum: ['found', 'missing', 'damaged'], required: true },
  duplicate: { type: Boolean, default: false },
  comment: { type: String, trim: true, maxlength: 500, default: '' },
  scannedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  scannedAt: { type: Date, default: Date.now },
});

const assetAuditSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  assets: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Asset' }],
  status: { type: String, enum: ['open', 'completed'], default: 'open', index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  scans: { type: [scanSchema], default: [] },
  completedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('AssetAudit', assetAuditSchema);
