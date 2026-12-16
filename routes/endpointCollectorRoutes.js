const express = require('express');
const validate = require('../middleware/validate');
const { verifySignedIntegration } = require('../middleware/verifySignedIntegration');
const { endpointCollectorSnapshotSchema } = require('../utils/schemas');
const controller = require('../controllers/endpointController');

const router = express.Router();
router.post(
  '/snapshot',
  verifySignedIntegration('ENDPOINT_COLLECTOR_SIGNING_SECRET'),
  validate(endpointCollectorSnapshotSchema),
  controller.collectSnapshot,
);

module.exports = router;
