const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { vendorSchema, vendorUpdateSchema } = require('../utils/schemas');
const controller = require('../controllers/vendorController');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'superadmin'));
router.get('/', controller.list);
router.post('/', validate(vendorSchema), controller.create);
router.patch('/:id', validate(vendorUpdateSchema), controller.update);
router.delete('/:id', controller.remove);
module.exports = router;
