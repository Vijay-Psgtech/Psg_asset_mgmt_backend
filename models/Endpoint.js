const mongoose = require('mongoose');

const installedSoftwareSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  version: { type: String, trim: true },
  publisher: { type: String, trim: true },
}, { _id: false });

const vulnerabilitySnapshotSchema = new mongoose.Schema({
  reference: { type: String, trim: true },
  severity: { type: String, enum: ['informational', 'low', 'moderate', 'high', 'critical'], required: true },
  title: { type: String, required: true, trim: true },
  detectedAt: { type: Date },
  status: { type: String, enum: ['open', 'remediated'], default: 'open' },
}, { _id: false });

const endpointSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  hostname: { type: String, required: true, trim: true },
  serialNumber: { type: String, required: true, trim: true },
  manufacturer: { type: String, trim: true },
  model: { type: String, trim: true },
  operatingSystem: { type: String, trim: true },
  osVersion: { type: String, trim: true },
  lastSeenAt: { type: Date },
  patchLevel: { type: String, trim: true },
  patchStatus: { type: String, enum: ['up_to_date', 'needs_patch', 'unknown'], default: 'unknown', index: true },
  software: { type: [installedSoftwareSchema], default: [] },
  vulnerabilities: { type: [vulnerabilitySnapshotSchema], default: [] },
  source: { type: String, enum: ['manual_import', 'collector'], default: 'manual_import' },
  importedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  collectorCredentialHash: { type: String, select: false, default: null },
  lastCollectorRequestAt: { type: Date, default: null, select: false },
}, { timestamps: true });

endpointSchema.index({ institution: 1, serialNumber: 1 }, { unique: true });
endpointSchema.index({ institution: 1, hostname: 1 });
endpointSchema.index({ collectorCredentialHash: 1 }, { sparse: true });
module.exports = mongoose.model('Endpoint', endpointSchema);
