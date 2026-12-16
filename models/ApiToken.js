const mongoose = require('mongoose');

const API_TOKEN_SCOPES = ['assets:read', 'assignments:read'];

const apiTokenSchema = new mongoose.Schema({
  tokenId: { type: String, required: true, unique: true, index: true },
  tokenHash: { type: String, required: true, select: false },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  scopes: { type: [{ type: String, enum: API_TOKEN_SCOPES }], required: true },
  expiresAt: { type: Date, required: true, index: true },
  lastUsedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null, index: true },
}, { timestamps: true });

module.exports = mongoose.model('ApiToken', apiTokenSchema);
module.exports.API_TOKEN_SCOPES = API_TOKEN_SCOPES;
