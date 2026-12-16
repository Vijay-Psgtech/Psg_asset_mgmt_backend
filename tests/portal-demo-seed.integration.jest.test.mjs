import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { clearDatabase, connect, disconnect } from './helpers/db.mjs';
import Institution from '../models/Institution.js';
import User from '../models/User.js';
import Asset from '../models/Asset.js';
import Assignment from '../models/Assignment.js';
import Vendor from '../models/Vendor.js';
import Maintenance from '../models/Maintenance.js';
import MaintenanceRecord from '../models/MaintenanceRecord.js';
import Accessory from '../models/Accessory.js';
import Consumable from '../models/Consumable.js';
import License from '../models/License.js';
import AssetRequest from '../models/AssetRequest.js';
import WorkflowRequest from '../models/WorkflowRequest.js';
import ApprovalRequest from '../models/ApprovalRequest.js';
import Ticket from '../models/Ticket.js';
import ServiceWorkflowRecord from '../models/ServiceWorkflowRecord.js';
import Endpoint from '../models/Endpoint.js';
import Component from '../models/Component.js';
import Kit from '../models/Kit.js';
import Eula from '../models/Eula.js';
import AssetAudit from '../models/AssetAudit.js';
import AssetDisposal from '../models/AssetDisposal.js';
import DepreciationEntry from '../models/DepreciationEntry.js';
import Notification from '../models/Notification.js';
import AuditLog from '../models/AuditLog.js';
import EmailOutbox from '../models/EmailOutbox.js';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { runSeed, seedPortalDemoData } = require('../utils/seedPortalDemo.js');
const seedConfig = {
  superadminEmail: 'demo-admin@example.test',
  superadminPassword: 'DemoAdminPassword!234',
  superadminName: 'Demo Superadmin',
  assetUserEmail: 'demo-user@example.test',
  assetUserPassword: 'DemoEmployeePassword!234',
};

beforeAll(async () => {
  await connect();
});

beforeEach(async () => {
  await clearDatabase();
});

afterAll(async () => {
  await disconnect();
});

describe('portal demo seed', () => {
  it('creates four institutions and representative records across portal modules idempotently', async () => {
    const firstRun = await seedPortalDemoData(seedConfig);

    expect(await Institution.countDocuments()).toBe(4);
    expect(await User.countDocuments()).toBe(14);
    expect(await Asset.countDocuments()).toBe(40);
    expect(await Assignment.countDocuments()).toBe(10);
    expect(await Vendor.countDocuments()).toBe(10);
    expect(await Maintenance.countDocuments()).toBe(10);
    expect(await MaintenanceRecord.countDocuments()).toBe(10);
    expect(await Accessory.countDocuments()).toBe(10);
    expect(await Consumable.countDocuments()).toBe(10);
    expect(await License.countDocuments()).toBe(10);
    expect(await AssetRequest.countDocuments()).toBe(10);
    expect(await WorkflowRequest.countDocuments()).toBe(10);
    expect(await ApprovalRequest.countDocuments()).toBe(10);
    expect(await Ticket.countDocuments()).toBe(10);
    expect(await ServiceWorkflowRecord.countDocuments()).toBe(60);
    expect(await Endpoint.countDocuments()).toBe(10);
    expect(await Component.countDocuments()).toBe(10);
    expect(await Kit.countDocuments()).toBe(10);
    expect(await Eula.countDocuments()).toBe(10);
    expect(await AssetAudit.countDocuments()).toBe(10);
    expect(await AssetDisposal.countDocuments()).toBe(10);
    expect(await DepreciationEntry.countDocuments()).toBe(10);
    expect(await Notification.countDocuments()).toBe(10);
    expect(await AuditLog.countDocuments()).toBe(10);
    expect(await EmailOutbox.countDocuments()).toBe(0);

    const demoInstitutions = await Institution.find().sort({ code: 1 }).lean();
    expect(demoInstitutions.map(({ name }) => name)).toEqual([
      'PSG CAS',
      'PSG IT',
      'PSG Medical',
      'PSG Tech',
    ]);

    const roleCounts = await User.aggregate([
      { $group: { _id: '$role', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    expect(roleCounts).toEqual(expect.arrayContaining([
      { _id: 'superadmin', count: 1 },
      { _id: 'asset_user', count: 1 },
      { _id: 'asset_manager', count: 4 },
      { _id: 'department_head', count: 4 },
      { _id: 'employee', count: 4 },
    ]));

    const linkedAssets = await Asset.find({ vendorId: { $ne: null } })
      .populate('vendorId', 'institution')
      .lean();
    expect(linkedAssets.every((asset) =>
      asset.vendorId.institution.toString() === asset.institution.toString()
    )).toBe(true);

    const linkedComponents = await Component.find().populate('asset', 'institution').lean();
    expect(linkedComponents.every((component) =>
      component.asset.institution.toString() === component.institution.toString()
    )).toBe(true);

    const linkedKits = await Kit.find()
      .populate('items.asset', 'institution')
      .populate('items.component', 'institution')
      .lean();
    expect(linkedKits.every((kit) => kit.items.every((item) =>
      (!item.asset || item.asset.institution.toString() === kit.institution.toString())
      && (!item.component || item.component.institution.toString() === kit.institution.toString())
    ))).toBe(true);

    const populatedEulas = await Eula.find().populate('license asset', 'institution').lean();
    expect(populatedEulas.every((eula) =>
      eula.license.institution.toString() === eula.institution.toString()
      && eula.asset.institution.toString() === eula.institution.toString()
    )).toBe(true);

    const modelCounts = await Promise.all([
      Institution, User, Asset, Assignment, Vendor, Maintenance, MaintenanceRecord,
      Accessory, Consumable, License, AssetRequest, WorkflowRequest, ApprovalRequest,
      Ticket, ServiceWorkflowRecord, Endpoint, Component, Kit, Eula, AssetAudit,
      AssetDisposal, DepreciationEntry, Notification, AuditLog, EmailOutbox,
    ].map((Model) => Model.countDocuments()));

    const secondRun = await seedPortalDemoData(seedConfig);
    expect(secondRun.assets).toBe(firstRun.assets);
    expect(await Promise.all([
      Institution, User, Asset, Assignment, Vendor, Maintenance, MaintenanceRecord,
      Accessory, Consumable, License, AssetRequest, WorkflowRequest, ApprovalRequest,
      Ticket, ServiceWorkflowRecord, Endpoint, Component, Kit, Eula, AssetAudit,
      AssetDisposal, DepreciationEntry, Notification, AuditLog, EmailOutbox,
    ].map((Model) => Model.countDocuments()))).toEqual(modelCounts);
  }, 90000);

  it('defaults to no writes and refuses to seed production', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await expect(runSeed({ apply: false, env: {} })).resolves.toEqual({ dryRun: true });
      await expect(runSeed({ apply: true, env: { NODE_ENV: 'production' } }))
        .rejects.toThrow('disabled when NODE_ENV=production');
      expect(await Institution.countDocuments()).toBe(0);
    } finally {
      logSpy.mockRestore();
    }
  });
});
