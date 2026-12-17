const { z } = require('zod');
const { STATUSES } = require('../models/Asset');
const { TYPES: MAINT_TYPES, STATUSES: MAINT_STATUSES } = require('../models/MaintenanceRecord');
const { MODULE_KEYS } = require('./moduleCatalog');
const { PERMISSION_KEYS } = require('./permissionCatalog');

const nullableOptionalId = z.union([
  z.string().trim().min(1),
  z.null(),
  z.literal(''),
]).optional().transform((value) => (value === '' ? null : value));

const registerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  role: z.enum(['asset_user', 'service_technician', 'employee', 'department_head', 'asset_manager', 'auditor', 'admin', 'superadmin']).optional(),
  institutionId: nullableOptionalId,
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  authSource: z.enum(['local', 'ldap']).optional().default('local'),
  institutionId: nullableOptionalId,
});

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128).optional(),
  loginEnabled: z.boolean().optional(),
  role: z.enum(['asset_user', 'service_technician', 'employee', 'department_head', 'asset_manager', 'auditor', 'admin', 'superadmin']).optional(),
  institutionId: nullableOptionalId,
}).superRefine((user, context) => {
  if (user.loginEnabled !== false && !user.password) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['password'], message: 'Password is required for login-enabled users' });
  }
});

const userBulkActionSchema = z.object({
  userIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).min(1).max(100),
  action: z.enum(['edit', 'delete', 'checkin', 'password_reset', 'email_assigned']),
  updates: z.object({
    active: z.boolean().optional(),
    location: z.string().max(120).optional(),
    department: z.string().max(120).optional(),
    manager: z.string().max(120).optional(),
    phone: z.string().max(40).optional(),
    website: z.string().max(200).optional(),
    permissionGroups: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).max(100).optional(),
    conditionIn: z.string().max(500).optional(),
  }).optional(),
});

const userTargetSchema = z.object({ targetUserId: z.string().regex(/^[a-fA-F0-9]{24}$/) });
const impersonationSchema = z.object({ reason: z.string().trim().min(8).max(500) });

const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/i),
  password: z.string().min(8).max(128),
});

const createAssetSchema = z.object({
  name: z.string().min(1).max(120),
  category: z.string().trim().min(1).max(80),
  brand: z.string().max(80).optional(),
  model: z.string().max(80).optional(),
  customFields: z.record(z.union([z.string().max(1000), z.number().finite(), z.boolean(), z.null()])).optional(),
  serialNumber: z.string().trim().max(120).optional(),
  status: z.enum(STATUSES).optional(),
  nextAuditAt: z.string().datetime().nullable().optional(),
  purchaseDate: z.string().datetime().optional().or(z.literal('')),
  purchaseCost: z.number().nonnegative().optional(),
  vendor: z.string().max(120).optional(),
  vendorId: nullableOptionalId,
  warrantyExpiry: z.string().datetime().optional().or(z.literal('')),
  location: z.string().max(120).optional(),
  locationRecord: nullableOptionalId,
  notes: z.string().max(2000).optional(),
});

const assetIdParamSchema = z.object({
  id: z.string().regex(/^[a-fA-F0-9]{24}$/),
});
const locationCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(['country', 'state', 'city', 'campus', 'building', 'floor', 'room', 'other']).optional(),
  parent: nullableOptionalId,
  country: z.string().max(80).optional(),
  state: z.string().max(80).optional(),
  city: z.string().max(80).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal('')),
  notes: z.string().max(1000).optional(),
});
const locationUpdateSchema = locationCreateSchema.partial();
const locationIdParamSchema = z.object({ id: z.string().regex(/^[a-fA-F0-9]{24}$/) });
const checkoutIdParamSchema = z.object({
  checkoutId: z.string().regex(/^[a-fA-F0-9]{24}$/),
});

const workflowRequestCreateSchema = z.object({
  assetId: z.string().regex(/^[a-fA-F0-9]{24}$/),
  note: z.string().trim().max(500).optional(),
});

const workflowRequestRejectionSchema = z.object({
  comments: z.string().trim().min(1).max(500),
});

const assetAuditCreateSchema = z.object({
  title: z.string().trim().min(1).max(120),
  assetIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).max(500).optional().superRefine((ids, context) => {
    if (ids && new Set(ids.map((id) => id.toLowerCase())).size !== ids.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Each asset can only be selected once' });
    }
  }),
});

const assetAuditScanSchema = z.object({
  assetId: z.string().regex(/^[a-fA-F0-9]{24}$/),
  result: z.enum(['found', 'missing', 'damaged']),
  comment: z.string().trim().max(500).optional(),
});

const assetDisposalSchema = z.object({
  proceeds: z.number().nonnegative(),
  disposedAt: z.string().datetime().optional(),
});

const depreciationPostSchema = z.object({
  year: z.number().int().min(1900).max(9999),
  method: z.enum(['straight_line', 'declining_balance']),
  salvageValue: z.number().nonnegative(),
  usefulLifeYears: z.number().int().min(1).optional(),
  rate: z.number().gt(0).lte(1).optional(),
}).superRefine((entry, context) => {
  if (entry.method === 'straight_line' && entry.usefulLifeYears === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['usefulLifeYears'], message: 'Required for straight-line depreciation' });
  }
  if (entry.method === 'declining_balance' && entry.rate === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['rate'], message: 'Required for declining-balance depreciation' });
  }
});

const assetTagParamSchema = z.object({
  tag: z.string().trim().min(1).max(128),
});

const assetListQuerySchema = z.object({
  search: z.string().trim().max(120).optional().or(z.literal('')),
  category: z.string().trim().max(80).optional().or(z.literal('')),
  status: z.enum(['all', ...STATUSES]).optional().or(z.literal('')),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  sort: z.string().max(80).optional(),
});

const warrantyReminderQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).optional().default(30),
});

const updateAssetSchema = createAssetSchema.partial();

const createAssignmentSchema = z.object({
  asset: z.string().min(1),
  assignedTo: z.object({
    name: z.string().min(1).max(120),
    email: z.string().email().optional().or(z.literal('')),
    department: z.string().max(120).optional(),
  }),
  conditionOnAssign: z.string().max(500).optional(),
  notes: z.string().max(1000).optional(),
});

const bulkCheckoutSchema = z.object({
  assetIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).min(1).max(100),
  assignedTo: z.object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().or(z.literal('')).optional(),
    department: z.string().trim().max(120).optional(),
  }),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  conditionOut: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
}).superRefine((entry, context) => {
  if (new Set(entry.assetIds.map((id) => id.toLowerCase())).size !== entry.assetIds.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['assetIds'], message: 'Each asset can only be selected once' });
  }
});

const kitCheckoutSchema = z.object({
  assignedTo: z.object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().or(z.literal('')).optional(),
    department: z.string().trim().max(120).optional(),
  }),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(1000).optional(),
});

const kitItemSchema = z.object({
  name: z.string().trim().min(1).max(120),
  quantity: z.coerce.number().int().min(1).max(1000).default(1),
  asset: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  component: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
}).superRefine((item, context) => {
  if (Boolean(item.asset) === Boolean(item.component)) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Each kit item must reference exactly one asset or component' });
  if (item.asset && item.quantity !== 1) context.addIssue({ code: z.ZodIssueCode.custom, path: ['quantity'], message: 'Serialized assets must have quantity one' });
});
const kitCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(100).optional(),
  description: z.string().trim().max(1000).optional(),
  active: z.boolean().optional(),
  items: z.array(kitItemSchema).max(100).optional().default([]),
});
const kitUpdateSchema = kitCreateSchema.partial();

const returnAssignmentSchema = z.object({
  conditionOnReturn: z.string().max(500).optional(),
  notes: z.string().max(1000).optional(),
});

const accessoryCheckoutSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().or(z.literal('')).optional(),
  department: z.string().trim().max(120).optional(),
  quantity: z.coerce.number().int().min(1).optional().default(1),
  notes: z.string().trim().max(1000).optional(),
});

const consumableIssueSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().or(z.literal('')).optional(),
  department: z.string().trim().max(120).optional(),
  quantity: z.coerce.number().int().min(1).optional().default(1),
  notes: z.string().trim().max(1000).optional(),
});

const createMaintenanceSchema = z.object({
  asset: z.string().min(1),
  type: z.enum(MAINT_TYPES),
  description: z.string().min(1).max(2000),
  cost: z.number().nonnegative().optional(),
  vendor: z.string().max(120).optional(),
  scheduledDate: z.string().datetime().optional().or(z.literal('')),
  completedDate: z.string().datetime().optional().or(z.literal('')),
  status: z.enum(MAINT_STATUSES).optional(),
  performedBy: z.string().max(120).optional(),
  notes: z.string().max(1000).optional(),
});          

const updateMaintenanceSchema = createMaintenanceSchema.partial().omit({ asset: true });

const licenseSchema = z.object({
  institutionId: nullableOptionalId,
  name: z.string().trim().min(1).max(160),
  licenseKey: z.string().max(500).optional(),
  vendor: z.string().max(120).optional(),
  vendorId: nullableOptionalId,
  category: z.string().max(100).optional(),
  seats: z.coerce.number().int().min(1),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$|^\d{4}-\d{2}-\d{2}T/).optional().or(z.literal('')),
  expirationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$|^\d{4}-\d{2}-\d{2}T/).optional().or(z.literal('')),
  cost: z.coerce.number().min(0).optional(),
  notes: z.string().max(3000).optional(),
  productEdition: z.string().max(160).optional(),
  licenseType: z.enum(['subscription', 'perpetual', 'volume', 'open_source', 'other']).optional(),
  purchaseOrder: z.string().max(120).optional(),
  renewalTerm: z.string().max(120).optional(),
  supportContact: z.string().max(254).optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
});

const vendorSchema = z.object({
  institutionId: nullableOptionalId,
  name: z.string().trim().min(1).max(120),
  contactName: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(254).optional().or(z.literal('')),
  phone: z.string().trim().max(40).optional(),
  website: z.string().trim().url().max(300).optional().or(z.literal('')),
  address: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(2000).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
const vendorUpdateSchema = vendorSchema.partial().omit({ institutionId: true });

const approvalRequestSchema = z.object({
  institutionId: nullableOptionalId,
  requestType: z.enum(['hardware', 'software', 'access', 'change']),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(3000).optional(),
  amount: z.coerce.number().min(0).optional(),
  category: z.string().trim().max(80).optional(),
});

const approvalReviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  notes: z.string().trim().max(1000).optional(),
});

const createTicketSchema = z.object({
  institutionId: nullableOptionalId,
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(1).max(5000),
  category: z.string().trim().min(1).max(80),
  supportGroup: z.string().trim().max(100).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
});

const updateTicketSchema = z.object({
  status: z.enum(['open', 'in_progress', 'waiting', 'resolved', 'closed']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  supportGroup: z.string().trim().max(100).optional(),
  assignee: nullableOptionalId,
  comment: z.string().trim().min(1).max(3000).optional(),
});

const endpointRecordSchema = z.object({
  hostname: z.string().trim().min(1).max(120),
  serialNumber: z.string().trim().min(1).max(120),
  manufacturer: z.string().trim().max(100).optional(),
  model: z.string().trim().max(120).optional(),
  operatingSystem: z.string().trim().max(120).optional(),
  osVersion: z.string().trim().max(120).optional(),
  lastSeenAt: z.string().datetime().optional().or(z.literal('')),
  patchLevel: z.string().trim().max(120).optional(),
  patchStatus: z.enum(['up_to_date', 'needs_patch', 'unknown']).optional(),
  software: z.array(z.object({
    name: z.string().trim().min(1).max(160),
    version: z.string().trim().max(120).optional(),
    publisher: z.string().trim().max(120).optional(),
  })).max(200).optional(),
  vulnerabilities: z.array(z.object({
    reference: z.string().trim().max(80).optional(),
    severity: z.enum(['informational', 'low', 'moderate', 'high', 'critical']),
    title: z.string().trim().min(1).max(240),
    detectedAt: z.string().datetime().optional().or(z.literal('')),
    status: z.enum(['open', 'remediated']).optional(),
  })).max(500).optional(),
});

const endpointImportSchema = z.object({
  institutionId: nullableOptionalId,
  records: z.array(endpointRecordSchema).min(1).max(500),
});

const endpointCollectorSnapshotSchema = z.object({
  hostname: z.string().trim().min(1).max(120),
  serialNumber: z.string().trim().min(1).max(120),
  manufacturer: z.string().trim().max(100).optional(),
  model: z.string().trim().max(120).optional(),
  operatingSystem: z.string().trim().max(120).optional(),
  osVersion: z.string().trim().max(120).optional(),
  patchLevel: z.string().trim().max(120).optional(),
  patchStatus: z.enum(['up_to_date', 'needs_patch', 'unknown']).optional(),
  software: z.array(z.object({
    name: z.string().trim().min(1).max(160),
    version: z.string().trim().max(120).optional(),
    publisher: z.string().trim().max(120).optional(),
  })).max(200).optional(),
}).strict();

const deploymentCallbackSchema = z.object({
  status: z.enum(['scheduled', 'completed', 'failed', 'cancelled']),
  note: z.string().trim().max(1000).optional(),
}).strict();

const slaRulesSchema = z.array(z.object({
  name: z.string().trim().min(1).max(100),
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  responseHours: z.coerce.number().min(0).max(8760),
  resolutionHours: z.coerce.number().min(0).max(8760),
})).max(100).superRefine((rules, context) => {
  const priorities = new Set();
  rules.forEach((rule, index) => {
    if (priorities.has(rule.priority)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'priority'], message: 'Each priority can have only one SLA rule' });
    }
    priorities.add(rule.priority);
  });
});

const approvalPoliciesSchema = z.array(z.object({
  requestType: z.enum(['hardware', 'software', 'access', 'change']),
  approverRole: z.enum(['admin', 'superadmin']).optional(),
  approverRoles: z.array(z.enum(['admin', 'superadmin'])).min(1).max(10).optional(),
})).max(4).superRefine((policies, context) => {
  const requestTypes = new Set();
  policies.forEach((policy, index) => {
    if (requestTypes.has(policy.requestType)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'requestType'], message: 'Each request type can have only one approval policy' });
    }
    requestTypes.add(policy.requestType);
    if (policy.approverRoles && new Set(policy.approverRoles).size !== policy.approverRoles.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'approverRoles'], message: 'Approval stages must use unique approver roles' });
    }
  });
});

const businessHoursSchema = z.object({
  timezone: z.string().trim().min(1).max(80),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  holidays: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    name: z.string().trim().max(120).optional(),
  })).max(1000),
}).superRefine((calendar, context) => {
  if (calendar.startTime >= calendar.endTime) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['endTime'], message: 'End time must be later than start time' });
  }
  if (new Set(calendar.workingDays).size !== calendar.workingDays.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['workingDays'], message: 'Working days must not contain duplicates' });
  }
  calendar.holidays.forEach(({ date }, index) => {
    const [year, month, day] = date.split('-').map(Number);
    const parsedDate = new Date(Date.UTC(year, month - 1, day));
    if (parsedDate.getUTCFullYear() !== year || parsedDate.getUTCMonth() !== month - 1 || parsedDate.getUTCDate() !== day) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['holidays', index, 'date'], message: 'Holiday must be a real calendar date' });
    }
  });
  try {
    new Intl.DateTimeFormat('en', { timeZone: calendar.timezone });
  } catch {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['timezone'], message: 'Timezone must be a valid IANA timezone' });
  }
});

const institutionConfigurationSchema = z.object({
  institutionId: nullableOptionalId,
  auditIntervalDays: z.number().int().min(1).max(3650).optional(),
  assetCategories: z.array(z.string().trim().min(1).max(80)).min(1).max(100).optional().superRefine((categories, context) => {
    if (categories && new Set(categories.map((category) => category.toLocaleLowerCase('en-US'))).size !== categories.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Inventory categories must be unique' });
    }
  }),
  assetModels: z.array(z.string().trim().min(1).max(80)).max(250).optional().superRefine((models, context) => {
    if (models && new Set(models.map((model) => model.toLocaleLowerCase('en-US'))).size !== models.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Asset models must be unique' });
    }
  }),
  maintenanceTypes: z.array(z.string().trim().min(1).max(80)).min(1).max(50).optional().superRefine((types, context) => {
    if (types && new Set(types.map((type) => type.toLocaleLowerCase('en-US'))).size !== types.length) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Maintenance types must be unique' });
  }),
  assetStatusLabels: z.array(z.object({
    status: z.enum(STATUSES),
    label: z.string().trim().min(1).max(60),
    category: z.enum(['deployable', 'undeployable', 'archived', 'pending']).optional().default('undeployable'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#64748b'),
  })).max(STATUSES.length).optional().superRefine((labels, context) => {
    if (!labels) return;
    if (new Set(labels.map(({ status }) => status)).size !== labels.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Each lifecycle status can have only one label' });
    }
  }),
  assetCustomFields: z.array(z.object({
    key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/),
    label: z.string().trim().min(1).max(80),
    type: z.enum(['text', 'number', 'date', 'select', 'checkbox']),
    required: z.boolean().optional().default(false),
    options: z.array(z.string().trim().min(1).max(80)).max(50).optional().default([]),
  }).superRefine((field, context) => {
    if (field.type === 'select' && !field.options.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Select fields need at least one option' });
    }
    if (new Set(field.options.map((option) => option.toLocaleLowerCase('en-US'))).size !== field.options.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Custom field options must be unique' });
    }
  })).max(30).optional().superRefine((fields, context) => {
    if (!fields) return;
    if (new Set(fields.map(({ key }) => key)).size !== fields.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Custom field keys must be unique' });
    }
  }),
  branding: z.object({
    organizationName: z.string().trim().max(100).optional(),
    primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    footerText: z.string().trim().max(200).optional(),
  }).optional(),
  generalSettings: z.object({
    locale: z.string().trim().min(2).max(20).optional(),
    dateFormat: z.enum(['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD']).optional(),
    weekStartsOn: z.number().int().min(0).max(6).optional(),
    defaultDashboard: z.enum(['operations', 'personal']).optional(),
    requireAssetAcceptance: z.boolean().optional(),
    assetAcceptanceTerms: z.string().trim().max(10000).optional(),
  }).optional(),
  notificationSettings: z.object({
    alertEmails: z.array(z.string().trim().email().max(254)).max(20).optional().superRefine((emails, context) => {
      if (emails && new Set(emails.map((email) => email.toLocaleLowerCase('en-US'))).size !== emails.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Alert emails must be unique' });
      }
    }),
    warrantyReminderDays: z.array(z.number().int().min(1).max(365)).max(12).optional().superRefine((days, context) => {
      if (days && new Set(days).size !== days.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Warranty reminder days must be unique' });
      }
    }),
    licenseReminderDays: z.array(z.number().int().min(1).max(365)).max(12).optional().superRefine((days, context) => {
      if (days && new Set(days).size !== days.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'License reminder days must be unique' });
      }
    }),
  }).optional(),
  assetTag: z.object({
    prefix: z.string().trim().max(20).regex(/^[A-Za-z0-9_-]*$/).optional(),
    digits: z.number().int().min(1).max(12).optional(),
    nextNumber: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  }).optional(),
  labelTemplate: z.object({
    columns: z.number().int().min(1).max(6).optional(),
    rows: z.number().int().min(1).max(12).optional(),
    widthMm: z.number().min(20).max(100).optional(),
    heightMm: z.number().min(15).max(80).optional(),
    showCategory: z.boolean().optional(),
  }).optional(),
  ticketCategories: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
  supportGroups: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  slaRules: slaRulesSchema.optional(),
  businessHours: businessHoursSchema.optional(),
  templates: z.array(z.object({
    name: z.string().trim().min(1).max(100),
    subject: z.string().trim().max(160).optional(),
    body: z.string().trim().max(5000).optional(),
  })).max(100).optional(),
  automationRules: z.array(z.object({
    name: z.string().trim().min(1).max(100),
    trigger: z.enum(['approval_created', 'approval_approved', 'approval_rejected']),
    action: z.enum(['notify_requester', 'notify_admin']),
    enabled: z.boolean().default(true),
  })).max(100).optional(),
  approvalPolicies: approvalPoliciesSchema.optional(),
});

const permissionGroupModulesSchema = z.array(z.enum([...MODULE_KEYS])).max(30).default([]).superRefine((modules, context) => {
  if (new Set(modules).size !== modules.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Permission group modules must be unique' });
  }
});

const permissionGroupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional().default(''),
  modules: permissionGroupModulesSchema,
  permissions: z.array(z.enum([...PERMISSION_KEYS])).max(PERMISSION_KEYS.length).optional().default([]),
  memberIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).max(500).optional().default([]),
});

const permissionGroupUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(500).optional(),
  modules: permissionGroupModulesSchema.optional(),
  permissions: z.array(z.enum([...PERMISSION_KEYS])).max(PERMISSION_KEYS.length).optional(),
  memberIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).max(500).optional(),
});

const serviceWorkflowFieldsSchema = z.object({
  institutionId: nullableOptionalId,
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().max(5000).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  category: z.string().trim().max(100).optional(),
  assignee: nullableOptionalId,
  dueAt: z.string().datetime().optional().or(z.literal('')),
  impact: z.string().trim().max(1000).optional(),
  risk: z.string().trim().max(1000).optional(),
  rootCause: z.string().trim().max(3000).optional(),
  resolution: z.string().trim().max(3000).optional(),
  windowStart: z.string().datetime().optional().or(z.literal('')),
  windowEnd: z.string().datetime().optional().or(z.literal('')),
  version: z.string().trim().max(120).optional(),
  environment: z.string().trim().max(120).optional(),
  body: z.string().trim().max(20000).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
});

const validateWorkflowWindow = (record, context) => {
  if (record.windowStart && record.windowEnd && new Date(record.windowEnd) <= new Date(record.windowStart)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['windowEnd'], message: 'Window end must be later than window start' });
  }
};

const serviceWorkflowCreateSchema = serviceWorkflowFieldsSchema.superRefine(validateWorkflowWindow);
const serviceWorkflowUpdateSchema = serviceWorkflowFieldsSchema.partial().omit({ institutionId: true }).extend({
  status: z.string().trim().min(1).max(40).optional(),
  note: z.string().trim().max(1000).optional(),
}).superRefine(validateWorkflowWindow);

const messagingObjectId = z.string().regex(/^[a-fA-F0-9]{24}$/);
const conversationIdParamSchema = z.object({ id: messagingObjectId });
const messageAttachmentParamsSchema = z.object({
  id: messagingObjectId,
  messageId: messagingObjectId,
  attachmentId: messagingObjectId,
});
const createSpaceSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  memberIds: z.array(messagingObjectId).max(100).optional().default([]),
});
const startDirectMessageSchema = z.object({ userId: messagingObjectId });
const createMessageSchema = z.object({
  text: z.string().trim().max(4000).optional().default(''),
  replyTo: messagingObjectId.optional(),
});
const messageListQuerySchema = z.object({
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});

module.exports = {
  registerSchema,
  loginSchema,
  createUserSchema,
    userBulkActionSchema,
    userTargetSchema,
    impersonationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  createAssetSchema,
  assetIdParamSchema,
  locationCreateSchema,
  locationUpdateSchema,
  locationIdParamSchema,
  checkoutIdParamSchema,
  workflowRequestCreateSchema,
  workflowRequestRejectionSchema,
  assetAuditCreateSchema,
  assetAuditScanSchema,
  assetDisposalSchema,
  depreciationPostSchema,
  assetTagParamSchema,
  assetListQuerySchema,
  warrantyReminderQuerySchema,
  updateAssetSchema,
  createAssignmentSchema,
  bulkCheckoutSchema,
  kitCheckoutSchema,
  kitCreateSchema,
  kitUpdateSchema,
  returnAssignmentSchema,
  accessoryCheckoutSchema,
  consumableIssueSchema,
  createMaintenanceSchema,
  updateMaintenanceSchema,
  licenseSchema,
  licenseUpdateSchema: licenseSchema.partial(),
  vendorSchema,
  vendorUpdateSchema,
  approvalRequestSchema,
  approvalReviewSchema,
  createTicketSchema,
  updateTicketSchema,
  endpointRecordSchema,
  endpointImportSchema,
  endpointCollectorSnapshotSchema,
  deploymentCallbackSchema,
  institutionConfigurationSchema,
  permissionGroupSchema,
  permissionGroupUpdateSchema,
  serviceWorkflowCreateSchema,
  serviceWorkflowUpdateSchema,
  conversationIdParamSchema,
  messageAttachmentParamsSchema,
  createSpaceSchema,
  startDirectMessageSchema,
  createMessageSchema,
  messageListQuerySchema,
};
