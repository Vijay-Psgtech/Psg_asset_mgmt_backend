const mongoose = require('mongoose');

const emailOutboxSchema = new mongoose.Schema(
  {
    to: { type: String, required: true, trim: true, lowercase: true },
    subject: { type: String, required: true, trim: true },
    text: { type: String, required: true },
    status: { type: String, enum: ['queued', 'processing', 'sent', 'failed'], default: 'queued', index: true },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: null },
    queuedAt: { type: Date, default: Date.now, index: true },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

emailOutboxSchema.index({ status: 1, queuedAt: 1 });

module.exports = mongoose.model('EmailOutbox', emailOutboxSchema);
