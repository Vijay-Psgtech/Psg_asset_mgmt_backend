const mongoose = require('mongoose');

const CATEGORIES = ['Laptop', 'Desktop', 'Monitor', 'Phone', 'Tablet', 'Server', 'Networking', 'Peripheral', 'Software License', 'Other'];
const STATUSES = ['pending_deployment', 'available', 'assigned', 'in_maintenance', 'retired', 'lost', 'byod', 'archived', 'deleted', 'disposed'];
const DOCUMENT_CATEGORIES = ['invoice', 'warranty', 'manual', 'insurance', 'other'];

const documentSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    category: { type: String, enum: DOCUMENT_CATEGORIES, default: 'other' },
    originalName: { type: String, required: true },
    fileName: { type: String, required: true }, // name on disk
    filePath: { type: String, required: true, select: false }, // absolute path, internal use only
    mimeType: { type: String, required: true },
    size: { type: Number, required: true }, // bytes
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);    

const assetSchema = new mongoose.Schema(
  {
    institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
    assetTag: { type: String, required: true, index: true }, // e.g. AST-000123
    name: { type: String, required: true, trim: true },
    category: { type: String, trim: true, maxlength: 80, required: true },
    brand: { type: String, trim: true },
    model: { type: String, trim: true },
    customFields: { type: Map, of: mongoose.Schema.Types.Mixed, default: {} },
    serialNumber: { type: String, trim: true, index: true },
    serialNumberNormalized: { type: String, select: false },
    status: { type: String, enum: STATUSES, default: 'available', index: true },
    maintenancePreviousStatus: { type: String, enum: STATUSES, default: null },
    disposedAt: { type: Date, default: null },
    nextAuditAt: { type: Date, default: null },
    lastAuditedAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null },
    archivedFromStatus: { type: String, enum: STATUSES, default: null },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    deletedFromStatus: { type: String, enum: STATUSES, default: null },

    purchaseDate: { type: Date },
    purchaseCost: { type: Number, min: 0 },
    vendor: { type: String, trim: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', default: null },
    warrantyExpiry: { type: Date },

    location: { type: String, trim: true },
    locationRecord: { type: mongoose.Schema.Types.ObjectId, ref: 'Location', default: null, index: true },
    notes: { type: String, trim: true },

    currentAssignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', default: null },

    qrCode: { type: String }, // data URL (base64 PNG) generated on creation
    documents: { type: [documentSchema], default: [] },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

assetSchema.index({ institution: 1, assetTag: 1 }, { unique: true });
assetSchema.index(
  { institution: 1, serialNumberNormalized: 1 },
  {
    name: 'institution_serialNumberNormalized_unique',
    unique: true,
    partialFilterExpression: { serialNumberNormalized: { $type: 'string' } },
  },
);
assetSchema.index({ name: 'text', brand: 'text', model: 'text', serialNumber: 'text', assetTag: 'text' });

assetSchema.pre('validate', function normalizeSerialNumber() {
  const serialNumber = String(this.serialNumber || '').trim();
  this.serialNumber = serialNumber || undefined;
  this.serialNumberNormalized = serialNumber ? serialNumber.toLocaleLowerCase('en-US') : undefined;
});

assetSchema.virtual('isUnderWarranty').get(function isUnderWarranty() {
  return this.warrantyExpiry ? this.warrantyExpiry.getTime() > Date.now() : false;
});

assetSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    if (doc.institution) {
      const institutionId = doc.institution._id ? doc.institution._id.toString() : doc.institution.toString();
      ret.institution = {
        _id: institutionId,
        id: institutionId,
        ...(doc.institution.name ? { name: doc.institution.name } : {}),
        ...(doc.institution.code ? { code: doc.institution.code } : {}),
      };
    }
    return ret;
  },
});

module.exports = mongoose.model('Asset', assetSchema);
module.exports.CATEGORIES = CATEGORIES;
module.exports.STATUSES = STATUSES;
module.exports.DOCUMENT_CATEGORIES = DOCUMENT_CATEGORIES;
