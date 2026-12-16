const mongoose = require('mongoose');

const ticketCommentSchema = new mongoose.Schema({
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorName: { type: String, required: true, trim: true },
  body: { type: String, required: true, trim: true, maxlength: 3000 },
  createdAt: { type: Date, default: Date.now },
}, { _id: true });

const ticketSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  number: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, required: true, trim: true, maxlength: 5000 },
  category: { type: String, required: true, trim: true },
  supportGroup: { type: String, trim: true },
  priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], default: 'normal', index: true },
  status: { type: String, enum: ['open', 'in_progress', 'waiting', 'resolved', 'closed'], default: 'open', index: true },
  requester: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  maintenanceRecord: { type: mongoose.Schema.Types.ObjectId, ref: 'Maintenance' },
  assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  responseDueAt: { type: Date },
  resolutionDueAt: { type: Date },
  firstResponseAt: { type: Date },
  resolvedAt: { type: Date },
  comments: { type: [ticketCommentSchema], default: [] },
}, { timestamps: true });

ticketSchema.index({ institution: 1, number: 1 }, { unique: true });
ticketSchema.index(
  { maintenanceRecord: 1 },
  { unique: true, partialFilterExpression: { maintenanceRecord: { $type: 'objectId' } } }
);
ticketSchema.index({ institution: 1, status: 1, priority: 1, createdAt: -1 });
module.exports = mongoose.model('Ticket', ticketSchema);
