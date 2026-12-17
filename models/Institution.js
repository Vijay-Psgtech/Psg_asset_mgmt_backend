const mongoose = require('mongoose');
const { CATEGORIES, STATUSES } = require('./Asset');

const institutionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true,
      index: true,
      minlength: 2,
      maxlength: 20,
    },
    status: { type: String, enum: ['active', 'inactive', 'archived'], default: 'active' },
    logo: { type: String, default: '' },
    contactEmail: { type: String, trim: true, default: '' },
    contactPhone: { type: String, trim: true, default: '' },
    address: { type: String, trim: true, default: '' },
    settings: {
      currency: { type: String, default: 'INR' },
      timezone: { type: String, default: 'Asia/Kolkata' },
    },
    configuration: {
      auditIntervalDays: { type: Number, min: 1, max: 3650, default: 90 },
      assetCategories: { type: [String], default: () => CATEGORIES },
      assetModels: { type: [String], default: [] },
      maintenanceTypes: { type: [String], default: () => ['Repair', 'Scheduled Service', 'Inspection', 'Upgrade', 'Other'] },
      assetStatusLabels: {
        type: [{
          status: { type: String, enum: STATUSES, required: true },
          label: { type: String, required: true, trim: true, maxlength: 60 },
          category: { type: String, enum: ['deployable', 'undeployable', 'archived', 'pending'], default: 'undeployable' },
          color: { type: String, match: /^#[0-9a-fA-F]{6}$/, default: '#64748b' },
        }],
        default: [],
      },
      assetCustomFields: {
        type: [{
          key: { type: String, required: true, trim: true, maxlength: 40 },
          label: { type: String, required: true, trim: true, maxlength: 80 },
          type: { type: String, enum: ['text', 'number', 'date', 'select', 'checkbox'], required: true },
          required: { type: Boolean, default: false },
          options: { type: [String], default: [] },
        }],
        default: [],
      },
      branding: {
        organizationName: { type: String, trim: true, maxlength: 100, default: '' },
        primaryColor: { type: String, match: /^#[0-9a-fA-F]{6}$/, default: '#0f5bb8' },
        footerText: { type: String, trim: true, maxlength: 200, default: '' },
      },
      generalSettings: {
        locale: { type: String, trim: true, maxlength: 20, default: 'en-US' },
        dateFormat: { type: String, enum: ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'], default: 'YYYY-MM-DD' },
        weekStartsOn: { type: Number, min: 0, max: 6, default: 1 },
        defaultDashboard: { type: String, enum: ['operations', 'personal'], default: 'operations' },
        requireAssetAcceptance: { type: Boolean, default: false },
        assetAcceptanceTerms: { type: String, trim: true, maxlength: 10000, default: '' },
      },
      notificationSettings: {
        alertEmails: { type: [String], default: [] },
        warrantyReminderDays: { type: [Number], default: [90, 60, 30, 7] },
        licenseReminderDays: { type: [Number], default: [90, 60, 30, 7] },
      },
      assetTag: {
        prefix: { type: String, trim: true, maxlength: 20, default: 'AST-' },
        digits: { type: Number, min: 1, max: 12, default: 6 },
        nextNumber: { type: Number, min: 1, default: 1 },
      },
      labelTemplate: {
        columns: { type: Number, min: 1, max: 6, default: 2 },
        rows: { type: Number, min: 1, max: 12, default: 5 },
        widthMm: { type: Number, min: 20, max: 100, default: 95 },
        heightMm: { type: Number, min: 15, max: 80, default: 42 },
        showCategory: { type: Boolean, default: true },
      },
      ticketCategories: { type: [String], default: [] },
      supportGroups: { type: [String], default: [] },
      slaRules: {
        type: [{
          name: { type: String, required: true, trim: true },
          priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], required: true },
          responseHours: { type: Number, min: 0, required: true },
          resolutionHours: { type: Number, min: 0, required: true },
        }],
        default: [],
      },
      businessHours: {
        timezone: { type: String, trim: true, default: 'Asia/Kolkata' },
        workingDays: { type: [Number], default: [1, 2, 3, 4, 5] },
        startTime: { type: String, default: '09:00' },
        endTime: { type: String, default: '17:00' },
        holidays: {
          type: [{
            date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
            name: { type: String, trim: true, maxlength: 120 },
          }],
          default: [],
        },
      },
      templates: {
        type: [{
          name: { type: String, required: true, trim: true },
          subject: { type: String, trim: true, default: '' },
          body: { type: String, trim: true, default: '' },
        }],
        default: [],
      },
      automationRules: {
        type: [{
          name: { type: String, required: true, trim: true },
          trigger: { type: String, enum: ['approval_created', 'approval_approved', 'approval_rejected'], required: true },
          action: { type: String, enum: ['notify_requester', 'notify_admin'], required: true },
          enabled: { type: Boolean, default: true },
        }],
        default: [],
      },
      approvalPolicies: {
        type: [{
          requestType: { type: String, enum: ['hardware', 'software', 'access', 'change'], required: true },
          approverRole: { type: String, enum: ['admin', 'superadmin'], default: 'admin' },
          approverRoles: [{ type: String, enum: ['admin', 'superadmin'] }],
        }],
        default: [],
      },
    },
    disabledModules: { type: [String], default: [] },
    modulesUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

institutionSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    _id: this._id,
    name: this.name,
    code: this.code,
    status: this.status,
    logo: this.logo,
    contactEmail: this.contactEmail,
    contactPhone: this.contactPhone,
    address: this.address,
    settings: this.settings,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('Institution', institutionSchema);
