const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    joinedAt: { type: Date, default: Date.now },
    lastReadAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const conversationSchema = new mongoose.Schema(
  {
    institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true },
    type: { type: String, enum: ['space', 'direct'], required: true },
    name: { type: String, trim: true, maxlength: 100, default: '' },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    members: { type: [memberSchema], validate: [(members) => members.length >= 1, 'A conversation needs at least one member'] },
    directKey: { type: String, select: false },
    lastMessageAt: { type: Date, default: null },
  },
  { timestamps: true }
);

conversationSchema.pre('validate', function validateDirectMembers(next) {
  if (this.type === 'direct' && this.members.length !== 2) {
    this.invalidate('members', 'A direct conversation must have exactly two members');
  }
  next();
});

conversationSchema.index({ institution: 1, 'members.user': 1, lastMessageAt: -1 });
conversationSchema.index(
  { institution: 1, directKey: 1 },
  { unique: true, partialFilterExpression: { type: 'direct', directKey: { $type: 'string' } } }
);

module.exports = mongoose.model('Conversation', conversationSchema);
