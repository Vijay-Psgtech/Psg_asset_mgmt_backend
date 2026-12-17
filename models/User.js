const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const normalizeInstitutionRef = (institution) => {
  if (!institution) return null;
  if (typeof institution === 'string') return { id: institution, _id: institution };
  if (institution && typeof institution === 'object') {
    const id = institution._id || institution.id || institution.toString?.();
    if (!id) return null;
    return {
      id: id.toString(),
      _id: id.toString(),
      name: institution.name || null,
      code: institution.code || null,
      branding: institution.configuration?.branding ? {
        organizationName: institution.configuration.branding.organizationName || '',
        primaryColor: institution.configuration.branding.primaryColor || '#0f5bb8',
      } : undefined,
      generalSettings: institution.configuration?.generalSettings ? {
        defaultDashboard: institution.configuration.generalSettings.defaultDashboard || 'operations',
      } : undefined,
    };
  }
  return null;
};

const normalizeInstitutionList = (institutions) => {
  if (!Array.isArray(institutions)) return [];
  return institutions.map((institution) => normalizeInstitutionRef(institution)).filter(Boolean);
};

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, minlength: 8, select: false },
    loginEnabled: { type: Boolean, default: true, index: true },
    provisioningSource: { type: String, enum: ['local', 'ldap', 'scim'], default: 'local', index: true },
    passwordResetTokenHash: { type: String, select: false, default: null },
    passwordResetExpires: { type: Date, select: false, default: null },
    role: {
      type: String,
      enum: ['asset_user', 'service_technician', 'employee', 'department_head', 'asset_manager', 'auditor', 'admin', 'superadmin'],
      default: 'admin',
    },
    institution: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', default: null },
    institutions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Institution' }],
    menuAccess: { type: [String], default: [] },
    permissionGroups: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PermissionGroup' }], default: [] },
    location: { type: String, trim: true },
    department: { type: String, trim: true, maxlength: 120 },
    manager: { type: String, trim: true, maxlength: 120 },
    phone: { type: String, trim: true },
    website: { type: String, trim: true },
    avatar: { type: String },
    preferences: {
      theme: { type: String, enum: ['royal', 'midnight'], default: 'royal' },
      locale: { type: String, enum: ['en', 'hi', 'ta'], default: 'en' },
      soundEffects: { type: Boolean, default: true },
      confetti: { type: Boolean, default: true },
    },
    active: { type: Boolean, default: true },
    deletedAt: { type: Date, default: null },
    scheduledPurgeAt: { type: Date, default: null, select: false },
    refreshTokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true }
);

userSchema.pre('save', async function hashPassword() {
  if ((this.isNew || this.isModified('loginEnabled')) && this.loginEnabled && !this.password) throw new Error('Login-enabled users require a password');
  if (!this.password) return;
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.toSafeJSON = function toSafeJSON() {
  const institution = normalizeInstitutionRef(this.institution);
  const institutions = normalizeInstitutionList(this.institutions || []);
  const activeInstitutionId = institution?._id?.toString?.() || institution?.id?.toString?.() || null;
  const groupModules = Array.isArray(this.permissionGroups)
    ? this.permissionGroups.flatMap((group) => {
      const groupInstitutionId = group?.institution?._id?.toString?.() || group?.institution?.toString?.();
      if (!activeInstitutionId || !groupInstitutionId || groupInstitutionId !== activeInstitutionId) return [];
      return group?.modules || [];
    })
    : [];
  const groupPermissions = Array.isArray(this.permissionGroups)
    ? this.permissionGroups.flatMap((group) => {
      const groupInstitutionId = group?.institution?._id?.toString?.() || group?.institution?.toString?.();
      if (!activeInstitutionId || !groupInstitutionId || groupInstitutionId !== activeInstitutionId) return [];
      return group?.permissions || [];
    })
    : [];

  return {
    id: this._id,
    name: this.name,
    email: this.email,
    role: this.role,
    institution,
    institutions,
    menuAccess: this.menuAccess || [],
    groupModules: [...new Set(groupModules)],
    groupPermissions: [...new Set(groupPermissions)],
    active: this.active,
    loginEnabled: this.loginEnabled !== false,
    deletedAt: this.deletedAt,
    location: this.location,
    department: this.department,
    manager: this.manager,
    phone: this.phone,
    website: this.website,
    avatar: this.avatar,
    preferences: this.preferences,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
