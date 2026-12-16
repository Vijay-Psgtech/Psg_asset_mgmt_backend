const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { assetIdParamSchema, workflowRequestCreateSchema, workflowRequestRejectionSchema } = require('../utils/schemas');
const controller = require('../controllers/requestController');

const router = express.Router();
router.use(requireAuth);
router.get('/mine', requireRole('employee'), controller.listMine);
router.get('/', requireRole('department_head', 'asset_manager', 'admin'), controller.list);
router.post('/', requireRole('employee'), validate(workflowRequestCreateSchema), controller.create);
router.patch('/:id/submit', requireRole('employee'), validate(assetIdParamSchema, 'params'), controller.submit);
router.patch('/:id/approve', requireRole('department_head', 'asset_manager'), validate(assetIdParamSchema, 'params'), controller.approve);
router.patch('/:id/reject', requireRole('department_head', 'asset_manager'), validate(assetIdParamSchema, 'params'), validate(workflowRequestRejectionSchema), controller.reject);
router.patch('/:id/fulfill', requireRole('admin'), validate(assetIdParamSchema, 'params'), controller.fulfill);

module.exports = router;
