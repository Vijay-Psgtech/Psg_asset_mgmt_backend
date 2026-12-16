const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const AssetDisposal = require('../models/AssetDisposal');
const DepreciationEntry = require('../models/DepreciationEntry');
const { ConflictError, NotFoundError, ValidationError } = require('../utils/errors');

const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

async function inTransaction(operation) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await operation(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function postDepreciation({
  assetId,
  institution,
  year,
  method,
  salvageValue,
  usefulLifeYears,
  rate,
  postedBy,
}) {
  return inTransaction(async (session) => {
    const asset = await Asset.findOne({ _id: assetId, institution }).session(session);
    if (!asset) throw new NotFoundError('Asset not found');
    if (asset.status === 'disposed') throw new ConflictError('Disposed assets cannot be depreciated');
    if (!Number.isFinite(asset.purchaseCost)) throw new ValidationError('Asset purchase cost is required for depreciation');
    if (salvageValue > asset.purchaseCost) {
      throw new ValidationError('Salvage value cannot exceed purchase cost');
    }

    if (method === 'straight_line' && (!Number.isInteger(usefulLifeYears) || usefulLifeYears < 1)) {
      throw new ValidationError('A positive useful life is required for straight-line depreciation');
    }
    if (method === 'declining_balance' && (!Number.isFinite(rate) || rate <= 0 || rate > 1)) {
      throw new ValidationError('Declining-balance rate must be greater than 0 and no greater than 1');
    }
    if (asset.purchaseDate && year < asset.purchaseDate.getFullYear()) {
      throw new ValidationError('Depreciation year cannot precede the purchase year');
    }

    const existing = await DepreciationEntry.findOne({ asset: asset._id, year }).session(session);
    if (existing) throw new ConflictError('Depreciation has already been posted for this asset and year');
    const previous = await DepreciationEntry.findOne({ asset: asset._id, year: { $lt: year } })
      .sort({ year: -1 })
      .session(session);
    const openingBookValue = previous ? previous.closingBookValue : asset.purchaseCost;
    if (openingBookValue < salvageValue) {
      throw new ValidationError('Salvage value cannot exceed the current book value');
    }

    const unroundedAmount = method === 'straight_line'
      ? (asset.purchaseCost - salvageValue) / usefulLifeYears
      : openingBookValue * rate;
    const depreciationAmount = roundMoney(
      Math.min(Math.max(0, openingBookValue - salvageValue), unroundedAmount)
    );
    const closingBookValue = roundMoney(Math.max(salvageValue, openingBookValue - depreciationAmount));

    const [entry] = await DepreciationEntry.create([{
      institution,
      asset: asset._id,
      year,
      method,
      salvageValue,
      usefulLifeYears: method === 'straight_line' ? usefulLifeYears : undefined,
      rate: method === 'declining_balance' ? rate : undefined,
      openingBookValue: roundMoney(openingBookValue),
      depreciationAmount,
      closingBookValue,
      postedBy,
    }], { session });
    return entry;
  });
}

async function listDepreciation({ assetId, institution }) {
  return DepreciationEntry.find({ asset: assetId, institution }).sort({ year: 1 });
}

async function disposeAsset({ assetId, institution, proceeds, disposedAt = new Date(), disposedBy }) {
  return inTransaction(async (session) => {
    const asset = await Asset.findOne({ _id: assetId, institution }).session(session);
    if (!asset) throw new NotFoundError('Asset not found');
    if (asset.status === 'disposed') throw new ConflictError('Asset has already been disposed');
    if (asset.status === 'assigned') throw new ConflictError('Assigned assets must be returned before disposal');
    if (!Number.isFinite(asset.purchaseCost)) throw new ValidationError('Asset purchase cost is required for disposal');

    const disposedDate = new Date(disposedAt);
    const latestEntry = await DepreciationEntry.findOne({
      asset: asset._id,
      year: { $lte: disposedDate.getFullYear() },
    }).sort({ year: -1 }).session(session);
    const bookValue = roundMoney(latestEntry ? latestEntry.closingBookValue : asset.purchaseCost);
    const disposal = await AssetDisposal.create([{
      institution,
      asset: asset._id,
      disposedBy,
      disposedAt: disposedDate,
      proceeds: roundMoney(proceeds),
      bookValue,
      gainLoss: roundMoney(proceeds - bookValue),
    }], { session });

    asset.status = 'disposed';
    asset.disposedAt = disposedDate;
    await asset.save({ session });
    return disposal[0];
  });
}

module.exports = { postDepreciation, listDepreciation, disposeAsset, roundMoney };
