const test = require('node:test');
const assert = require('node:assert/strict');
const {
  approvalRequestSchema,
  createTicketSchema,
  consumableIssueSchema,
  endpointImportSchema,
  institutionConfigurationSchema,
  licenseSchema,
  serviceWorkflowCreateSchema,
  serviceWorkflowUpdateSchema,
  vendorSchema,
  vendorUpdateSchema,
} = require('../utils/schemas');
const { calculateSlaDeadlines } = require('../utils/ticketSla');
const endpointController = require('../controllers/endpointController');

test('vendor and approval inputs accept valid fields and reject malformed values', () => {
  assert.equal(vendorSchema.safeParse({ name: 'Acme', email: 'not-an-email' }).success, false);
  const vendorUpdate = vendorUpdateSchema.safeParse({ name: 'Acme', institutionId: 'other-tenant' });
  assert.equal(vendorUpdate.success, true);
  assert.equal('institutionId' in vendorUpdate.data, false);
  assert.equal(approvalRequestSchema.safeParse({ requestType: 'hardware', title: 'Laptop request' }).success, true);
  assert.equal(approvalRequestSchema.safeParse({ requestType: 'shell', title: 'Invalid request' }).success, false);
});

test('endpoint import validates the batch and strips unsupported management fields', () => {
  const parsed = endpointImportSchema.safeParse({
    records: [{
      hostname: 'WS-01',
      serialNumber: 'S-01',
      patchStatus: 'unknown',
      runCommand: 'not supported',
      vulnerabilities: [{ reference: 'CVE-2026-0010', severity: 'high', title: 'Imported finding' }],
    }],
  });
  assert.equal(parsed.success, true);
  assert.equal('runCommand' in parsed.data.records[0], false);
  assert.equal(endpointImportSchema.safeParse({ records: [{ hostname: 'WS-01', serialNumber: 'S-01', patchStatus: 'deploy' }] }).success, false);
});

test('ticket, license and institution setup schemas enforce supported configuration values', () => {
  assert.equal(createTicketSchema.safeParse({ title: 'Printer issue', description: 'Details', category: 'Hardware' }).success, true);
  assert.equal(licenseSchema.safeParse({ name: 'Suite', seats: 4, licenseType: 'perpetual', currency: 'INR' }).success, true);
  assert.equal(institutionConfigurationSchema.safeParse({
    automationRules: [{ name: 'Unsupported', trigger: 'approval_created', action: 'execute_command' }],
  }).success, false);
  assert.equal(institutionConfigurationSchema.safeParse({
    slaRules: [
      { name: 'Fast', priority: 'urgent', responseHours: 1, resolutionHours: 2 },
      { name: 'Duplicate', priority: 'urgent', responseHours: 2, resolutionHours: 4 },
    ],
  }).success, false);
  assert.equal(institutionConfigurationSchema.safeParse({
    approvalPolicies: [{ requestType: 'change', approverRoles: ['admin', 'superadmin'] }],
    businessHours: {
      timezone: 'UTC',
      workingDays: [1, 2, 3, 4, 5],
      startTime: '09:00',
      endTime: '17:00',
      holidays: [{ date: '2026-02-31', name: 'Invalid' }],
    },
  }).success, false);
  assert.equal(institutionConfigurationSchema.safeParse({
    approvalPolicies: [{ requestType: 'change', approverRoles: ['admin', 'superadmin'] }],
    businessHours: { timezone: 'UTC', workingDays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '17:00', holidays: [] },
  }).success, true);
  assert.equal(institutionConfigurationSchema.safeParse({
    assetCategories: ['Laptop', 'Workstation'],
    assetModels: ['Model X'],
    assetStatusLabels: [{ status: 'available', label: 'Ready to deploy' }],
    assetCustomFields: [{ key: 'purchaseOrder', label: 'Purchase order', type: 'text', required: true }],
  }).success, true);
  assert.equal(institutionConfigurationSchema.safeParse({
    assetStatusLabels: [
      { status: 'available', label: 'Ready' },
      { status: 'available', label: 'In stock' },
    ],
  }).success, false);
  assert.equal(institutionConfigurationSchema.safeParse({
    assetCustomFields: [{ key: 'owner', label: 'Owner', type: 'select', options: [] }],
  }).success, false);
  assert.equal(institutionConfigurationSchema.safeParse({
    assetCustomFields: [
      { key: 'serial', label: 'Serial', type: 'text' },
      { key: 'serial', label: 'Secondary serial', type: 'text' },
    ],
  }).success, false);
  assert.equal(require('../utils/schemas').createAssetSchema.safeParse({ name: 'GPU', category: 'Graphics Card' }).success, true);
});

test('consumable issues require a positive integer quantity and default it to one', () => {
  assert.equal(consumableIssueSchema.safeParse({ name: 'Sam' }).data.quantity, 1);
  assert.equal(consumableIssueSchema.safeParse({ name: 'Sam', quantity: 2 }).success, true);
  assert.equal(consumableIssueSchema.safeParse({ name: 'Sam', quantity: -1 }).success, false);
  assert.equal(consumableIssueSchema.safeParse({ name: 'Sam', quantity: 1.5 }).success, false);
});

test('service workflow schemas enforce window order and partial updates', () => {
  assert.equal(serviceWorkflowCreateSchema.safeParse({
    title: 'Release window',
    windowStart: '2026-02-01T10:00:00.000Z',
    windowEnd: '2026-02-01T09:00:00.000Z',
  }).success, false);
  assert.equal(serviceWorkflowUpdateSchema.safeParse({ status: 'scheduled' }).success, true);
});

test('SLA deadlines use configured wall-clock hours and skip unconfigured priorities', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  const result = calculateSlaDeadlines({
    priority: 'high',
    now,
    slaRules: [{ priority: 'high', responseHours: 2, resolutionHours: 12 }],
  });
  assert.equal(result.responseDueAt.toISOString(), '2026-01-01T02:00:00.000Z');
  assert.equal(result.resolutionDueAt.toISOString(), '2026-01-01T12:00:00.000Z');
  assert.deepEqual(calculateSlaDeadlines({ priority: 'low', slaRules: [], now }), {
    responseDueAt: undefined,
    resolutionDueAt: undefined,
  });
});

test('endpoint import rejects case-insensitive duplicate serials before persistence', async () => {
  let forwardedError;
  await endpointController.import(
    {
      user: { _id: 'admin-1', role: 'admin', institution: { _id: 'institution-1' } },
      body: { records: [
        { hostname: 'WS-1', serialNumber: 'serial-1' },
        { hostname: 'WS-2', serialNumber: 'SERIAL-1' },
      ] },
    },
    {},
    (error) => { forwardedError = error; },
  );
  assert.equal(forwardedError?.status, 409);
});
