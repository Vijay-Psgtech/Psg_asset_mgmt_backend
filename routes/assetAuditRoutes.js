const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { assetAuditCreateSchema, assetAuditScanSchema, assetIdParamSchema } = require('../utils/schemas');
const controller = require('../controllers/assetAuditController');

const router = express.Router();
router.use(requireAuth, requireRole('auditor', 'admin', 'superadmin'));
router.get('/', controller.list);
router.get('/due', controller.due);
router.post('/', validate(assetAuditCreateSchema), controller.create);
router.post('/:id/scans', validate(assetIdParamSchema, 'params'), validate(assetAuditScanSchema), controller.scan);
router.patch('/:id/complete', requireRole('admin', 'superadmin'), validate(assetIdParamSchema, 'params'), controller.complete);

module.exports = router;
