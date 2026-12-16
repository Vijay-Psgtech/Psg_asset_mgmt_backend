const asyncHandler = require('../utils/asyncHandler');
const { scopeInstitution } = require('../utils/institutionScope');
const { recordAudit } = require('../utils/audit');
const assetAuditService = require('../services/assetAudit.service');
const { ForbiddenError } = require('../utils/errors');

const institutionFor = (req) => {
  const institution = scopeInstitution(req, {}).institution;
  if (!institution) throw new ForbiddenError('Select an institution to access asset audits');
  return institution;
};

exports.create = asyncHandler(async (req, res) => {
  const audit = await assetAuditService.createAudit({
    institution: institutionFor(req),
    title: req.body.title,
    assetIds: req.body.assetIds,
    createdBy: req.user._id,
  });
  await recordAudit({
    req,
    action: 'create',
    entityType: 'AssetAudit',
    entityId: audit._id,
    entityLabel: audit.title,
  });
  res.status(201).json(audit);
});

exports.due = asyncHandler(async (req, res) => {
  const result = await assetAuditService.getDueAssets({ institution: institutionFor(req) });
  res.json(result);
});

exports.list = asyncHandler(async (req, res) => {
  const data = await assetAuditService.listAudits({ institution: institutionFor(req) });
  res.json({ data });
});

exports.scan = asyncHandler(async (req, res) => {
  const result = await assetAuditService.recordScan({
    auditId: req.params.id,
    institution: institutionFor(req),
    assetId: req.body.assetId,
    result: req.body.result,
    comment: req.body.comment,
    scannedBy: req.user._id,
  });
  await recordAudit({
    req,
    action: 'audit_scan',
    entityType: 'Asset',
    entityId: result.asset._id,
    entityLabel: result.asset.assetTag,
    changes: { result: result.scan.result, duplicate: result.scan.duplicate },
  });
  res.json(result);
});

exports.complete = asyncHandler(async (req, res) => {
  const audit = await assetAuditService.completeAudit({
    auditId: req.params.id,
    institution: institutionFor(req),
  });
  res.json(audit);
});
