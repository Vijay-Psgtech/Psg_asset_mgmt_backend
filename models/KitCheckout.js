const mongoose = require('mongoose');

const kitCheckoutSchema = new mongoose.Schema({
  institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  kit: { type: mongoose.Schema.Types.ObjectId, ref: 'Kit', required: true, index: true },
  checkedOutBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  checkedInBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  assignedTo: {
    name: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    department: { type: String, trim: true },
  },
  dueDate: { type: Date, default: null },
  checkedOutAt: { type: Date, default: Date.now },
  checkedInAt: { type: Date, default: null },
  status: { type: String, enum: ['checked_out', 'checked_in'], default: 'checked_out', index: true },
  items: [{
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    asset: { type: mongoose.Schema.Types.ObjectId, ref: 'Asset', default: null },
    component: { type: mongoose.Schema.Types.ObjectId, ref: 'Component', default: null },
    assignment: { type: mongoose.Schema.Types.ObjectId, ref: 'Assignment', default: null },
  }],
}, { timestamps: true });

kitCheckoutSchema.index({ institution: 1, status: 1, checkedOutAt: -1 });
module.exports = mongoose.model('KitCheckout', kitCheckoutSchema);
