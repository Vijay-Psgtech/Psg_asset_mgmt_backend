const express = require('express');
const validate = require('../middleware/validate');
const { requireAuth, requireRole, requirePermission } = require('../middleware/auth');
const { requireAssetInventoryRead } = require('../middleware/assetReadAccess');
const {
  assetIdParamSchema,
  assetTagParamSchema,
  assetListQuerySchema,
  warrantyReminderQuerySchema,
  createAssetSchema,
  updateAssetSchema,
  depreciationPostSchema,
  assetDisposalSchema,
} = require('../utils/schemas');
const assetController = require('../controllers/assetController');
const assetFinanceController = require('../controllers/assetFinanceController');
const documentRoutes = require('./documentRoutes');

const router = express.Router();

router.use(requireAuth);

router.get('/configuration', assetController.getConfiguration);
router.get('/', requireAssetInventoryRead(), validate(assetListQuerySchema, 'query'), assetController.list);
router.get('/warranty-reminders', requireRole('admin', 'superadmin'), validate(warrantyReminderQuerySchema, 'query'), assetController.warrantyReminders);
router.get('/tag/:tag', requireAssetInventoryRead(), validate(assetTagParamSchema, 'params'), assetController.getByTag);
router.post('/:id/restore', requirePermission('assets.archive', ['admin']), validate(assetIdParamSchema, 'params'), assetController.restore);
router.post('/:id/archive', requirePermission('assets.archive', ['admin']), validate(assetIdParamSchema, 'params'), assetController.archive);
router.post('/:id/unarchive', requirePermission('assets.archive', ['admin']), validate(assetIdParamSchema, 'params'), assetController.unarchive);
router.get('/:id/depreciation', requireRole('asset_manager', 'admin', 'superadmin'), validate(assetIdParamSchema, 'params'), assetFinanceController.listDepreciation);
router.post('/:id/depreciation', requireRole('asset_manager', 'admin', 'superadmin'), validate(assetIdParamSchema, 'params'), validate(depreciationPostSchema), assetFinanceController.postDepreciation);
router.post('/:id/disposal', requireRole('admin', 'superadmin'), validate(assetIdParamSchema, 'params'), validate(assetDisposalSchema), assetFinanceController.dispose);
router.get('/:id', validate(assetIdParamSchema, 'params'), requireAssetInventoryRead({ allowAssignedAsset: true }), assetController.getById);
router.post('/', requirePermission('assets.create', ['admin']), validate(createAssetSchema), assetController.create);
router.put('/:id', requirePermission('assets.update', ['admin']), validate(assetIdParamSchema, 'params'), validate(updateAssetSchema), assetController.update);
router.delete('/:id', requirePermission('assets.delete', ['admin']), validate(assetIdParamSchema, 'params'), assetController.remove);
router.post('/:id/qrcode', requirePermission('assets.update', ['admin']), validate(assetIdParamSchema, 'params'), assetController.regenerateQr);

// Document vault: /api/assets/:id/documents
router.use('/:id/documents', documentRoutes);

module.exports = router;
