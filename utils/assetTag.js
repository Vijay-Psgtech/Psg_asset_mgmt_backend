const Asset = require('../models/Asset');
const mongoose = require('mongoose');

/**
 * Generates the next sequential asset tag, e.g. AST-000001, AST-000002 ...
 * Looks at the highest existing numeric suffix within the current institution.
 */
async function getNextAssetTagDetails({ institutionId } = {}) {
  const Institution = require('../models/Institution');
  const institution = institutionId
    ? await Institution.findById(institutionId).select('configuration.assetTag').lean()
    : null;
  const tagConfig = institution?.configuration?.assetTag || {};
  const prefix = tagConfig.prefix || 'AST-';
  const digits = tagConfig.digits || 6;
  const expression = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`);
  const filter = { assetTag: expression };
  if (institutionId) {
    filter.institution = mongoose.isObjectIdOrHexString(institutionId)
      ? new mongoose.Types.ObjectId(institutionId)
      : institutionId;
  }

  const [last] = await Asset.aggregate([
    { $match: filter },
    {
      $project: {
        numericSuffix: {
          $convert: {
            input: {
              $substrCP: [
                '$assetTag',
                prefix.length,
                { $subtract: [{ $strLenCP: '$assetTag' }, prefix.length] },
              ],
            },
            to: 'long',
            onError: 0,
            onNull: 0,
          },
        },
      },
    },
    { $sort: { numericSuffix: -1 } },
    { $limit: 1 },
  ]);
  const nextNum = Math.max((last?.numericSuffix || 0) + 1, tagConfig.nextNumber || 1);
  return {
    prefix,
    digits,
    nextNumber: nextNum,
    tag: `${prefix}${String(nextNum).padStart(digits, '0')}`,
  };
}

async function nextAssetTag(options = {}) {
  const { tag } = await getNextAssetTagDetails(options);
  return tag;
}

module.exports = { nextAssetTag, getNextAssetTagDetails };
