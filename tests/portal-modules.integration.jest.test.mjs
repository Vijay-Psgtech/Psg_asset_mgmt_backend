import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  app,
  Asset,
  AuditLog,
  clearDatabase,
  connect,
  createTestAsset,
  createTestInstitution,
  createTestUser,
  disconnect,
  request,
  tokenFor,
  User,
} from './helpers/integrationApp.mjs';
import ApprovalRequest from '../models/ApprovalRequest.js';
import Institution from '../models/Institution.js';
import Assignment from '../models/Assignment.js';
import License from '../models/License.js';
import Maintenance from '../models/Maintenance.js';
import Ticket from '../models/Ticket.js';
import Vendor from '../models/Vendor.js';

const roles = [
  'admin',
  'superadmin',
  'asset_manager',
  'department_head',
  'employee',
  'auditor',
  'service_technician',
  'asset_user',
];

const withAuth = (method, path, user) => request(app)[method](path)
  .set('Authorization', `Bearer ${tokenFor(user)}`);

beforeAll(async () => {
  await connect();
  await Promise.all([
    Asset.init(),
    ApprovalRequest.init(),
    Assignment.init(),
    AuditLog.init(),
    License.init(),
    Maintenance.init(),
    Ticket.init(),
    User.init(),
    Vendor.init(),
  ]);
});

beforeEach(async () => {
  await clearDatabase();
});

afterEach(() => {
  jest.useRealTimers();
});

afterAll(async () => {
  await disconnect();
});

describe('portal route authorization matrix', () => {
  it('allows only the declared roles across setup and operational routes', async () => {
    const institution = await createTestInstitution();
    const users = await Promise.all(roles.map((role) => createTestUser({ institution, role })));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const routeCases = [
      { path: '/api/assets', allowed: ['admin', 'superadmin', 'asset_manager', 'auditor'] },
      { path: '/api/setup', allowed: ['admin', 'superadmin'] },
      { path: '/api/users', allowed: ['admin', 'superadmin'] },
      { path: '/api/vendors', allowed: ['admin', 'superadmin'] },
      { path: '/api/licenses', allowed: ['admin', 'superadmin'] },
      { path: '/api/accessories', allowed: ['admin', 'superadmin'] },
      { path: '/api/consumables', allowed: ['admin', 'superadmin'] },
      { path: '/api/maintenance', allowed: ['service_technician', 'admin', 'superadmin'] },
      { path: '/api/asset-audits', allowed: ['auditor', 'admin', 'superadmin'] },
      { path: '/api/requests/mine', allowed: ['employee'] },
      { path: '/api/requests', allowed: ['department_head', 'asset_manager', 'admin'] },
      { path: '/api/approvals', allowed: roles },
      { path: '/api/tickets', allowed: roles },
      { path: '/api/calendar/events', allowed: roles },
      { path: '/api/reports/overview', allowed: ['admin', 'superadmin'] },
    ];

    try {
      for (const route of routeCases) {
        const anonymous = await request(app).get(route.path);
        expect(anonymous.status).toBe(401);

        const responses = await Promise.all(users.map((user) => withAuth('get', route.path, user)));
        responses.forEach((response, index) => {
          const role = roles[index];
          expect(response.status).toBe(route.allowed.includes(role) ? 200 : 403);
        });
      }
    } finally {
      warnSpy.mockRestore();
    }
  }, 60000);
});

describe('setup, vendor, license, ticket, and calendar routes', () => {
  it('persists setup configuration and audits the update', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const configuration = {
      ticketCategories: ['Hardware', 'Access'],
      supportGroups: ['IT'],
      slaRules: [{ name: 'Urgent', priority: 'urgent', responseHours: 1, resolutionHours: 8 }],
      businessHours: {
        timezone: 'Asia/Kolkata',
        workingDays: [1, 2, 3, 4, 5],
        startTime: '09:00',
        endTime: '17:00',
        holidays: [{ date: '2035-01-26', name: 'Republic Day' }],
      },
    };

    const update = await withAuth('patch', '/api/setup', admin).send(configuration);

    expect(update.status).toBe(200);
    expect(update.body.configuration.ticketCategories).toEqual(['Hardware', 'Access']);
    expect(update.body.configuration.businessHours.timezone).toBe('Asia/Kolkata');
    expect(await AuditLog.countDocuments({ entityType: 'Institution', entityLabel: 'Setup configuration' })).toBe(1);

    const loaded = await withAuth('get', '/api/setup', admin);
    expect(loaded.status).toBe(200);
    expect(loaded.body.configuration.slaRules[0]).toMatchObject({
      name: 'Urgent',
      responseHours: 1,
      resolutionHours: 8,
    });
  });

  it('lets admins create scoped technician users but not elevated roles', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const created = await withAuth('post', '/api/users', admin).send({
      name: 'Support Technician',
      email: 'technician@example.test',
      password: 'TestPassword!234',
      role: 'service_technician',
      menuAccess: ['maintenance', 'not-a-real-menu'],
    });

    expect(created.status).toBe(201);
    expect(created.body.user).toMatchObject({
      name: 'Support Technician',
      email: 'technician@example.test',
      role: 'service_technician',
      institution: { _id: institution._id.toString() },
    });
    expect(created.body.user.menuAccess).toEqual([
      'service-dashboard',
      'maintenance',
      'tickets',
      'tasks',
      'problems',
      'changes',
      'releases',
      'knowledge-base',
      'my-profile',
    ]);

    const forbidden = await withAuth('post', '/api/users', admin).send({
      name: 'Elevated User',
      email: 'elevated@example.test',
      password: 'TestPassword!234',
      role: 'employee',
    });
    expect(forbidden.status).toBe(403);
    expect(await User.countDocuments({ institution: institution._id })).toBe(2);
  });

  it('creates, lists, and rejects duplicate institution vendors', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const payload = { name: 'Example Supplier', email: 'sales@example.test', status: 'active' };

    const created = await withAuth('post', '/api/vendors', admin).send(payload);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: payload.name, email: payload.email });

    const list = await withAuth('get', '/api/vendors', admin).query({ status: 'active' });
    expect(list.status).toBe(200);
    expect(list.body.data.map((vendor) => vendor.name)).toEqual([payload.name]);

    const duplicate = await withAuth('post', '/api/vendors', admin).send(payload);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toMatch(/already exists/i);
  });

  it('creates licenses with tenant scope and rejects invalid seats', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });

    const created = await withAuth('post', '/api/licenses', admin).send({
      name: 'Design Suite',
      seats: 5,
      vendor: 'Example Supplier',
      expirationDate: '2035-06-30',
    });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'Design Suite',
      seats: 5,
      vendor: 'Example Supplier',
      institution: institution._id.toString(),
    });

    const invalid = await withAuth('post', '/api/licenses', admin).send({
      name: 'Invalid License',
      seats: 0,
    });
    expect(invalid.status).toBe(400);
    expect(await License.countDocuments({ institution: institution._id })).toBe(1);
  });

  it('records approval stages and enforces the active approver role', async () => {
    const institution = await createTestInstitution({
      configuration: {
        approvalPolicies: [{
          requestType: 'hardware',
          approverRoles: ['admin', 'superadmin'],
        }],
      },
    });
    const employee = await createTestUser({ institution, role: 'employee' });
    const admin = await createTestUser({ institution, role: 'admin' });
    const superadmin = await createTestUser({ institution, role: 'superadmin' });

    const created = await withAuth('post', '/api/approvals', employee).send({
      requestType: 'hardware',
      title: 'Replace lab workstations',
      description: 'Replace aging equipment.',
      amount: 5000,
    });

    expect(created.status).toBe(201);
    expect(created.body.approvalStages.map((stage) => stage.role)).toEqual(['admin', 'superadmin']);

    const firstApproval = await withAuth('patch', `/api/approvals/${created.body._id}/review`, admin)
      .send({ decision: 'approved', notes: 'Budget confirmed' });
    expect(firstApproval.status).toBe(200);
    expect(firstApproval.body.status).toBe('pending');
    expect(firstApproval.body.currentStageIndex).toBe(1);

    const wrongApprover = await withAuth('patch', `/api/approvals/${created.body._id}/review`, admin)
      .send({ decision: 'approved' });
    expect(wrongApprover.status).toBe(403);

    const finalApproval = await withAuth('patch', `/api/approvals/${created.body._id}/review`, superadmin)
      .send({ decision: 'approved', notes: 'Approved' });
    expect(finalApproval.status).toBe(200);
    expect(finalApproval.body.status).toBe('approved');
    expect(finalApproval.body.reviewHistory).toHaveLength(2);
    expect(finalApproval.body.reviewHistory.map((entry) => entry.notes)).toEqual(['Budget confirmed', 'Approved']);
  });

  it('imports valid assets, adds new categories dynamically, and validates bad records before persisting any', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });

    const imported = await withAuth('post', '/api/import/assets', admin).send({
      assets: [{ name: 'Imported Laptop', category: 'Laptop', serialNumber: 'IMPORT-001' }],
    });
    expect(imported.status).toBe(201);
    expect(imported.body.imported).toBe(1);
    expect(imported.body.assets[0]).toMatchObject({
      name: 'Imported Laptop',
      category: 'Laptop',
      assetTag: 'AST-000001',
    });
    expect(imported.body.assets[0].qrCode).toMatch(/^data:image\/png;base64,/);

    const dynamic = await withAuth('post', '/api/import/assets', admin).send({
      assets: [{ name: 'Imported Appliance', category: 'Appliance' }],
    });
    expect(dynamic.status).toBe(201);
    const configured = await Institution.findById(institution._id).select('configuration.assetCategories');
    expect(configured.configuration.assetCategories).toContain('Appliance');

    const invalid = await withAuth('post', '/api/import/assets', admin).send({
      assets: [
        { name: 'Valid but not persisted', category: 'Laptop' },
        { name: '', category: 'Laptop' },
      ],
    });
    expect(invalid.status).toBe(400);
    expect(await Asset.countDocuments({ institution: institution._id })).toBe(2);
  });

  it('creates tickets using configured categories and calculates SLA deadlines', async () => {
    const institution = await createTestInstitution({
      configuration: {
        ticketCategories: ['Hardware'],
        supportGroups: ['IT'],
        slaRules: [{ name: 'Urgent', priority: 'urgent', responseHours: 1, resolutionHours: 8 }],
        businessHours: {
          timezone: 'Asia/Kolkata',
          workingDays: [1, 2, 3, 4, 5],
          startTime: '09:00',
          endTime: '17:00',
          holidays: [],
        },
      },
    });
    const employee = await createTestUser({ institution, role: 'employee' });

    const response = await withAuth('post', '/api/tickets', employee).send({
      title: 'Laptop cannot boot',
      description: 'Device fails during startup.',
      category: 'Hardware',
      supportGroup: 'IT',
      priority: 'urgent',
    });

    expect(response.status).toBe(201);
    expect(response.body.number).toMatch(/^TKT-/);
    expect(response.body.requester).toBe(employee._id.toString());
    expect(Number.isFinite(new Date(response.body.responseDueAt).getTime())).toBe(true);
    expect(Number.isFinite(new Date(response.body.resolutionDueAt).getTime())).toBe(true);
    expect(new Date(response.body.resolutionDueAt).getTime()).toBeGreaterThan(new Date(response.body.responseDueAt).getTime());
  });

  it('returns only selected calendar event types and rejects invalid ranges', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, role: 'admin' });
    const asset = await createTestAsset(institution, {
      name: 'Calendar Laptop',
      warrantyExpiry: new Date('2035-03-15T12:00:00.000Z'),
    });
    await License.create({
      institution: institution._id,
      name: 'Calendar License',
      seats: 2,
      expirationDate: new Date('2035-03-20T12:00:00.000Z'),
    });

    const events = await withAuth('get', '/api/calendar/events', admin).query({
      start: '2035-03-01T00:00:00.000Z',
      end: '2035-04-01T00:00:00.000Z',
      types: 'warranty,license',
    });

    expect(events.status).toBe(200);
    expect(events.body.events).toHaveLength(2);
    expect(events.body.events.map((event) => event.type)).toEqual(['warranty', 'license']);
    expect(events.body.events[0].asset.id).toBe(asset._id.toString());

    const invalidRange = await withAuth('get', '/api/calendar/events', admin).query({
      start: '2035-04-01T00:00:00.000Z',
      end: '2035-03-01T00:00:00.000Z',
      types: 'warranty',
    });
    expect(invalidRange.status).toBe(400);
  });
});
