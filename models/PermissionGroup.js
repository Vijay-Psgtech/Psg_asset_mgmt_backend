const mongoose = require('mongoose');
const { MODULE_KEYS } = require('../utils/moduleCatalog');
const { PERMISSION_KEYS } = require('../utils/permissionCatalog');

const permissionGroupSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  modules: {
    type: [{ type: String, enum: [...MODULE_KEYS] }],
    default: [],
  },
  permissions: { type: [{ type: String, enum: [...PERMISSION_KEYS] }], default: [] },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

permissionGroupSchema.index({ institution: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('PermissionGroup', permissionGroupSchema);
