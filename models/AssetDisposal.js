const mongoose = require('mongoose');

const assetDisposalSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  asset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', required: true, unique: true },
  disposedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  disposedAt: { type: Date, required: true },
  proceeds: { type: Number, required: true, min: 0 },
  bookValue: { type: Number, required: true, min: 0 },
  gainLoss: { type: Number, required: true },
}, { timestamps: true });

module.exports = mongoose.model('AssetDisposal', assetDisposalSchema);
