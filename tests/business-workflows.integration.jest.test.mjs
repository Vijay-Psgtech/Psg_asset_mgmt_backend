import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import mongoose from 'mongoose';
import {
  app,
  Asset,
  AssetAudit,
  AssetDisposal,
  Assignment,
  clearDatabase,
  connect,
  createTestAsset,
  createTestInstitution,
  createTestUser,
  DepreciationEntry,
  disconnect,
  Maintenance,
  request,
  Ticket,
  tokenFor,
  User,
  WorkflowRequest,
} from './helpers/integrationApp.mjs';
import { runMaintenanceTicketJob } from '../services/maintenanceTicketJob.js';
import Kit from '../models/Kit.js';

const records = [
  User,
  Asset,
  Assignment,
  WorkflowRequest,
  Maintenance,
  Ticket,
  AssetAudit,
  DepreciationEntry,
  AssetDisposal,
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
  const suffix = new mongoose.Types.ObjectId().toString();
  return createTestUser({
    institution,
    role,
    email: `${role}-${suffix}@example.test`,
    ...extra,
  });
}

function withAuth(method, path, user) {
  return request(app)[method.toLowerCase()](path)
    .set('Authorization', `Bearer ${tokenFor(user)}`);
}

describe('allocation and transfer workflows', () => {
  it('only allocates available assets, changes status, and returns with condition history', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    const asset = await createTestAsset(institution);
    const allocated = await withAuth('POST', '/api/assignments/checkout', admin)
      .send({
        assetId: asset._id.toString(),
        assignedTo: { name: 'Employee One', email: 'employee-one@example.test' },
        conditionOut: 'Good',
      });

    expect(allocated.status).toBe(201);
    expect((await Asset.findById(asset._id)).status).toBe('assigned');
    expect((await Asset.findById(asset._id)).currentAssignment.toString()).toBe(allocated.body._id);

    const duplicateCheckout = await withAuth('POST', '/api/assignments/checkout', admin)
      .send({
        assetId: asset._id.toString(),
        assignedTo: { name: 'Employee Two', email: 'employee-two@example.test' },
      });
    expect(duplicateCheckout.status).toBe(409);

    const returned = await withAuth('PATCH', `/api/assignments/${allocated.body._id}/checkin`, admin)
      .send({ conditionIn: 'Minor scratches', notes: 'Returned with wear' });
    const assignmentHistory = await withAuth('GET', `/api/assignments/${allocated.body._id}`, admin);
    const storedAsset = await Asset.findById(asset._id);

    expect(returned.status).toBe(200);
    expect(returned.body.conditionIn).toBe('Minor scratches');
    expect(assignmentHistory.body.status).toBe('returned');
    expect(assignmentHistory.body.conditionIn).toBe('Minor scratches');
    expect(storedAsset.status).toBe('available');
    expect(storedAsset.currentAssignment).toBeNull();
  });

  it('rejects assets that are not available', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);

    for (const status of ['assigned', 'in_maintenance', 'retired', 'disposed']) {
      const asset = await createTestAsset(institution, { status });
      const response = await withAuth('POST', '/api/assignments/checkout', admin)
        .send({
          assetId: asset._id.toString(),
          assignedTo: { name: 'Employee', email: 'employee@example.test' },
        });
      expect(response.status).toBe(409);
      expect(await Assignment.countDocuments({ asset: asset._id })).toBe(0);
    }
  });

  it('blocks checkout when the institution configures available assets as undeployable', async () => {
    const institution = await createTestInstitution();
    institution.configuration.assetStatusLabels = [{ status: 'available', label: 'Waiting for repair', category: 'undeployable', color: '#b91c1c' }];
    await institution.save();
    const admin = await createRoleUser('admin', institution);
    const asset = await createTestAsset(institution);

    const response = await withAuth('POST', '/api/assignments/checkout', admin)
      .send({ assetId: asset._id.toString(), assignedTo: { name: 'Employee' } });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/status type does not allow/i);
    expect(await Assignment.countDocuments({ asset: asset._id })).toBe(0);
    expect((await Asset.findById(asset._id)).status).toBe('available');

    const employee = await createRoleUser('employee', institution);
    const workflowRequest = await withAuth('POST', '/api/requests', employee).send({ assetId: asset._id.toString() });
    expect(workflowRequest.status).toBe(409);
    const legacyRequest = await withAuth('POST', '/api/asset-requests', employee).send({ assetId: asset._id.toString() });
    expect(legacyRequest.status).toBe(409);

    const kit = await Kit.create({ institution: institution._id, name: 'Restricted kit', items: [{ name: asset.name, asset: asset._id, quantity: 1 }] });
    const kitCheckout = await withAuth('POST', `/api/kits/${kit._id}/checkout`, admin).send({ assignedTo: { name: 'Kit recipient' } });
    expect(kitCheckout.status).toBe(409);
    expect(await Assignment.countDocuments({ asset: asset._id })).toBe(0);
    expect((await Asset.findById(asset._id)).status).toBe('available');
  });

  it('uses configured maintenance types and protects types that are in use', async () => {
    const institution = await createTestInstitution();
    institution.configuration.maintenanceTypes = ['Calibration'];
    await institution.save();
    const admin = await createRoleUser('admin', institution);
    const technician = await createRoleUser('service_technician', institution);
    const typeList = await withAuth('GET', '/api/maintenance/types', technician);
    expect(typeList.status).toBe(200);
    expect(typeList.body.types).toEqual(['Calibration']);
    const asset = await createTestAsset(institution);
    const created = await withAuth('POST', '/api/maintenance', admin)
      .send({ assetId: asset._id.toString(), type: 'Calibration', title: 'Annual calibration' });
    expect(created.status).toBe(201);
    expect(created.body.type).toBe('Calibration');

    const invalidType = await withAuth('POST', '/api/maintenance', admin)
      .send({ assetId: asset._id.toString(), type: 'Repair', title: 'Unsupported type' });
    expect(invalidType.status).toBe(400);

    const removeInUse = await withAuth('PATCH', '/api/setup', admin)
      .send({ maintenanceTypes: ['Repair'] });
    expect(removeInUse.status).toBe(409);
  });

  it('checks out multiple assets atomically and rolls back every item when one is unavailable', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    const first = await createTestAsset(institution);
    const second = await createTestAsset(institution);
    const unavailable = await createTestAsset(institution, { status: 'retired' });
    const assignedTo = { name: 'Bulk Recipient', email: 'bulk@example.test' };

    const rollback = await withAuth('POST', '/api/assignments/bulk-checkout', admin)
      .send({ assetIds: [first._id.toString(), unavailable._id.toString()], assignedTo });
    expect(rollback.status).toBe(409);
    expect(await Assignment.countDocuments({ institution: institution._id })).toBe(0);
    expect((await Asset.findById(first._id)).status).toBe('available');

    const completed = await withAuth('POST', '/api/assignments/bulk-checkout', admin)
      .send({ assetIds: [first._id.toString(), second._id.toString()], assignedTo });
    expect(completed.status).toBe(201);
    expect(completed.body.assignments).toHaveLength(2);
    expect(await Assignment.countDocuments({ institution: institution._id })).toBe(2);
    expect((await Asset.findById(first._id)).status).toBe('assigned');
    expect((await Asset.findById(second._id)).status).toBe('assigned');
  });

  it('rolls back the assignment insert when the asset update fails', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    const asset = await createTestAsset(institution);
    const originalSave = Asset.prototype.save;
    jest.spyOn(Asset.prototype, 'save').mockImplementation(function saveWithInjectedFailure(options) {
      if (this.status === 'assigned') return Promise.reject(new Error('simulated asset write failure'));
      return originalSave.call(this, options);
    });

    const response = await withAuth('POST', '/api/assignments/checkout', admin)
      .send({
        assetId: asset._id.toString(),
        assignedTo: { name: 'Employee', email: 'employee@example.test' },
      });

    expect(response.status).toBe(500);
    expect(await Assignment.countDocuments({ asset: asset._id })).toBe(0);
    expect((await Asset.findById(asset._id)).status).toBe('available');
  });

  it('updates the existing assignment on transfer and rejects unassigned or same-user transfers', async () => {
    const institution = await createTestInstitution();
    const manager = await createRoleUser('asset_manager', institution);
    const asset = await createTestAsset(institution, { status: 'assigned' });
    const assignment = await Assignment.create({
      institution: institution._id,
      asset: asset._id,
      assignedTo: { name: 'Current Employee', email: 'current@example.test' },
      checkedOutBy: manager._id,
      status: 'assigned',
    });
    asset.currentAssignment = assignment._id;
    await asset.save();

    const unassigned = await withAuth(
      'PATCH',
      `/api/assignments/${new mongoose.Types.ObjectId()}/transfer`,
      manager
    ).send({ assignedTo: { name: 'Other Employee' } });
    const sameUser = await withAuth('PATCH', `/api/assignments/${assignment._id}/transfer`, manager)
      .send({ assignedTo: { name: 'Current Employee', email: 'CURRENT@example.test' } });
    const transferred = await withAuth('PATCH', `/api/assignments/${assignment._id}/transfer`, manager)
      .send({ assignedTo: { name: 'New Employee', email: 'new@example.test' } });

    expect(unassigned.status).toBe(404);
    expect(sameUser.status).toBe(409);
    expect(transferred.status).toBe(200);
    expect(transferred.body._id).toBe(assignment._id.toString());
    expect(transferred.body.assignedTo.email).toBe('new@example.test');
    expect(transferred.body.transferHistory).toHaveLength(1);
    expect(transferred.body.transferHistory[0].from.email).toBe('current@example.test');
    expect(transferred.body.transferHistory[0].to.email).toBe('new@example.test');
    expect(await Assignment.countDocuments({ asset: asset._id })).toBe(1);
  });
});

describe('multi-stage request workflow', () => {
  it('moves Draft through both approvals to Fulfilled and records the approval trail', async () => {
    const institution = await createTestInstitution();
    const employee = await createRoleUser('employee', institution);
    const departmentHead = await createRoleUser('department_head', institution);
    const assetManager = await createRoleUser('asset_manager', institution);
    const admin = await createRoleUser('admin', institution);
    const asset = await createTestAsset(institution);

    const created = await withAuth('POST', '/api/requests', employee)
      .send({ assetId: asset._id.toString(), note: 'Needed for onboarding' });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('draft');

    const invalidJump = await withAuth('PATCH', `/api/requests/${created.body._id}/approve`, assetManager)
      .send({});
    const submitted = await withAuth('PATCH', `/api/requests/${created.body._id}/submit`, employee)
      .send({});
    const l1 = await withAuth('PATCH', `/api/requests/${created.body._id}/approve`, departmentHead)
      .send({});
    const earlyFulfillment = await withAuth('PATCH', `/api/requests/${created.body._id}/fulfill`, admin)
      .send({});
    const l2 = await withAuth('PATCH', `/api/requests/${created.body._id}/approve`, assetManager)
      .send({});
    const fulfilled = await withAuth('PATCH', `/api/requests/${created.body._id}/fulfill`, admin)
      .send({});
    const storedRequest = await WorkflowRequest.findById(created.body._id);

    expect(invalidJump.status).toBe(403);
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('submitted');
    expect(l1.body.status).toBe('l1_approved');
    expect(earlyFulfillment.status).toBe(409);
    expect(l2.body.status).toBe('l2_approved');
    expect(fulfilled.status).toBe(200);
    expect(fulfilled.body.request.status).toBe('fulfilled');
    expect(fulfilled.body.assignment.assignedTo.email).toBe(employee.email);
    expect(storedRequest.approvalTrail.map((entry) => [entry.stage, entry.role, entry.decision])).toEqual([
      ['L1', 'department_head', 'approved'],
      ['L2', 'asset_manager', 'approved'],
    ]);
    expect((await Asset.findById(asset._id)).status).toBe('assigned');
  });

  it('rejects self-approval, invalid transitions, and rejection without comments', async () => {
    const institution = await createTestInstitution();
    const departmentHead = await createRoleUser('department_head', institution);
    const assetManager = await createRoleUser('asset_manager', institution);
    const admin = await createRoleUser('admin', institution);
    const asset = await createTestAsset(institution);
    const requestDoc = await WorkflowRequest.create({
      institution: institution._id,
      asset: asset._id,
      requester: departmentHead._id,
      status: 'submitted',
    });

    const selfApproval = await withAuth('PATCH', `/api/requests/${requestDoc._id}/approve`, departmentHead)
      .send({});
    const missingComment = await withAuth('PATCH', `/api/requests/${requestDoc._id}/reject`, departmentHead)
      .send({});
    requestDoc.requester = new mongoose.Types.ObjectId();
    await requestDoc.save();
    const invalidL2 = await withAuth('PATCH', `/api/requests/${requestDoc._id}/approve`, assetManager)
      .send({});
    const earlyFulfillment = await withAuth('PATCH', `/api/requests/${requestDoc._id}/fulfill`, admin)
      .send({});

    expect(selfApproval.status).toBe(403);
    expect(missingComment.status).toBe(400);
    expect(invalidL2.status).toBe(403);
    expect(earlyFulfillment.status).toBe(409);
  });

  it('records a rejection comment in the approval trail', async () => {
    const institution = await createTestInstitution();
    const departmentHead = await createRoleUser('department_head', institution);
    const asset = await createTestAsset(institution);
    const requester = await createRoleUser('employee', institution);
    const requestDoc = await WorkflowRequest.create({
      institution: institution._id,
      asset: asset._id,
      requester: requester._id,
      status: 'submitted',
    });

    const rejected = await withAuth('PATCH', `/api/requests/${requestDoc._id}/reject`, departmentHead)
      .send({ comments: 'Insufficient business justification' });
    const stored = await WorkflowRequest.findById(requestDoc._id);

    expect(rejected.status).toBe(200);
    expect(stored.status).toBe('rejected');
    expect(stored.approvalTrail[0]).toMatchObject({
      stage: 'L1',
      decision: 'rejected',
      comments: 'Insufficient business justification',
    });
  });
});

describe('maintenance workflow and daily ticket job', () => {
  it('moves an asset into maintenance and back when the work is completed', async () => {
    const institution = await createTestInstitution();
    const technician = await createRoleUser('service_technician', institution);
    const asset = await createTestAsset(institution);

    const created = await withAuth('POST', '/api/maintenance', technician)
      .send({ assetId: asset._id.toString(), title: 'Replace keyboard' });
    expect(created.status).toBe(201);
    expect((await Asset.findById(asset._id)).status).toBe('in_maintenance');

    const completed = await withAuth('PATCH', `/api/maintenance/${created.body._id}`, technician)
      .send({ status: 'Completed' });

    expect(completed.status).toBe(200);
    expect((await Asset.findById(asset._id)).status).toBe('available');
  });

  it('creates one due-maintenance ticket and is idempotent on repeated daily runs', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    const asset = await createTestAsset(institution);
    const due = await Maintenance.create({
      institution: institution._id,
      asset: asset._id,
      title: 'Annual inspection',
      type: 'Inspection',
      status: 'Scheduled',
      startDate: new Date('2024-01-01T00:00:00.000Z'),
      dueDate: new Date('2024-01-02T00:00:00.000Z'),
      createdBy: admin._id,
    });
    const future = await Maintenance.create({
      institution: institution._id,
      asset: asset._id,
      title: 'Future inspection',
      type: 'Inspection',
      status: 'Scheduled',
      startDate: new Date('2030-01-01T00:00:00.000Z'),
      dueDate: new Date('2030-01-02T00:00:00.000Z'),
      createdBy: admin._id,
    });

    const firstRun = await runMaintenanceTicketJob({ now: new Date('2025-01-01T00:00:00.000Z') });
    const secondRun = await runMaintenanceTicketJob({ now: new Date('2025-01-01T00:00:00.000Z') });

    expect(firstRun).toBe(1);
    expect(secondRun).toBe(0);
    expect(await Ticket.countDocuments({ maintenanceRecord: due._id })).toBe(1);
    expect(await Ticket.countDocuments({ maintenanceRecord: future._id })).toBe(0);
  });
});

describe('asset audits, disposal, and depreciation', () => {
  it('records found/missing/damaged scans and marks duplicates without changing the first result', async () => {
    const institution = await createTestInstitution();
    const auditor = await createRoleUser('auditor', institution);
    const asset = await createTestAsset(institution);
    const auditResponse = await withAuth('POST', '/api/asset-audits', auditor)
      .send({ title: 'Quarterly stocktake' });
    const auditId = auditResponse.body._id;

    const missing = await withAuth('POST', `/api/asset-audits/${auditId}/scans`, auditor)
      .send({ assetId: asset._id.toString(), result: 'missing' });
    const duplicateDamaged = await withAuth('POST', `/api/asset-audits/${auditId}/scans`, auditor)
      .send({ assetId: asset._id.toString(), result: 'damaged', comment: 'Second scan' });
    const forbiddenAssetMutation = await withAuth('POST', '/api/assets', auditor)
      .send({ name: 'Auditor cannot create', category: 'Laptop' });

    expect(auditResponse.status).toBe(201);
    expect(missing.body.scan.duplicate).toBe(false);
    expect(duplicateDamaged.body.scan.duplicate).toBe(true);
    expect(duplicateDamaged.body.audit.scans).toHaveLength(2);
    expect(duplicateDamaged.body.audit.scans[0].result).toBe('missing');
    expect((await Asset.findById(asset._id)).status).toBe('lost');
    expect(forbiddenAssetMutation.status).toBe(403);
  });

  it('sets damaged assets to maintenance but leaves found assets unchanged', async () => {
    const institution = await createTestInstitution();
    const auditor = await createRoleUser('auditor', institution);
    const damagedAsset = await createTestAsset(institution);
    const foundAsset = await createTestAsset(institution);
    const audit = await AssetAudit.create({
      institution: institution._id,
      title: 'Spot audit',
      createdBy: auditor._id,
    });

    const damaged = await withAuth('POST', `/api/asset-audits/${audit._id}/scans`, auditor)
      .send({ assetId: damagedAsset._id.toString(), result: 'damaged' });
    const found = await withAuth('POST', `/api/asset-audits/${audit._id}/scans`, auditor)
      .send({ assetId: foundAsset._id.toString(), result: 'found' });

    expect(damaged.status).toBe(200);
    expect(found.status).toBe(200);
    expect((await Asset.findById(damagedAsset._id)).status).toBe('in_maintenance');
    expect((await Asset.findById(foundAsset._id)).status).toBe('available');
  });

  it('schedules quarterly audits, honors asset due-date overrides, and advances schedules on completion', async () => {
    const institution = await createTestInstitution();
    await institution.updateOne({ $set: { 'configuration.auditIntervalDays': 90 } });
    const auditor = await createRoleUser('auditor', institution);
    const admin = await createRoleUser('admin', institution);
    const dueAsset = await createTestAsset(institution, { name: 'Quarterly due asset' });
    await Asset.updateOne({ _id: dueAsset._id }, { $set: { lastAuditedAt: new Date(Date.now() - 120 * 24 * 60 * 60 * 1000) } });
    const overrideAsset = await createTestAsset(institution, {
      name: 'Override asset',
      nextAuditAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    const due = await withAuth('GET', '/api/asset-audits/due', auditor);
    expect(due.status).toBe(200);
    expect(due.body.intervalDays).toBe(90);
    expect(due.body.items.map((asset) => asset._id)).toContain(dueAsset._id.toString());
    expect(due.body.items.map((asset) => asset._id)).not.toContain(overrideAsset._id.toString());

    const created = await withAuth('POST', '/api/asset-audits', auditor)
      .send({ title: 'Quarterly audit', assetIds: [dueAsset._id.toString()] });
    const auditId = created.body._id;
    const incomplete = await withAuth('PATCH', `/api/asset-audits/${auditId}/complete`, admin);
    const scan = await withAuth('POST', `/api/asset-audits/${auditId}/scans`, auditor)
      .send({ assetId: dueAsset._id.toString(), result: 'found' });
    const completed = await withAuth('PATCH', `/api/asset-audits/${auditId}/complete`, admin);

    expect(incomplete.status).toBe(409);
    expect(scan.status).toBe(200);
    expect(completed.status).toBe(200);
    expect((await Asset.findById(dueAsset._id)).nextAuditAt).toBeNull();
    const rescheduled = await withAuth('GET', '/api/asset-audits/due', auditor);
    expect(rescheduled.body.items.map((asset) => asset._id)).not.toContain(dueAsset._id.toString());
  });

  it('posts straight-line and declining-balance depreciation without duplicate years or breaching salvage', async () => {
    const institution = await createTestInstitution();
    const manager = await createRoleUser('asset_manager', institution);
    const straightLineAsset = await createTestAsset(institution, { purchaseCost: 10000 });
    const decliningAsset = await createTestAsset(institution, { purchaseCost: 10000 });

    const straightLine = await withAuth('POST', `/api/assets/${straightLineAsset._id}/depreciation`, manager)
      .send({ year: 2024, method: 'straight_line', salvageValue: 1000, usefulLifeYears: 3 });
    const duplicateYear = await withAuth('POST', `/api/assets/${straightLineAsset._id}/depreciation`, manager)
      .send({ year: 2024, method: 'straight_line', salvageValue: 1000, usefulLifeYears: 3 });
    const decliningOne = await withAuth('POST', `/api/assets/${decliningAsset._id}/depreciation`, manager)
      .send({ year: 2024, method: 'declining_balance', salvageValue: 2000, rate: 0.5 });
    const decliningTwo = await withAuth('POST', `/api/assets/${decliningAsset._id}/depreciation`, manager)
      .send({ year: 2025, method: 'declining_balance', salvageValue: 2000, rate: 0.5 });
    const decliningThree = await withAuth('POST', `/api/assets/${decliningAsset._id}/depreciation`, manager)
      .send({ year: 2026, method: 'declining_balance', salvageValue: 2000, rate: 0.5 });

    expect(straightLine.status).toBe(201);
    expect(straightLine.body).toMatchObject({
      openingBookValue: 10000,
      depreciationAmount: 3000,
      closingBookValue: 7000,
    });
    expect(duplicateYear.status).toBe(409);
    expect(decliningOne.body).toMatchObject({
      openingBookValue: 10000,
      depreciationAmount: 5000,
      closingBookValue: 5000,
    });
    expect(decliningTwo.body).toMatchObject({
      openingBookValue: 5000,
      depreciationAmount: 2500,
      closingBookValue: 2500,
    });
    expect(decliningThree.body).toMatchObject({
      openingBookValue: 2500,
      depreciationAmount: 500,
      closingBookValue: 2000,
    });
    expect(await DepreciationEntry.countDocuments({ asset: straightLineAsset._id, year: 2024 })).toBe(1);
  });

  it('records disposal gain or loss against book value and prevents later allocation', async () => {
    const institution = await createTestInstitution();
    const admin = await createRoleUser('admin', institution);
    const gainAsset = await createTestAsset(institution, { purchaseCost: 1000 });
    const lossAsset = await createTestAsset(institution, { purchaseCost: 1000 });

    const gain = await withAuth('POST', `/api/assets/${gainAsset._id}/disposal`, admin)
      .send({ proceeds: 1200, disposedAt: '2025-01-01T00:00:00.000Z' });
    const loss = await withAuth('POST', `/api/assets/${lossAsset._id}/disposal`, admin)
      .send({ proceeds: 400, disposedAt: '2025-01-01T00:00:00.000Z' });
    const assignment = await withAuth('POST', '/api/assignments/checkout', admin)
      .send({
        assetId: gainAsset._id.toString(),
        assignedTo: { name: 'Employee', email: 'employee@example.test' },
      });

    expect(gain.status).toBe(201);
    expect(gain.body).toMatchObject({ bookValue: 1000, gainLoss: 200 });
    expect(loss.status).toBe(201);
    expect(loss.body).toMatchObject({ bookValue: 1000, gainLoss: -600 });
    expect(await AssetDisposal.countDocuments({ asset: gainAsset._id })).toBe(1);
    expect((await Asset.findById(gainAsset._id)).status).toBe('disposed');
    expect(assignment.status).toBe(409);
  });
});
