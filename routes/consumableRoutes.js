const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { consumableIssueSchema } = require('../utils/schemas');
const controller = require('../controllers/consumableController');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'superadmin'));

router.get('/', controller.getConsumables);
router.get('/:id', controller.getConsumable);
router.post('/', controller.createConsumable);
router.patch('/:id', controller.updateConsumable);
router.delete('/:id', controller.deleteConsumable);
router.post('/:id/issue', validate(consumableIssueSchema), controller.issueConsumable);

module.exports = router;