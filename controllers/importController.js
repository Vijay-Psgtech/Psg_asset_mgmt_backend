const QRCode = require('qrcode');
const Asset = require('../models/Asset');
const Institution = require('../models/Institution');
const { getNextAssetTagDetails } = require('../utils/assetTag');
const { CATEGORIES, STATUSES } = require('../models/Asset');
const { ValidationError, ConflictError, ForbiddenError } = require('../utils/errors');
const { scopeInstitution } = require('../utils/institutionScope');

const IMPORTABLE_FIELDS = [
  'assetTag',
  'name',
  'category',
  'brand',
  'model',
  'serialNumber',
  'status',
  'purchaseDate',
  'purchaseCost',
  'vendor',
  'warrantyExpiry',
  'location',
  'notes',
];

exports.importAssets = async (req, res, next) => {
  let importStage = 'validate_batch';
  let recordNumber;
  try {
    const body = req.body || {};
    const records = Array.isArray(body) ? body : body.assets;
    if (!Array.isArray(records) || !records.length) {
      throw new ValidationError('assets must be a non-empty array');
    }
    if (records.length > 500) {
      throw new ValidationError('Import is limited to 500 assets per request');
    }
    const tenantFilter = scopeInstitution(req, {});
    const institutionId = tenantFilter.institution || body.institutionId;
    if (!institutionId) throw new ForbiddenError('Select an institution before importing assets');

    const institution = await Institution.findById(institutionId).select('configuration.assetCategories');
    if (!institution) throw new ValidationError('Institution not found');
    const configuredCategories = institution.configuration?.assetCategories?.length
      ? [...institution.configuration.assetCategories] : [...CATEGORIES];
    const categoryLookup = new Map(configuredCategories.map((category) => [category.toLocaleLowerCase('en-US'), category]));
    const newCategories = [];
    const preparedRecords = [];
    const requestedTags = new Set();
    for (const [index, record] of records.entries()) {
      recordNumber = index + 1;
      if (
        !record
        || typeof record !== 'object'
        || Array.isArray(record)
        || typeof record.name !== 'string'
        || !record.name.trim()
        || typeof record.category !== 'string'
        || !record.category.trim()
      ) {
        throw new ValidationError('Each asset requires a name and valid category');
      }
      if (record.status && !STATUSES.includes(record.status)) {
        throw new ValidationError(`Invalid asset status: ${record.status}`);
      }
      const categoryKey = record.category.trim().toLocaleLowerCase('en-US');
      if (!categoryLookup.has(categoryKey)) {
        categoryLookup.set(categoryKey, record.category.trim());
        configuredCategories.push(record.category.trim());
        newCategories.push(record.category.trim());
      }
      const importedFields = Object.fromEntries(IMPORTABLE_FIELDS
        .filter((field) => record[field] !== undefined)
        .map((field) => [field, record[field]]));
      importedFields.category = categoryLookup.get(categoryKey);
      if (importedFields.assetTag) {
        if (typeof importedFields.assetTag !== 'string' || !importedFields.assetTag.trim()) {
          throw new ValidationError('Asset tags must be non-empty strings');
        }
        importedFields.assetTag = importedFields.assetTag.trim();
        if (requestedTags.has(importedFields.assetTag)) {
          throw new ConflictError(`Duplicate asset tag in import: ${importedFields.assetTag}`);
        }
        requestedTags.add(importedFields.assetTag);
      }
      const validationAsset = new Asset({
        ...importedFields,
        institution: institutionId,
        assetTag: importedFields.assetTag || 'AST-000001',
        createdBy: req.user._id,
      });
      await validationAsset.validate();
      preparedRecords.push(importedFields);
    }
    if (configuredCategories.length > 100) {
      throw new ValidationError('An institution can have at most 100 inventory categories');
    }

    importStage = 'allocate_asset_tags';
    const tagSequence = await getNextAssetTagDetails({ institutionId });
    if (!Number.isSafeInteger(tagSequence.nextNumber) || tagSequence.nextNumber < 1) {
      throw new Error('Could not allocate a valid asset tag sequence');
    }

    let nextGeneratedNumber = tagSequence.nextNumber;
    for (const importedFields of preparedRecords) {
      if (importedFields.assetTag) continue;
      let candidate;
      do {
        candidate = `${tagSequence.prefix}${String(nextGeneratedNumber).padStart(tagSequence.digits, '0')}`;
        nextGeneratedNumber += 1;
      } while (requestedTags.has(candidate));
      requestedTags.add(candidate);
      importedFields.assetTag = candidate;
    }

    if (requestedTags.size) {
      importStage = 'check_asset_tag_conflicts';
      const existingAssets = await Asset.find({
        institution: institutionId,
        assetTag: { $in: [...requestedTags] },
      }).select('assetTag').lean();
      if (existingAssets.length) {
        const duplicates = existingAssets.map((asset) => asset.assetTag);
        throw new ConflictError(`Asset tags already exist for this institution: ${duplicates.join(', ')}`);
      }
    }

    if (newCategories.length) {
      await Institution.updateOne(
        { _id: institutionId },
        { $set: { 'configuration.assetCategories': configuredCategories } },
        { runValidators: true },
      );
    }

    const assets = [];
    importStage = 'persist_assets';
    for (const [index, importedFields] of preparedRecords.entries()) {
      recordNumber = index + 1;
      importStage = 'prepare_asset';
      const assetTag = importedFields.assetTag;
      const asset = new Asset({ ...importedFields, institution: institutionId, assetTag, createdBy: req.user._id });
      importStage = 'generate_qr_code';
      asset.qrCode = await QRCode.toDataURL(JSON.stringify({ assetTag, id: asset._id.toString() }), { margin: 1, width: 300 });
      importStage = 'save_asset';
      await asset.save();
      assets.push(asset);
    }
    importStage = 'respond';
    res.status(201).json({ imported: assets.length, assets });
  } catch (error) {
    error.diagnosticContext = {
      operation: 'asset_import',
      stage: importStage,
      ...(recordNumber ? { recordNumber } : {}),
    };
    if (error.name === 'ValidationError') {
      const details = Object.values(error.errors || {}).map(({ path: field, message }) => ({ path: field, message }));
      return next(new ValidationError('Imported asset data failed validation', details));
    }
    if (error.name === 'CastError') {
      return next(new ValidationError(`Invalid value for ${error.path}`, [{ path: error.path, message: error.message }]));
    }
    if (error.code === 11000) {
      return next(new ConflictError('An asset tag already exists for this institution. Check the import and try again.'));
    }
    return next(error);
  }
};
