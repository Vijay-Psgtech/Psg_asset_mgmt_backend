const mongoose = require('mongoose');

const depreciationEntrySchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  asset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', required: true, index: true },
  year: { type: Number, required: true, min: 1900, max: 9999 },
  method: { type: String, enum: ['straight_line', 'declining_balance'], required: true },
  salvageValue: { type: Number, required: true, min: 0 },
  usefulLifeYears: { type: Number, min: 1 },
  rate: { type: Number, min: 0, max: 1 },
  openingBookValue: { type: Number, required: true, min: 0 },
  depreciationAmount: { type: Number, required: true, min: 0 },
  closingBookValue: { type: Number, required: true, min: 0 },
  postedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  postedAt: { type: Date, default: Date.now },
}, { timestamps: true });

depreciationEntrySchema.index({ asset: 1, year: 1 }, { unique: true });

module.exports = mongoose.model('DepreciationEntry', depreciationEntrySchema);
