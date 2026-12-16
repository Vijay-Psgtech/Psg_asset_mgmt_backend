const asyncHandler = require('../utils/asyncHandler');
const { scopeInstitution } = require('../utils/institutionScope');
const { recordAudit } = require('../utils/audit');
const financeService = require('../services/assetFinance.service');

const institutionFor = (req) => scopeInstitution(req, {}).institution;

exports.listDepreciation = asyncHandler(async (req, res) => {
  const data = await financeService.listDepreciation({
    assetId: req.params.id,
    institution: institutionFor(req),
  });
  res.json({ data });
});

exports.postDepreciation = asyncHandler(async (req, res) => {
  const entry = await financeService.postDepreciation({
    assetId: req.params.id,
    institution: institutionFor(req),
    ...req.body,
    postedBy: req.user._id,
  });
  await recordAudit({
    req,
    action: 'depreciation_post',
    entityType: 'Asset',
    entityId: entry.asset,
    entityLabel: String(entry.year),
    changes: { depreciationAmount: entry.depreciationAmount, closingBookValue: entry.closingBookValue },
  });
  res.status(201).json(entry);
});

exports.dispose = asyncHandler(async (req, res) => {
  const disposal = await financeService.disposeAsset({
    assetId: req.params.id,
    institution: institutionFor(req),
    ...req.body,
    disposedBy: req.user._id,
  });
  await recordAudit({
    req,
    action: 'dispose',
    entityType: 'Asset',
    entityId: disposal.asset,
    entityLabel: String(disposal._id),
    changes: { proceeds: disposal.proceeds, bookValue: disposal.bookValue, gainLoss: disposal.gainLoss },
  });
  res.status(201).json(disposal);
});
