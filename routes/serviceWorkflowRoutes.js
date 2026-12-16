const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { serviceWorkflowCreateSchema, serviceWorkflowUpdateSchema, assetIdParamSchema } = require('../utils/schemas');
const controller = require('../controllers/serviceWorkflowController');

function createServiceWorkflowRoutes(workflowType) {
  const router = express.Router();
  router.use(requireAuth);
  router.get('/', controller.list(workflowType));
  const createRoles = workflowType === 'changes'
    ? ['asset_user', 'service_technician', 'admin', 'superadmin']
    : ['service_technician', 'admin', 'superadmin'];
  router.post('/', requireRole(...createRoles), validate(serviceWorkflowCreateSchema), controller.create(workflowType));
  if (workflowType === 'deployment-tracking') {
    router.post('/:id/callback-credential', requireRole('admin', 'superadmin'), validate(assetIdParamSchema, 'params'), controller.issueDeploymentCallback);
  }
  router.patch('/:id', requireRole('service_technician', 'admin', 'superadmin'), validate(assetIdParamSchema, 'params'), validate(serviceWorkflowUpdateSchema), controller.update(workflowType));
  return router;
}

module.exports = createServiceWorkflowRoutes;
