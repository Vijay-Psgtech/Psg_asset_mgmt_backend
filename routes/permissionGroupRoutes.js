const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { assetIdParamSchema, permissionGroupSchema, permissionGroupUpdateSchema } = require('../utils/schemas');
const controller = require('../controllers/permissionGroupController');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'superadmin'));
router.get('/', controller.list);
router.post('/', validate(permissionGroupSchema), controller.create);
router.patch('/:id', validate(assetIdParamSchema, 'params'), validate(permissionGroupUpdateSchema), controller.update);
router.delete('/:id', validate(assetIdParamSchema, 'params'), controller.remove);

module.exports = router;
