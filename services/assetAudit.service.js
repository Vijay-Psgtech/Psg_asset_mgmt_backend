const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const AssetAudit = require('../models/AssetAudit');
const Institution = require('../models/Institution');
const { ConflictError, ForbiddenError, NotFoundError } = require('../utils/errors');

const DEFAULT_AUDIT_INTERVAL_DAYS = 90;

async function getDueAssets({ institution }) {
  if (!institution) throw new ForbiddenError('Select an institution to access asset audits');
  const institutionRecord = await Institution.findById(institution)
    .select('configuration.auditIntervalDays')
    .lean();
  if (!institutionRecord) throw new NotFoundError('Institution not found');

  const intervalDays = institutionRecord.configuration?.auditIntervalDays || DEFAULT_AUDIT_INTERVAL_DAYS;
  const now = new Date();
  const dueBefore = new Date(now.getTime() - intervalDays * 24 * 60 * 60 * 1000);
  const assets = await Asset.find({
    institution,
    status: { $nin: ['archived', 'deleted', 'disposed'] },
    deletedAt: null,
    $or: [
      { nextAuditAt: { $lte: now } },
      { nextAuditAt: null, lastAuditedAt: { $lte: dueBefore } },
      { nextAuditAt: null, lastAuditedAt: null, createdAt: { $lte: dueBefore } },
    ],
  })
    .select('assetTag name category status location nextAuditAt lastAuditedAt createdAt')
    .sort({ nextAuditAt: 1, lastAuditedAt: 1, createdAt: 1 })
    .lean();

  const intervalMilliseconds = intervalDays * 24 * 60 * 60 * 1000;
  const items = assets.map((asset) => ({
    ...asset,
    auditDueAt: asset.nextAuditAt
      || new Date(new Date(asset.lastAuditedAt || asset.createdAt).getTime() + intervalMilliseconds),
  }));
  return { items, intervalDays };
}

async function createAudit({ institution, title, createdBy, assetIds }) {
  if (assetIds?.length) {
    const assets = await Asset.find({  
      _id: { $in: assetIds },    
      institution,
      status: { $nin: ['archived', 'deleted', 'disposed'] },
      deletedAt: null,
    }).select('_id').lean();
    if (assets.length !== new Set(assetIds.map((id) => id.toString())).size) {
      throw new NotFoundError('One or more selected assets are unavailable');
    }
  }
  return AssetAudit.create({ institution, title, createdBy, assets: assetIds || [] });
}

async function recordScan({ auditId, institution, assetId, result, comment, scannedBy }) {
  const session = await mongoose.startSession();
  try {
    let response;
    await session.withTransaction(async () => {
      const audit = await AssetAudit.findOne({ _id: auditId, institution }).session(session);
      if (!audit) throw new NotFoundError('Asset audit not found');
      if (audit.status !== 'open') throw new ConflictError('This asset audit is complete');
      if (audit.assets.length && !audit.assets.some((id) => id.toString() === assetId.toString())) {
        throw new ConflictError('This asset is not part of the selected audit');
      }

      const asset = await Asset.findOne({ _id: assetId, institution }).session(session);
      if (!asset) throw new NotFoundError('Asset not found');
      if (['archived', 'deleted', 'disposed'].includes(asset.status) || asset.deletedAt) {
        throw new ConflictError('Archived or deleted assets cannot be audited');
      }

      const alreadyScanned = audit.scans.some(
        (scan) => scan.asset.toString() === asset._id.toString() && !scan.duplicate
      );
      const scan = {
        asset: asset._id,
        result,
        duplicate: alreadyScanned,
        comment: comment || '',
        scannedBy,
        scannedAt: new Date(),
      };
      audit.scans.push(scan);

      if (!alreadyScanned) {
        if (result === 'missing') asset.status = 'lost';
        if (result === 'damaged') asset.status = 'in_maintenance';
        if (result !== 'found') await asset.save({ session });
      }
      await audit.save({ session });
      response = { audit, scan: audit.scans[audit.scans.length - 1], asset };
    });
    return response;
  } finally {
    await session.endSession();
  }
}

async function completeAudit({ auditId, institution }) {
  const session = await mongoose.startSession();
  try {
    let completedAudit;
    await session.withTransaction(async () => {
      const audit = await AssetAudit.findOne({ _id: auditId, institution }).session(session);
      if (!audit) throw new NotFoundError('Asset audit not found');
      if (audit.status !== 'open') throw new ConflictError('This asset audit is already complete');
      const assetIds = audit.assets.length
        ? audit.assets.map((id) => id.toString())
        : [...new Set(audit.scans.filter((scan) => !scan.duplicate).map((scan) => scan.asset.toString()))];
      if (!assetIds.length) throw new ConflictError('An audit must include at least one scanned asset');
      const scannedIds = new Set(audit.scans.filter((scan) => !scan.duplicate).map((scan) => scan.asset.toString()));
      if (assetIds.some((id) => !scannedIds.has(id))) {
        throw new ConflictError('Scan every selected asset before completing the audit');
      }

      const completedAt = new Date();
      await Asset.updateMany(
        { _id: { $in: assetIds }, institution },
        { $set: { lastAuditedAt: completedAt, nextAuditAt: null } },
        { session },
      );
      audit.status = 'completed';
      audit.completedAt = completedAt;
      await audit.save({ session });
      completedAudit = audit;
    });
    return completedAudit;
  } finally {
    await session.endSession();
  }
}

async function listAudits({ institution }) {
  return AssetAudit.find({ institution })
    .populate('assets', 'name assetTag category status')
    .populate('scans.asset', 'name assetTag category status')
    .sort({ createdAt: -1 });
}

module.exports = { getDueAssets, createAudit, recordScan, completeAudit, listAudits };
