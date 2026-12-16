const express = require('express');
const validate = require('../middleware/validate');
const { verifySignedIntegration } = require('../middleware/verifySignedIntegration');
const { deploymentCallbackSchema } = require('../utils/schemas');
const controller = require('../controllers/serviceWorkflowController');

const router = express.Router();
router.post(
  '/status',
  verifySignedIntegration('DEPLOYMENT_CALLBACK_SIGNING_SECRET'),
  validate(deploymentCallbackSchema),
  controller.updateDeploymentStatusCallback,
);

module.exports = router;
