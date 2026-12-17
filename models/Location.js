const mongoose = require('mongoose');

const locationSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  type: { type: String, enum: ['country', 'state', 'city', 'campus', 'building', 'floor', 'room', 'other'], default: 'other' },
  parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Location', default: null, index: true },
  country: { type: String, trim: true, maxlength: 80, default: '' },
  state: { type: String, trim: true, maxlength: 80, default: '' },
  city: { type: String, trim: true, maxlength: 80, default: '' },
  color: { type: String, match: /^#[0-9a-fA-F]{6}$/, default: '' },
  notes: { type: String, trim: true, maxlength: 1000, default: '' },
}, { timestamps: true });

locationSchema.index({ institution: 1, parent: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Location', locationSchema);
