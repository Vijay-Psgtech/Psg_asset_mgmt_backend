const mongoose = require('mongoose');
const fs = require('node:fs/promises');
const path = require('node:path');
const connectDB = require('../config/db');
const { UPLOAD_ROOT } = require('../middleware/upload');
const User = require('../models/User');
const Institution = require('../models/Institution');
const Requirement = require('../models/Requirement');
const Asset = require('../models/Asset');
const Assignment = require('../models/Assignment');
const Maintenance = require('../models/Maintenance');
const MaintenanceRecord = require('../models/MaintenanceRecord');
const Accessory = require('../models/Accessory');
const Consumable = require('../models/Consumable');
const License = require('../models/License');
const Vendor = require('../models/Vendor');
const AssetRequest = require('../models/AssetRequest');
const WorkflowRequest = require('../models/WorkflowRequest');
const ApprovalRequest = require('../models/ApprovalRequest');
const Ticket = require('../models/Ticket');
const ServiceWorkflowRecord = require('../models/ServiceWorkflowRecord');
const Endpoint = require('../models/Endpoint');
const Component = require('../models/Component');
const Kit = require('../models/Kit');
const Eula = require('../models/Eula');
const AssetAudit = require('../models/AssetAudit');
const AssetDisposal = require('../models/AssetDisposal');
const DepreciationEntry = require('../models/DepreciationEntry');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const { requirementCatalog } = require('./requirementCatalog');

const DEMO_INSTITUTIONS = [
  { name: 'PSG CAS', code: 'PSGCAS' },
  { name: 'PSG Tech', code: 'PSGTECH' },
  { name: 'PSG IT', code: 'PSGIT' },
  { name: 'PSG Medical', code: 'PSGMED' },
];

const SERVICE_WORKFLOWS = {
  tasks: ['open', 'in_progress', 'blocked', 'completed', 'cancelled'],
  problems: ['investigating', 'known_error', 'resolved', 'closed', 'open'],
  changes: ['draft', 'pending_approval', 'approved', 'scheduled', 'implementing', 'testing', 'completed', 'rejected', 'cancelled', 'closed'],
  releases: ['planned', 'scheduled', 'testing', 'ready', 'deployed', 'rolled_back', 'completed', 'cancelled', 'archived', 'failed'],
  'knowledge-base': ['draft', 'published', 'archived'],
  'deployment-tracking': ['planned', 'scheduled', 'implementing', 'testing', 'deployed', 'failed', 'rolled_back', 'completed'],
};

const daysFromNow = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
const pad = (value) => String(value).padStart(2, '0');

function emailAlias(baseEmail, alias) {
  const [localPart, domain] = baseEmail.split('@');
  const baseLocalPart = localPart.split('+')[0];
  return `${baseLocalPart}+${alias}@${domain}`;
}

function validateSeedConfig(config) {
  const required = [
    'superadminEmail',
    'superadminPassword',
    'assetUserEmail',
    'assetUserPassword',
  ];
  const missing = required.filter((key) => !config[key]);
  if (missing.length) {
    throw new Error(
      'Set SEED_EMAIL, SEED_PASSWORD, SEED_ASSET_USER_EMAIL, and SEED_ASSET_USER_PASSWORD before applying the demo seed',
    );
  }
  if (config.superadminPassword.length < 12 || config.assetUserPassword.length < 12) {
    throw new Error('Seed passwords must be at least 12 characters long');
  }
  if (!config.superadminEmail.includes('@') || !config.assetUserEmail.includes('@')) {
    throw new Error('Seed account email addresses must be valid email addresses');
  }
}

async function upsertOnInsert(Model, filter, values) {
  return Model.findOneAndUpdate(
    filter,
    { $setOnInsert: values },
    { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
  );
}

async function addInstitutionMembership(user, institution) {
  const institutionId = institution._id.toString();
  const membershipIds = (user.institutions || []).map(
    (item) => item?._id?.toString?.() || item?.toString?.(),
  );
  const currentId = user.institution?._id?.toString?.() || user.institution?.toString?.();

  if (currentId !== institutionId) user.institution = institution._id;
  if (!membershipIds.includes(institutionId)) {
    user.institutions = [...(user.institutions || []), institution._id];
  }
  if (currentId !== institutionId || !membershipIds.includes(institutionId)) {
    await user.save();
  }
  return user;
}

async function ensureUser({ email, password, name, role, institution }) {
  let user = await User.findOne({ email });
  if (user) {
    if (user.role !== role) {
      throw new Error(`Demo account ${email} already exists with a different role`);
    }
  } else {
    user = await User.create({
      email,
      password,
      name,
      role,
      institution: institution._id,
      institutions: [institution._id],
    });
  }
  return addInstitutionMembership(user, institution);
}

async function ensureDemoRecord(Model, filter, values) {
  return upsertOnInsert(Model, filter, values);
}

async function ensureDemoAssetDocument(asset, uploadedBy) {
  const fileName = 'DEMO_SEED_inventory-checklist.txt';
  const originalName = 'Demo Inventory Checklist.txt';
  const filePath = path.join(UPLOAD_ROOT, asset._id.toString(), fileName);
  const content = [
    'FICTIONAL ASSET DEMONSTRATION DOCUMENT',
    `Asset: ${asset.name}`,
    `Asset tag: ${asset.assetTag}`,
    'This sample document contains no real institutional or personal information.',
    '',
  ].join('\n');

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');

  const document = asset.documents.find((item) => item.fileName === fileName);
  const values = {
    label: 'Demo inventory checklist',
    category: 'manual',
    originalName,
    fileName,
    filePath,
    mimeType: 'text/plain',
    size: Buffer.byteLength(content),
    uploadedBy,
    uploadedAt: daysFromNow(-2),
  };
  if (document) Object.assign(document, values);
  else asset.documents.push(values);
  await asset.save();
}

async function seedPortalDemoData(config) {
  validateSeedConfig(config);

  const institutions = [];
  for (const definition of DEMO_INSTITUTIONS) {
    const institution = await Institution.findOneAndUpdate(
      { code: definition.code },
      {
        $setOnInsert: {
          ...definition,
          configuration: {
            ticketCategories: ['Hardware', 'Software', 'Access', 'Network'],
            supportGroups: ['IT Support', 'Infrastructure', 'Security'],
            slaRules: [
              { name: 'Urgent', priority: 'urgent', responseHours: 1, resolutionHours: 8 },
              { name: 'Standard', priority: 'normal', responseHours: 8, resolutionHours: 40 },
            ],
          },
        },
      },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
    );
    institutions.push(institution);
  }

  const superadmin = await ensureUser({
    email: config.superadminEmail.toLowerCase(),
    password: config.superadminPassword,
    name: config.superadminName || 'Demo Superadmin',
    role: 'superadmin',
    institution: institutions[0],
  });
  for (const institution of institutions.slice(1)) {
    await addInstitutionMembership(superadmin, institution);
  }

  const legacyAssetUser = await ensureUser({
    email: config.assetUserEmail.toLowerCase(),
    password: config.assetUserPassword,
    name: 'Demo Asset User',
    role: 'asset_user',
    institution: institutions[0],
  });

  const peopleByInstitution = [];
  for (let index = 0; index < institutions.length; index += 1) {
    const institution = institutions[index];
    const slug = institution.code.toLowerCase();
    const manager = await ensureUser({
      email: emailAlias(config.superadminEmail.toLowerCase(), `manager-${slug}`),
      password: config.superadminPassword,
      name: `${institution.name} Asset Manager`,
      role: 'asset_manager',
      institution,
    });
    const departmentHead = await ensureUser({
      email: emailAlias(config.superadminEmail.toLowerCase(), `depthead-${slug}`),
      password: config.superadminPassword,
      name: `${institution.name} Department Head`,
      role: 'department_head',
      institution,
    });
    const employee = await ensureUser({
      email: emailAlias(config.assetUserEmail.toLowerCase(), `employee-${slug}`),
      password: config.assetUserPassword,
      name: `${institution.name} Employee`,
      role: 'employee',
      institution,
    });
    peopleByInstitution.push({ manager, departmentHead, employee });
  }

  const conversations = [];
  const messages = [];
  for (let index = 0; index < institutions.length; index += 1) {
    const institution = institutions[index];
    const { manager, departmentHead, employee } = peopleByInstitution[index];
    const members = [manager, departmentHead, employee];
    const spaceName = 'Demo IT Operations';
    const space = await ensureDemoRecord(
      Conversation,
      { institution: institution._id, type: 'space', name: spaceName },
      {
        institution: institution._id,
        type: 'space',
        name: spaceName,
        description: 'Fictional team space for asset operations and service coordination.',
        createdBy: manager._id,
        members: members.map((user) => ({
          user: user._id,
          joinedAt: daysFromNow(-30),
          lastReadAt: daysFromNow(-4),
        })),
        lastMessageAt: daysFromNow(-1),
      },
    );
    conversations.push(space);

    const spaceMessages = [
      {
        sender: manager,
        text: `Welcome to ${institution.name} IT Operations. Use this space for asset and service updates.`,
        daysAgo: 3,
      },
      {
        sender: departmentHead,
        text: 'I will share request approvals and department updates here.',
        daysAgo: 2,
      },
      {
        sender: employee,
        text: 'Thanks. I can see the assigned equipment and open service information.',
        daysAgo: 1,
      },
    ];
    let previousSpaceMessage = null;
    for (const entry of spaceMessages) {
      const message = await ensureDemoRecord(
        Message,
        { institution: institution._id, conversation: space._id, sender: entry.sender._id, text: entry.text },
        {
          institution: institution._id,
          conversation: space._id,
          sender: entry.sender._id,
          text: entry.text,
          replyTo: previousSpaceMessage?._id || null,
          createdAt: daysFromNow(-entry.daysAgo),
        },
      );
      messages.push(message);
      previousSpaceMessage = message;
    }

    const directKey = [manager._id.toString(), employee._id.toString()].sort().join(':');
    const direct = await ensureDemoRecord(
      Conversation,
      { institution: institution._id, type: 'direct', directKey },
      {
        institution: institution._id,
        type: 'direct',
        createdBy: manager._id,
        directKey,
        members: [manager, employee].map((user) => ({
          user: user._id,
          joinedAt: daysFromNow(-14),
          lastReadAt: daysFromNow(-4),
        })),
        lastMessageAt: daysFromNow(-2),
      },
    );
    conversations.push(direct);

    const directMessages = [
      { sender: manager, text: `Hi ${employee.name}, please confirm your laptop is working well.`, daysAgo: 3 },
      { sender: employee, text: 'It is working well. I will report any issue through the service desk.', daysAgo: 2 },
    ];
    for (const entry of directMessages) {
      const message = await ensureDemoRecord(
        Message,
        { institution: institution._id, conversation: direct._id, sender: entry.sender._id, text: entry.text },
        {
          institution: institution._id,
          conversation: direct._id,
          sender: entry.sender._id,
          text: entry.text,
          createdAt: daysFromNow(-entry.daysAgo),
        },
      );
      messages.push(message);
    }
  }

  await Requirement.bulkWrite(
    requirementCatalog.map((item) => ({
      updateOne: {
        filter: { code: item.code },
        update: { $set: item },
        upsert: true,
      },
    })),
  );

  const vendors = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const name = `Demo Vendor ${pad(index + 1)}`;
    vendors.push(await ensureDemoRecord(
      Vendor,
      { institution: institution._id, name },
      {
        institution: institution._id,
        name,
        contactName: `${institution.name} Account Team`,
        email: `vendor-${pad(index + 1)}@example.test`,
        phone: `+91 90000 ${pad(index + 1)} 000`,
        website: `https://vendor-${pad(index + 1)}.example.test`,
        address: `${institution.name} Business Park`,
        status: 'active',
        createdBy: person.manager._id,
        notes: 'Fictional seed data; no real supplier relationship.',
      },
    ));
  }

  const assets = [];
  const categories = ['Laptop', 'Desktop', 'Monitor', 'Phone', 'Tablet', 'Server', 'Networking', 'Peripheral', 'Other', 'Laptop'];
  const mixedStatuses = ['in_maintenance', 'retired', 'lost', 'available', 'in_maintenance', 'retired', 'lost', 'available', 'in_maintenance', 'retired'];
  const warrantyWindows = [15, 28, 31, 45, 75, 91, 180, 270, -1, -30];
  for (let index = 0; index < 40; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const localIndex = Math.floor(index / institutions.length) + 1;
    const assetTag = `DEMO-${institution.code}-${pad(localIndex)}`;
    const status = index < 10
      ? 'assigned'
      : index < 20
        ? 'available'
        : index < 30
          ? mixedStatuses[index - 20]
          : 'disposed';
    const vendor = vendors.find(
      (item) => item.institution.toString() === institution._id.toString(),
    );
    const asset = await ensureDemoRecord(
      Asset,
      { institution: institution._id, assetTag },
      {
        institution: institution._id,
        assetTag,
        name: `Demo ${categories[index % categories.length]} ${pad(index + 1)}`,
        category: categories[index % categories.length],
        brand: ['Lenovo', 'Dell', 'Apple', 'HP', 'Cisco'][index % 5],
        model: `Demo Model ${pad(index + 1)}`,
        serialNumber: `DEMO-${institution.code}-SN-${pad(localIndex)}`,
        status,
        disposedAt: status === 'disposed' ? daysFromNow(-10) : null,
        purchaseDate: daysFromNow(-365 - index * 7),
        purchaseCost: 500 + index * 75,
        vendor: vendor.name,
        vendorId: vendor._id,
        warrantyExpiry: daysFromNow(warrantyWindows[index % warrantyWindows.length]),
        location: `${institution.name} / Floor ${(index % 4) + 1}`,
        notes: 'Fictional portal demonstration asset.',
        createdBy: person.manager._id,
        qrCode: `demo-qr:${assetTag}`,
      },
    );
    assets.push(asset);
  }

  for (let index = 0; index < institutions.length; index += 1) {
    await ensureDemoAssetDocument(assets[index], peopleByInstitution[index].manager._id);
  }

  const assignments = [];
  for (let index = 0; index < 10; index += 1) {
    const asset = assets[index];
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const assignment = await ensureDemoRecord(
      Assignment,
      { institution: institution._id, asset: asset._id },
      {
        institution: institution._id,
        asset: asset._id,
        assignedTo: {
          name: person.employee.name,
          email: person.employee.email,
          department: ['IT', 'Operations', 'Finance', 'Clinical'][index % 4],
        },
        checkedOutBy: person.manager._id,
        checkoutDate: daysFromNow(-index - 1),
        dueDate: daysFromNow(index % 3 === 0 ? -2 : 14 + index),
        conditionOut: 'Good',
        notes: 'Fictional seed assignment.',
        status: 'assigned',
      },
    );
    await Asset.updateOne(
      { _id: asset._id },
      { $set: { status: 'assigned', currentAssignment: assignment._id } },
    );
    assignments.push(assignment);
  }

  const maintenances = [];
  for (let index = 0; index < 10; index += 1) {
    const asset = assets[20 + index];
    const institution = institutions[(20 + index) % institutions.length];
    const person = peopleByInstitution[(20 + index) % peopleByInstitution.length];
    const title = `Demo maintenance ${pad(index + 1)}`;
    const maintenanceStatus = ['Open', 'Scheduled', 'In Progress', 'Completed', 'Cancelled'][index % 5];
    const isScheduled = maintenanceStatus === 'Scheduled';
    maintenances.push(await ensureDemoRecord(
      Maintenance,
      { institution: institution._id, asset: asset._id, title },
      {
        institution: institution._id,
        asset: asset._id,
        type: ['Repair', 'Scheduled Service', 'Inspection', 'Upgrade', 'Other'][index % 5],
        title,
        description: 'Sample service item for demonstrating maintenance workflows.',
        vendor: 'Internal IT Demo Team',
        cost: 25 + index * 15,
        priority: ['Low', 'Medium', 'High', 'Critical'][index % 4],
        assignee: person.manager.name,
        team: 'IT Support',
        startDate: daysFromNow(isScheduled ? 2 + index : -index),
        dueDate: daysFromNow(isScheduled ? 10 + index : index % 2 ? 10 : -1),
        status: maintenanceStatus,
        createdBy: person.manager._id,
        notes: 'Fictional seed maintenance item.',
      },
    ));
  }

  for (let index = 0; index < 10; index += 1) {
    const asset = assets[index];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const description = `Demo maintenance history ${pad(index + 1)}`;
    await ensureDemoRecord(
      MaintenanceRecord,
      { asset: asset._id, description },
      {
        asset: asset._id,
        type: ['repair', 'routine', 'upgrade', 'inspection'][index % 4],
        description,
        cost: 20 + index * 10,
        vendor: 'Internal IT Demo Team',
        scheduledDate: daysFromNow(-30 - index),
        completedDate: daysFromNow(-25 - index),
        status: 'completed',
        performedBy: person.manager.name,
        notes: 'Fictional completed maintenance history.',
        createdBy: person.manager._id,
      },
    );
  }

  const accessories = [];
  const consumables = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const accessoryName = `Demo Accessory ${pad(index + 1)}`;
    const accessory = await ensureDemoRecord(
      Accessory,
      { institution: institution._id, name: accessoryName },
      {
        institution: institution._id,
        name: accessoryName,
        category: ['Docking', 'Keyboard', 'Mouse', 'Headset', 'Cable'][index % 5],
        manufacturer: ['Anker', 'Logitech', 'Dell', 'HP'][index % 4],
        modelNumber: `ACC-${pad(index + 1)}`,
        totalQty: 20 + index,
        minQty: 3,
        purchaseDate: daysFromNow(-60),
        cost: 15 + index * 5,
        notes: 'Fictional seed accessory stock.',
      },
    );
    if (!accessory.checkouts.some((checkout) => checkout.notes === 'DEMO_SEED')) {
      accessory.checkouts.push({
        assignedTo: { name: person.employee.name, email: person.employee.email, department: 'IT' },
        quantity: 1,
        checkedOutBy: person.manager._id,
        notes: 'DEMO_SEED',
      });
      await accessory.save();
    }
    accessories.push(accessory);

    const consumableName = `Demo Consumable ${pad(index + 1)}`;
    const consumable = await ensureDemoRecord(
      Consumable,
      { institution: institution._id, name: consumableName },
      {
        institution: institution._id,
        name: consumableName,
        category: ['Toner', 'Cleaning', 'Paper', 'Cable'][index % 4],
        manufacturer: ['HP', 'Canon', 'Brother', 'Generic'][index % 4],
        modelNumber: `CON-${pad(index + 1)}`,
        totalQty: 30 + index,
        minQty: 4,
        purchaseDate: daysFromNow(-45),
        cost: 8 + index * 3,
        notes: 'Fictional seed consumable stock.',
      },
    );
    if (!consumable.issues.some((issue) => issue.notes === 'DEMO_SEED')) {
      consumable.issues.push({
        assignedTo: { name: person.employee.name, email: person.employee.email, department: 'IT' },
        quantity: 2,
        issuedBy: person.manager._id,
        notes: 'DEMO_SEED',
      });
      await consumable.save();
    }
    consumables.push(consumable);
  }

  const licenses = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const name = `Demo Software License ${pad(index + 1)}`;
    const license = await ensureDemoRecord(
      License,
      { institution: institution._id, name },
      {
        institution: institution._id,
        name,
        vendor: vendors[index].name,
        vendorId: vendors[index]._id,
        category: ['Productivity', 'Design', 'Security', 'Operations'][index % 4],
        seats: 25,
        purchaseDate: daysFromNow(-120),
        expirationDate: daysFromNow([7, 30, 90, 365][index % 4]),
        cost: 120 + index * 20,
        notes: 'Fictional seed license; no real keys are stored.',
        productEdition: 'Demo Edition',
        licenseType: index % 2 ? 'subscription' : 'volume',
        purchaseOrder: `DEMO-PO-${pad(index + 1)}`,
        renewalTerm: 'Annual',
        currency: 'INR',
      },
    );
    if (!license.seatAssignments.some((seat) => seat.notes === 'DEMO_SEED')) {
      license.seatAssignments.push({
        assignedTo: { name: person.employee.name, email: person.employee.email },
        asset: assets[index]._id,
        assignedBy: person.manager._id,
        notes: 'DEMO_SEED',
      });
      await license.save();
    }
    licenses.push(license);
  }

  const assetRequests = [];
  const workflowRequests = [];
  const assetRequestStatuses = ['pending', 'approved', 'rejected', 'cancelled'];
  const workflowStatuses = ['draft', 'submitted', 'l1_approved', 'l2_approved', 'rejected'];
  for (let index = 0; index < 10; index += 1) {
    const asset = assets[10 + index];
    const institution = institutions[(10 + index) % institutions.length];
    const person = peopleByInstitution[(10 + index) % peopleByInstitution.length];
    const requestStatus = assetRequestStatuses[index % assetRequestStatuses.length];
    assetRequests.push(await ensureDemoRecord(
      AssetRequest,
      { institution: institution._id, requester: person.employee._id, asset: asset._id },
      {
        institution: institution._id,
        asset: asset._id,
        requester: person.employee._id,
        status: requestStatus,
        note: `Demo asset request ${pad(index + 1)} for review.`,
        ...(requestStatus === 'approved' || requestStatus === 'rejected'
          ? { reviewedBy: person.manager._id, reviewedAt: daysFromNow(-1) }
          : {}),
      },
    ));

    const workflowStatus = workflowStatuses[index % workflowStatuses.length];
    const approvalTrail = [];
    if (['l1_approved', 'l2_approved', 'rejected'].includes(workflowStatus)) {
      approvalTrail.push({
        stage: 'L1',
        role: 'department_head',
        decision: workflowStatus === 'rejected' ? 'rejected' : 'approved',
        comments: 'Demo department review.',
        reviewer: person.departmentHead._id,
        reviewedAt: daysFromNow(-1),
      });
    }
    if (workflowStatus === 'l2_approved') {
      approvalTrail.push({
        stage: 'L2',
        role: 'asset_manager',
        decision: 'approved',
        comments: 'Demo asset manager review.',
        reviewer: person.manager._id,
        reviewedAt: daysFromNow(-1),
      });
    }
    workflowRequests.push(await ensureDemoRecord(
      WorkflowRequest,
      { institution: institution._id, requester: person.employee._id, asset: asset._id },
      {
        institution: institution._id,
        asset: asset._id,
        requester: person.employee._id,
        note: `Demo request workflow ${pad(index + 1)}.`,
        status: workflowStatus,
        approvalTrail,
      },
    ));
  }

  const approvals = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const title = `Demo approval ${pad(index + 1)}`;
    const approvalStatus = ['pending', 'approved', 'rejected'][index % 3];
    approvals.push(await ensureDemoRecord(
      ApprovalRequest,
      { institution: institution._id, title, requestedBy: person.manager._id },
      {
        institution: institution._id,
        requestType: ['hardware', 'software', 'access', 'change'][index % 4],
        title,
        description: 'Fictional approval item for portal walkthroughs.',
        category: ['Hardware', 'Software', 'Access', 'Change'][index % 4],
        amount: 100 + index * 25,
        status: approvalStatus,
        approvalStages: [
          {
            role: 'admin',
            status: approvalStatus === 'pending' ? 'pending' : approvalStatus,
          },
          {
            role: 'superadmin',
            status: approvalStatus === 'approved' ? 'approved' : 'pending',
          },
        ],
        currentStageIndex: approvalStatus === 'approved' ? 2 : 0,
        requestedBy: person.manager._id,
      },
    ));
  }

  const tickets = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const number = `DEMO-${institution.code}-${pad(index + 1)}`;
    const ticketStatus = ['open', 'in_progress', 'waiting', 'resolved', 'closed'][index % 5];
    tickets.push(await ensureDemoRecord(
      Ticket,
      { institution: institution._id, number },
      {
        institution: institution._id,
        number,
        title: `Demo support ticket ${pad(index + 1)}`,
        description: 'Fictional support request for demonstrating ticket workflows.',
        category: ['Hardware', 'Software', 'Access', 'Network'][index % 4],
        supportGroup: ['IT Support', 'Infrastructure', 'Security'][index % 3],
        priority: ['low', 'normal', 'high', 'urgent'][index % 4],
        status: ticketStatus,
        requester: person.employee._id,
        assignee: person.manager._id,
        responseDueAt: daysFromNow(index + 1),
        resolutionDueAt: daysFromNow(index + 3),
        ...(ticketStatus === 'resolved' || ticketStatus === 'closed'
          ? { resolvedAt: daysFromNow(-1) }
          : {}),
      },
    ));
  }

  const workflowRecords = [];
  for (const [workflowType, statuses] of Object.entries(SERVICE_WORKFLOWS)) {
    for (let index = 0; index < 10; index += 1) {
      const institution = institutions[index % institutions.length];
      const person = peopleByInstitution[index % peopleByInstitution.length];
      const title = `Demo ${workflowType} ${pad(index + 1)}`;
      const status = statuses[index % statuses.length];
      workflowRecords.push(await ensureDemoRecord(
        ServiceWorkflowRecord,
        { institution: institution._id, workflowType, title },
        {
          institution: institution._id,
          workflowType,
          title,
          description: `Fictional ${workflowType} record for portal walkthroughs.`,
          status,
          priority: ['low', 'normal', 'high', 'urgent'][index % 4],
          category: ['Operations', 'Infrastructure', 'Security'][index % 3],
          requestedBy: person.employee._id,
          assignee: person.manager._id,
          dueAt: daysFromNow(index + 2),
          impact: 'Limited to the demonstration environment.',
          risk: 'No production systems or real users are affected.',
          version: `1.${index}.0`,
          environment: 'Demo',
          body: workflowType === 'knowledge-base'
            ? 'Demo knowledge article content. Replace with organization-specific guidance.'
            : '',
          tags: ['demo', workflowType],
        },
      ));
    }
  }

  const endpoints = [];
  const components = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const serialNumber = `DEMO-ENDPOINT-${institution.code}-${pad(index + 1)}`;
    endpoints.push(await ensureDemoRecord(
      Endpoint,
      { institution: institution._id, serialNumber },
      {
        institution: institution._id,
        hostname: `demo-${institution.code.toLowerCase()}-${pad(index + 1)}`,
        serialNumber,
        manufacturer: ['Dell', 'Lenovo', 'Apple', 'HP'][index % 4],
        model: `Endpoint Model ${pad(index + 1)}`,
        operatingSystem: ['Windows', 'macOS', 'Linux'][index % 3],
        osVersion: ['11', '15', '24.04'][index % 3],
        lastSeenAt: daysFromNow(-index),
        patchLevel: `2026-${pad((index % 12) + 1)}`,
        patchStatus: ['up_to_date', 'needs_patch', 'unknown'][index % 3],
        software: [{ name: 'Demo Office Suite', version: '1.0', publisher: 'Example' }],
        vulnerabilities: index % 2
          ? [{ reference: `DEMO-CVE-${pad(index + 1)}`, severity: 'low', title: 'Demonstration-only finding', detectedAt: daysFromNow(-2) }]
          : [],
        importedBy: person.manager._id,
      },
    ));

    const name = `Demo Component ${pad(index + 1)}`;
    components.push(await ensureDemoRecord(
      Component,
      { institution: institution._id, name },
      {
        institution: institution._id,
        name,
        category: ['Memory', 'Storage', 'Peripheral', 'Other'][index % 4],
        manufacturer: ['Dell', 'Lenovo', 'Logitech', 'Generic'][index % 4],
        modelNumber: `CMP-${pad(index + 1)}`,
        serialNumber: `DEMO-CMP-${institution.code}-${pad(index + 1)}`,
        quantity: 1 + (index % 5),
        status: ['available', 'assigned', 'in_maintenance', 'retired'][index % 4],
        asset: assets[index]._id,
        notes: 'Fictional inventory component.',
        createdBy: person.manager._id,
      },
    ));
  }

  const kits = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const name = `Demo Equipment Kit ${pad(index + 1)}`;
    kits.push(await ensureDemoRecord(
      Kit,
      { institution: institution._id, name },
      {
        institution: institution._id,
        name,
        category: ['New Starter', 'Remote Work', 'Conference Room'][index % 3],
        description: 'Fictional equipment bundle for demonstration.',
        active: index % 5 !== 0,
        items: [
          { name: components[index].name, quantity: 1, component: components[index]._id },
          { name: assets[index].name, quantity: 1, asset: assets[index]._id },
        ],
        createdBy: person.manager._id,
      },
    ));
  }

  const eulas = [];
  const audits = [];
  const disposals = [];
  const depreciationEntries = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const license = licenses[index];
    const eulaTitle = `Demo EULA ${pad(index + 1)}`;
    eulas.push(await ensureDemoRecord(
      Eula,
      { institution: institution._id, title: eulaTitle },
      {
        institution: institution._id,
        title: eulaTitle,
        vendor: license.vendor,
        license: license._id,
        asset: assets[index]._id,
        assignedTo: { name: person.employee.name, email: person.employee.email },
        status: ['pending', 'accepted', 'expired'][index % 3],
        ...(index % 3 === 1 ? { acceptedAt: daysFromNow(-5) } : {}),
        expiresAt: daysFromNow(index % 3 === 2 ? -5 : 180),
        documentUrl: '',
        notes: 'Fictional EULA record; no legal agreement is represented.',
        createdBy: person.manager._id,
      },
    ));

    const auditTitle = `Demo inventory audit ${pad(index + 1)}`;
    audits.push(await ensureDemoRecord(
      AssetAudit,
      { institution: institution._id, title: auditTitle },
      {
        institution: institution._id,
        title: auditTitle,
        status: index % 4 === 0 ? 'completed' : 'open',
        createdBy: person.manager._id,
        scans: [{
          asset: assets[index]._id,
          result: ['found', 'missing', 'damaged'][index % 3],
          duplicate: index % 5 === 0,
          comment: 'Demo scan result.',
          scannedBy: person.manager._id,
          scannedAt: daysFromNow(-1),
        }],
        ...(index % 4 === 0 ? { completedAt: daysFromNow(-1) } : {}),
      },
    ));

    const disposedAsset = assets[30 + index];
    const disposalInstitution = institutions[(30 + index) % institutions.length];
    const disposalPerson = peopleByInstitution[(30 + index) % peopleByInstitution.length];
    const bookValue = 50 + index * 10;
    const proceeds = index % 2 ? bookValue + 25 : Math.max(0, bookValue - 20);
    disposals.push(await ensureDemoRecord(
      AssetDisposal,
      { asset: disposedAsset._id },
      {
        institution: disposalInstitution._id,
        asset: disposedAsset._id,
        disposedBy: disposalPerson.manager._id,
        disposedAt: daysFromNow(-10),
        proceeds,
        bookValue,
        gainLoss: proceeds - bookValue,
      },
    ));

    const depreciatedAsset = assets[index];
    const purchaseCost = depreciatedAsset.purchaseCost || 1000;
    const depreciationAmount = Math.min(100, purchaseCost - 50);
    const year = new Date().getFullYear() - 1;
    depreciationEntries.push(await ensureDemoRecord(
      DepreciationEntry,
      { asset: depreciatedAsset._id, year },
      {
        institution: institution._id,
        asset: depreciatedAsset._id,
        year,
        method: 'straight_line',
        salvageValue: 50,
        usefulLifeYears: 5,
        openingBookValue: purchaseCost,
        depreciationAmount,
        closingBookValue: purchaseCost - depreciationAmount,
        postedBy: person.manager._id,
      },
    ));
  }

  const notifications = [];
  const auditLogs = [];
  for (let index = 0; index < 10; index += 1) {
    const institution = institutions[index % institutions.length];
    const person = peopleByInstitution[index % peopleByInstitution.length];
    const asset = assets[index];
    const dedupeKey = `DEMO_SEED:${institution.code}:notification:${pad(index + 1)}`;
    notifications.push(await ensureDemoRecord(
      Notification,
      { dedupeKey },
      {
        recipient: person.employee._id,
        type: index % 2 ? 'assignment' : 'maintenance',
        title: index % 2 ? 'Demo asset assigned' : 'Demo maintenance update',
        message: `Sample portal notification ${pad(index + 1)} for ${institution.name}.`,
        entityType: 'Asset',
        entityId: asset._id,
        dedupeKey,
      },
    ));

    const entityLabel = `DEMO_SEED:${institution.code}:activity:${pad(index + 1)}`;
    auditLogs.push(await ensureDemoRecord(
      AuditLog,
      { institution: institution._id, entityLabel },
      {
        institution: institution._id,
        action: ['create', 'update', 'assign', 'return', 'maintenance_add'][index % 5],
        entityType: 'Asset',
        entityId: asset._id,
        entityLabel,
        performedBy: { id: person.manager._id, name: person.manager.name, email: person.manager.email },
        changes: { source: 'demo-seed', example: true },
        ipAddress: '127.0.0.1',
        userAgent: 'portal-demo-seed',
      },
    ));
  }

  return {
    institutions: institutions.length,
    users: 2 + peopleByInstitution.length * 3,
    requirements: requirementCatalog.length,
    vendors: vendors.length,
    assets: assets.length,
    documents: institutions.length,
    assignments: assignments.length,
    maintenance: maintenances.length,
    maintenanceRecords: 10,
    accessories: accessories.length,
    consumables: consumables.length,
    licenses: licenses.length,
    assetRequests: assetRequests.length,
    workflowRequests: workflowRequests.length,
    approvals: approvals.length,
    tickets: tickets.length,
    serviceWorkflowRecords: workflowRecords.length,
    endpoints: endpoints.length,
    components: components.length,
    kits: kits.length,
    eulas: eulas.length,
    audits: audits.length,
    disposals: disposals.length,
    depreciationEntries: depreciationEntries.length,
    notifications: notifications.length,
    auditLogs: auditLogs.length,
    conversations: conversations.length,
    messages: messages.length,
    legacyAssetUser: legacyAssetUser.email,
    managers: peopleByInstitution.map(({ manager }) => manager.email),
    departmentHeads: peopleByInstitution.map(({ departmentHead }) => departmentHead.email),
    employees: peopleByInstitution.map(({ employee }) => employee.email),
  };
}

async function runSeed({ apply = process.argv.includes('--apply'), env = process.env } = {}) {
  if (!apply) {
    console.log('[seed] dry run only; no database connection or writes were made');
    console.log('[seed] use npm run seed -- --apply to create the demo dataset');
    return { dryRun: true };
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('The portal demo seed is disabled when NODE_ENV=production');
  }

  const config = {
    superadminEmail: String(env.SEED_EMAIL || '').trim().toLowerCase(),
    superadminPassword: env.SEED_PASSWORD,
    superadminName: env.SEED_NAME || 'Demo Superadmin',
    assetUserEmail: String(env.SEED_ASSET_USER_EMAIL || '').trim().toLowerCase(),
    assetUserPassword: env.SEED_ASSET_USER_PASSWORD,
  };
  validateSeedConfig(config);

  try {
    await connectDB();
    const result = await seedPortalDemoData(config);
    const { legacyAssetUser, managers, departmentHeads, employees, ...counts } = result;
    console.log('[seed] demo dataset synchronized', counts);
    console.log('[seed] role emails (passwords are not printed)', {
      superadmin: config.superadminEmail,
      legacyAssetUser,
      managers,
      departmentHeads,
      employees,
    });
    return result;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  require('dotenv').config();
  runSeed().catch((error) => {
    console.error('[seed] failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  DEMO_INSTITUTIONS,
  runSeed,
  seedPortalDemoData,
};
