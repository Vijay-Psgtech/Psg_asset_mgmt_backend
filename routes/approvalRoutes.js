const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { approvalRequestSchema, approvalReviewSchema } = require('../utils/schemas');
const controller = require('../controllers/approvalController');

const router = express.Router();
router.use(requireAuth);
router.get('/', controller.list);
router.post('/', validate(approvalRequestSchema), controller.create);
router.patch('/:id/review', requireRole('admin', 'superadmin'), validate(approvalReviewSchema), controller.review);
module.exports = router;
