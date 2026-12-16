const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { institutionConfigurationSchema } = require('../utils/schemas');
const controller = require('../controllers/setupController');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'superadmin'));
router.get('/', controller.get);
router.patch('/', validate(institutionConfigurationSchema), controller.update);
module.exports = router;
