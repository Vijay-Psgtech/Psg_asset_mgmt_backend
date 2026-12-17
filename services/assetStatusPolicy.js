const { ConflictError } = require('../utils/errors');

function assertAvailableStatusIsDeployable(configuration) {
  const configured = configuration?.assetStatusLabels?.find((entry) => entry.status === 'available');
  if (configured?.category && configured.category !== 'deployable') {
    throw new ConflictError('The configured status type does not allow this asset to be checked out');
  }
}

module.exports = { assertAvailableStatusIsDeployable };
