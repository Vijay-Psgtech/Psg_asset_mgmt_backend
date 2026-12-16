const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const controller = require('../controllers/endpointController');
const validate = require('../middleware/validate');
const { endpointImportSchema } = require('../utils/schemas');
const { assetIdParamSchema } = require('../utils/schemas');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'superadmin'));
router.get('/', controller.list);
router.post('/:id/collector-credential', validate(assetIdParamSchema, 'params'), controller.issueCollectorCredential);
router.delete('/:id/collector-credential', validate(assetIdParamSchema, 'params'), controller.revokeCollectorCredential);
router.post('/import', validate(endpointImportSchema), controller.import);
module.exports = router;
