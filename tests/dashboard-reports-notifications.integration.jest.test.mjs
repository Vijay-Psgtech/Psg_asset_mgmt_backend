import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import ExcelJS from 'exceljs';
import {
  Accessory,
  app,
  Asset,
  Assignment,
  AuditLog,
  clearDatabase,
  connect,
  createTestAsset,
  createTestInstitution,
  createTestUser,
  Consumable,
  Component,
  disconnect,
  EmailOutbox,
  License,
  Maintenance,
  Notification,
  request,
  tokenFor,
  User,
} from './helpers/integrationApp.mjs';
import { recordAudit } from '../utils/audit.js';
import notifications from '../utils/notifications.js';
import dashboardController from '../controllers/dashboardController.js';

const records = [
  User,
  Asset,
  Assignment,
  Accessory,
  Consumable,
  Component,
  License,
  Maintenance,
  Notification,
  EmailOutbox,
  AuditLog,
];

beforeAll(async () => {
  await connect();
  await Promise.all(records.map((model) => model.init()));
});

beforeEach(async () => {
  await clearDatabase();
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await disconnect();
});

async function createRoleUser(role, institution, extra = {}) {
  return createTestUser({
    institution,
    role,
    email: `${role}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`,
    ...extra,
  });
}

function withAuth(method, path, user) {
  return request(app)[method.toLowerCase()](path)
    .set('Authorization', `Bearer ${tokenFor(user)}`);
}

describe('dashboard summary aggregations', () => {
  it('returns an all-zero summary when every data source is empty', async () => {
    jest.spyOn(Asset, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(Asset, 'aggregate').mockResolvedValue([]);
    jest.spyOn(Assignment, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(License, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(Accessory, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(Consumable, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(Component, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(User, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(Maintenance, 'countDocuments').mockResolvedValue(0);
    const res = { json: jest.fn() };
    const next = jest.fn();

    await dashboardController.getSummary({
      user: { role: 'admin', institution: '64f8ff7f2e7f6d0012345678' },
    }, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      totalAssets: 0,
      byStatus: {},
      activeAssignments: 0,
      overdueAssignments: 0,
      maintenanceDue: 0,
      ticketDashboardEnabled: true,
      openTickets: 0,
      ticketsByStatus: {
        open: 0,
        in_progress: 0,
        waiting: 0,
        resolved: 0,
        closed: 0,
      },
      totals: { licenses: 0, accessories: 0, consumables: 0, components: 0, people: 0 },
      byCategory: {},
    });
  });

  it('returns exact institution totals while excluding soft-deleted inventory and users', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    await createRoleUser('asset_manager', institution);
    await createRoleUser('employee', institution, { active: false });
    await createRoleUser('employee', institution, { active: true, deletedAt: new Date() });

    await createTestAsset(institution, { name: 'Laptop one', category: 'Laptop', status: 'available' });
    await createTestAsset(institution, { name: 'Laptop two', category: 'Laptop', status: 'available' });
    const assigned = await createTestAsset(institution, { category: 'Monitor', status: 'assigned' });
    await createTestAsset(institution, { category: 'Tablet', status: 'deleted' });
    await Assignment.create({
      institution: institution._id,
      asset: assigned._id,
      assignedTo: { name: 'Assigned employee', email: 'assigned@example.test' },
      status: 'assigned',
      dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    await Assignment.create({
      institution: institution._id,
      asset: assigned._id,
      assignedTo: { name: 'Returned employee', email: 'returned@example.test' },
      status: 'returned',
      dueDate: new Date(Date.now() - 48 * 60 * 60 * 1000),
    });
    await License.create({ institution: institution._id, name: 'Office suite' });
    await Accessory.create({ institution: institution._id, name: 'Dock', totalQty: 4 });
    await Consumable.create({ institution: institution._id, name: 'Toner', totalQty: 8 });
    await Maintenance.create({
      institution: institution._id,
      asset: assigned._id,
      title: 'Open repair',
      status: 'Open',
    });
    await Maintenance.create({
      institution: institution._id,
      asset: assigned._id,
      title: 'Completed repair',
      status: 'Completed',
    });

    const response = await withAuth('GET', '/api/dashboard/summary', admin);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      totalAssets: 3,
      byStatus: { available: 2, assigned: 1 },
      activeAssignments: 1,
      overdueAssignments: 1,
      maintenanceDue: 1,
      ticketDashboardEnabled: true,
      openTickets: 0,
      ticketsByStatus: {
        open: 0,
        in_progress: 0,
        waiting: 0,
        resolved: 0,
        closed: 0,
      },
      totals: { licenses: 1, accessories: 1, consumables: 1, components: 0, people: 2 },
      byCategory: { Laptop: 2, Monitor: 1 },
    });
  });

  it('returns zero counts and empty groups for an empty institution', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);

    const response = await withAuth('GET', '/api/dashboard/summary', admin);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      totalAssets: 0,
      byStatus: {},
      activeAssignments: 0,
      overdueAssignments: 0,
      maintenanceDue: 0,
      ticketDashboardEnabled: true,
      openTickets: 0,
      ticketsByStatus: {
        open: 0,
        in_progress: 0,
        waiting: 0,
        resolved: 0,
        closed: 0,
      },
      totals: { licenses: 0, accessories: 0, consumables: 0, components: 0, people: 1 },
      byCategory: {},
    });
  });
});

describe('report downloads', () => {
  it('applies status, search, date, and institution filters to CSV rows', async () => {
    const institution = await createTestInstitution();
    const otherInstitution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    await createTestAsset(institution, {
      assetTag: 'AST-FILTER-001',
      name: 'Filterable laptop',
      status: 'available',
    });
    await createTestAsset(institution, {
      assetTag: 'AST-FILTER-002',
      name: 'Different search',
      status: 'available',
    });
    await createTestAsset(institution, {
      assetTag: 'AST-FILTER-003',
      name: 'Deleted laptop',
      status: 'deleted',
    });
    await createTestAsset(otherInstitution, {
      assetTag: 'AST-FILTER-004',
      name: 'Other institution laptop',
      status: 'available',
    });

    const response = await withAuth(
      'GET',
      '/api/reports/download?type=assets&format=csv&status=available&search=AST-FILTER-001&startDate=2000-01-01&endDate=2100-01-01',
      admin
    );

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    const rows = response.text.split(/\r?\n/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('"assetTag"');
    expect(rows[1]).toContain('"AST-FILTER-001"');
    expect(response.text).not.toContain('AST-FILTER-002');
    expect(response.text).not.toContain('AST-FILTER-003');
    expect(response.text).not.toContain('AST-FILTER-004');
  });

  it('writes Excel headers and one worksheet row per matching asset', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    await createTestAsset(institution, { assetTag: 'AST-XLSX-001', name: 'First export row' });
    await createTestAsset(institution, { assetTag: 'AST-XLSX-002', name: 'Second export row' });

    const response = await withAuth('GET', '/api/reports/download?type=assets&format=xlsx', admin)
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.body);
    const worksheet = workbook.getWorksheet('assets');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(worksheet.rowCount).toBe(3);
    expect(worksheet.getRow(1).values.slice(1)).toContain('assetTag');
    expect(worksheet.getRow(2).values).toContain('AST-XLSX-001');
    expect(worksheet.getRow(3).values).toContain('AST-XLSX-002');
  });

  it('serves PDF reports with the PDF content type', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    await createTestAsset(institution, { assetTag: 'AST-PDF-001' });

    const response = await withAuth('GET', '/api/reports/download?type=assets&format=pdf', admin)
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('notification outbox', () => {
  it('creates an in-app notification and queues an email without blocking on delivery failures', async () => {
    const institution = await createTestInstitution();
    const user = await createRoleUser('employee', institution);

    const notification = await notifications.notifyUser({
      user,
      type: 'system',
      title: 'Workflow event',
      message: 'A workflow event occurred.',
      entityType: 'Asset',
      entityId: new Asset()._id,
    });

    expect(notification.recipient.toString()).toBe(user._id.toString());
    expect(await Notification.countDocuments({ recipient: user._id })).toBe(1);
    const [queued] = await EmailOutbox.find({ to: user.email }).lean();
    expect(queued).toMatchObject({
      to: user.email,
      subject: 'Workflow event',
      text: 'A workflow event occurred.',
      status: 'queued',
    });

    jest.spyOn(notifications, 'sendEmail').mockRejectedValue(new Error('SMTP unavailable'));
    const result = await (await import('../services/emailOutbox.service.js')).processEmailQueue();
    const failed = await EmailOutbox.findById(queued._id).lean();

    expect(result).toEqual({ sent: 0, failed: 1 });
    expect(failed.status).toBe('failed');
    expect(failed.lastError).toBe('SMTP unavailable');
    expect(await Notification.countDocuments({ recipient: user._id })).toBe(1);
  });
});

describe('activity audit records', () => {
  it('stores before/after snapshots and recursively excludes password fields', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    const asset = await createTestAsset(institution, { name: 'Before update' });

    const updated = await withAuth('PUT', `/api/assets/${asset._id}`, admin)
      .send({ name: 'After update' });
    const assetLog = await AuditLog.findOne({ entityType: 'Asset', entityId: asset._id }).lean();
    expect(updated.status).toBe(200);
    expect(assetLog.changes.before.name).toBe('Before update');
    expect(assetLog.changes.after.name).toBe('After update');

    await recordAudit({
      req: {
        institution,
        user: { _id: admin._id, name: admin.name, email: admin.email, password: 'should-not-be-recorded' },
        headers: { 'user-agent': 'jest' },
        ip: '127.0.0.1',
        requestId: 'audit-test',
      },
      action: 'update',
      entityType: 'User',
      entityId: admin._id,
      changes: {
        before: { name: 'Old name', password: 'old-password', nested: { passwordHash: 'old-hash', role: 'admin' } },
        after: { name: 'New name', password: 'new-password', nested: { passwordResetToken: 'secret', role: 'admin' } },
      },
    });
    const userLog = await AuditLog.findOne({ entityType: 'User', entityId: admin._id }).lean();

    expect(userLog.changes).toEqual({
      before: { name: 'Old name', nested: { role: 'admin' } },
      after: { name: 'New name', nested: { role: 'admin' } },
    });
    expect(JSON.stringify(userLog)).not.toMatch(/password|secret/i);
  });
});
