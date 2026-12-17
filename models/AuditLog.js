const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', index: true },
    action: {
      type: String,
      required: true,
      enum: [
        'create',
        'update',
        'delete',
        'assign',
        'checkout',
        'transfer',
        'return',
        'maintenance_add',
        'maintenance_update',
        'login',
        'login_failed',
        'logout',
        'document_upload',
        'document_delete',
        'audit_scan',
        'accept',
        'backup_create',
        'backup_verify',
        'depreciation_post',
        'dispose',
        'privacy_consent',
        'privacy_request',
        'privacy_request_review',
        'data_retention_update',
        'data_purge',
      ],
      index: true,
    },
    entityType: { type: String, required: true, index: true }, // 'Asset' | 'Assignment' | 'MaintenanceRecord' | 'Auth'
    entityId: { type: mongoose.Schema.Types.ObjectId, index: true },
    entityLabel: { type: String }, // human readable, e.g. asset tag
    performedBy: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      name: { type: String },
      email: { type: String },
    },
    impersonation: {
      actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      actorEmail: { type: String },
      reason: { type: String, maxlength: 500 },
    },
    changes: { type: mongoose.Schema.Types.Mixed }, // { before, after } snapshot or diff
    ipAddress: { type: String },
    userAgent: { type: String },
  },
  { timestamps: true }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ institution: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
