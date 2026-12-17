const Endpoint = require('../models/Endpoint');
const Institution = require('../models/Institution');
const { scopeInstitution } = require('../utils/institutionScope');
const { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } = require('../utils/errors');
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../utils/audit');
const { issueCredential } = require('../middleware/verifySignedIntegration');

exports.list = asyncHandler(async (req, res) => {
  const query = scopeInstitution(req, {});
  if (req.query.patchStatus && req.query.patchStatus !== 'all') query.patchStatus = req.query.patchStatus;
  if (req.query.search) {
    query.$or = [
      { hostname: { $regex: req.query.search, $options: 'i' } },
      { serialNumber: { $regex: req.query.search, $options: 'i' } },
      { operatingSystem: { $regex: req.query.search, $options: 'i' } },
    ];
  }
  const records = await Endpoint.find(query).select('+collectorCredentialHash').sort({ hostname: 1 }).limit(500).lean();
  const data = records.map(({ collectorCredentialHash, ...record }) => ({
    ...record,
    collectorEnabled: Boolean(collectorCredentialHash),
  }));
  res.json({ data, source: 'manual_import_or_signed_collector' });
});

exports.import = asyncHandler(async (req, res) => {
  const scope = scopeInstitution(req, {});
  const institution = scope.institution || req.body.institutionId;
  if (!institution) throw new ForbiddenError('Select an institution before importing endpoint records');
  const records = req.body.records;
  const normalizedRecords = records.map((record) => ({
    ...record,
    serialNumber: record.serialNumber.trim().toUpperCase(),
  }));
  const serials = normalizedRecords.map((record) => record.serialNumber.toLowerCase());
  if (new Set(serials).size !== serials.length) throw new ConflictError('Endpoint import contains duplicate serial numbers');
  const existing = await Endpoint.find({ institution, serialNumber: { $in: normalizedRecords.map((record) => record.serialNumber) } })
    .select('serialNumber').lean();
  if (existing.length) throw new ConflictError(`Endpoint serial numbers already exist: ${existing.map((item) => item.serialNumber).join(', ')}`);
  const docs = normalizedRecords.map((record) => ({
    ...record,
    lastSeenAt: record.lastSeenAt || undefined,
    institution,
    importedBy: req.user._id,
    source: 'manual_import',
  }));
  const imported = await Endpoint.insertMany(docs, { ordered: true });
  await recordAudit({
    req,
    action: 'import',
    entityType: 'Endpoint',
    entityLabel: `${imported.length} endpoint records`,
    changes: { imported: imported.length },
  });
  res.status(201).json({ imported: imported.length, records: imported, source: 'manual_import' });
});

exports.issueCollectorCredential = asyncHandler(async (req, res) => {
  const institution = scopeInstitution(req, {}).institution;
  const endpoint = await Endpoint.findOne({ _id: req.params.id, institution }).select('_id');
  if (!endpoint) throw new NotFoundError('Endpoint not found');
  const credential = issueCredential('ENDPOINT_COLLECTOR_SIGNING_SECRET');
  endpoint.collectorCredentialHash = credential.credentialIdHash;
  endpoint.lastCollectorRequestAt = null;
  await endpoint.save();
  res.status(201).json({
    credentialId: credential.credentialId,
    credentialSecret: credential.credentialSecret,
    signature: 'HMAC-SHA256 over "<timestamp>.<exact request body bytes>"',
    headers: ['X-Credential-Id', 'X-Timestamp', 'X-Signature'],
  });
});

exports.revokeCollectorCredential = asyncHandler(async (req, res) => {
  const institution = scopeInstitution(req, {}).institution;
  const endpoint = await Endpoint.findOneAndUpdate(
    { _id: req.params.id, institution },
    { $set: { collectorCredentialHash: null, lastCollectorRequestAt: null } },
    { returnDocument: 'after' },
  ).select('_id');
  if (!endpoint) throw new NotFoundError('Endpoint not found');
  res.status(204).send();
});

exports.collectSnapshot = asyncHandler(async (req, res) => {
  const endpoint = await Endpoint.findOne({ collectorCredentialHash: req.integrationCredentialIdHash })
    .select('+collectorCredentialHash +lastCollectorRequestAt serialNumber institution');
  if (!endpoint) throw new UnauthorizedError('Collector credential has been revoked or is unknown');
  const institution = await Institution.findById(endpoint.institution).select('status disabledModules').lean();
  if (!institution || institution.status !== 'active' || institution.disabledModules?.includes('endpoint-inventory')) {
    throw new ForbiddenError('Endpoint inventory is not enabled for this institution');
  }
  if (endpoint.serialNumber.trim().toLowerCase() !== req.body.serialNumber.trim().toLowerCase()) {
    throw new ForbiddenError('Snapshot serial number does not match the enrolled endpoint');
  }
  if (endpoint.lastCollectorRequestAt && endpoint.lastCollectorRequestAt >= req.integrationTimestamp) {
    throw new ConflictError('This signed snapshot has already been processed');
  }

  const updates = {
    lastSeenAt: new Date(),
    lastCollectorRequestAt: req.integrationTimestamp,
    source: 'collector',
  };
  for (const field of ['hostname', 'serialNumber', 'manufacturer', 'model', 'operatingSystem', 'osVersion', 'patchLevel', 'patchStatus', 'software']) {
    if (req.body[field] !== undefined) {
      updates[field] = field === 'serialNumber' ? req.body[field].trim().toUpperCase() : req.body[field];
    }
  }
  const saved = await Endpoint.findOneAndUpdate(
    {
      _id: endpoint._id,
      collectorCredentialHash: req.integrationCredentialIdHash,
      $or: [
        { lastCollectorRequestAt: null },
        { lastCollectorRequestAt: { $lt: req.integrationTimestamp } },
      ],
    },
    { $set: updates },
    { returnDocument: 'after', runValidators: true },
  );
  if (!saved) throw new ConflictError('A newer signed snapshot was already processed');
  res.json({ endpoint: saved, receivedAt: saved.lastSeenAt, source: 'collector' });
});
