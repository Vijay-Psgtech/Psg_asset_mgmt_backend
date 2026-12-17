const fs = require('node:fs/promises');
const path = require('node:path');
const DataRetentionPolicy = require('../models/DataRetentionPolicy');
const { backupDatabase } = require('../scripts/backupDatabase');
const { testBackupRestore } = require('../scripts/testBackupRestore');
const { recordAudit } = require('../utils/audit');
const { NotFoundError, ValidationError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { getPolicy, previewPurge, runDataRetention, defaultPolicy } = require('../services/dataRetention');
const { getSecurityReadiness } = require('../utils/securityReadiness');
const privacyController = require('./privacyController');

const BACKUP_PATTERN = /^asset-manager-\d{8}T\d{6}Z-[a-f0-9]{6}\.ambak$/;
const backupDirectory = () => path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));

async function listBackups() {
  const directory = backupDirectory();
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const backups = [];
  for (const entry of entries) {
    if (!entry.isFile() || !BACKUP_PATTERN.test(entry.name)) continue;
    const stats = await fs.stat(path.join(directory, entry.name));
    backups.push({ filename: entry.name, sizeBytes: stats.size, createdAt: stats.mtime.toISOString() });
  }
  return backups.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
}

function resolveBackup(filename) {
  if (!BACKUP_PATTERN.test(filename)) throw new ValidationError('Invalid backup filename');
  return path.join(backupDirectory(), filename);
}

exports.listBackups = asyncHandler(async (req, res) => {
  res.json({ backups: await listBackups() });
});

exports.createBackup = asyncHandler(async (req, res) => {
  await backupDatabase();
  await recordAudit({ req, action: 'backup_create', entityType: 'Backup', entityLabel: 'Encrypted database backup' });
  res.status(201).json({ backups: await listBackups() });
});

exports.verifyBackup = asyncHandler(async (req, res) => {
  const backupPath = resolveBackup(req.body.filename);
  try {
    await fs.access(backupPath);
  } catch {
    throw new NotFoundError('Backup archive not found');
  }
  await testBackupRestore({ ...process.env, BACKUP_FILE: backupPath });
  await recordAudit({ req, action: 'backup_verify', entityType: 'Backup', entityLabel: req.body.filename });
  res.json({ verified: true, filename: req.body.filename });
});

exports.downloadBackup = asyncHandler(async (req, res, next) => {
  const backupPath = resolveBackup(req.params.filename);
  try {
    await fs.access(backupPath);
  } catch {
    throw new NotFoundError('Backup archive not found');
  }
  res.download(backupPath, req.params.filename, (error) => {
    if (error && !res.headersSent) next(error);
  });
});

exports.purgePreview = asyncHandler(async (req, res) => {
  const preview = await previewPurge();
  res.json({ ...preview, destructiveActionAvailable: true, requiredConfirmation: 'PURGE EXPIRED DATA' });
});

exports.getRetentionPolicy = asyncHandler(async (_req, res) => {
  const policy = await getPolicy();
  res.json({ policy, defaults: defaultPolicy });
});

exports.updateRetentionPolicy = asyncHandler(async (req, res) => {
  const policy = await DataRetentionPolicy.findOneAndUpdate(
    { key: 'global' },
    { $set: { ...req.body, updatedBy: req.user._id } },
    { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true },
  );
  await recordAudit({ req, action: 'data_retention_update', entityType: 'DataRetentionPolicy', entityId: policy._id, changes: req.body });
  res.json({ policy });
});

exports.runPurge = asyncHandler(async (req, res) => {
  if (req.body.confirmation !== 'PURGE EXPIRED DATA') throw new ValidationError('Type PURGE EXPIRED DATA to confirm this permanent deletion.');
  const result = await runDataRetention();
  await recordAudit({ req, action: 'data_purge', entityType: 'DataRetentionPolicy', entityLabel: 'Expired records purged', changes: result });
  res.json({ completed: true, result, preview: await previewPurge() });
});

exports.securityReadiness = asyncHandler(async (_req, res) => {
  res.json(getSecurityReadiness());
});

exports.listPrivacyRequests = privacyController.listRequestsForAdmin;
exports.reviewPrivacyRequest = privacyController.reviewRequest;
