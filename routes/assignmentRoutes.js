const express = require('express');
const router = express.Router();
const {
  getMyDashboard,
  getUnacceptedAssignments,
  acceptAssignment,
  getAssignments,
  getAssignment,
  checkoutAsset,
  checkinAsset,
  transferAsset,
  deleteAssignment,
  bulkCheckoutAssets,
} = require('../controllers/assignmentController');
const { bulkCheckoutSchema, assetIdParamSchema } = require('../utils/schemas');
const validate = require('../middleware/validate');

const { requireAuth, requireRole } = require('../middleware/auth');

router.use(requireAuth);

router.get('/my-dashboard', getMyDashboard);
router.patch('/:id/accept', validate(assetIdParamSchema, 'params'), acceptAssignment);
router.use(requireRole('admin', 'superadmin', 'asset_manager'));
router.get('/unaccepted', getUnacceptedAssignments);
router.get('/', getAssignments);
router.get('/:id', getAssignment);
router.post('/checkout', checkoutAsset);
router.post('/bulk-checkout', validate(bulkCheckoutSchema), bulkCheckoutAssets);
router.patch('/:id/checkin', checkinAsset);
router.patch('/:id/transfer', transferAsset);
router.delete('/:id', deleteAssignment);

module.exports = router;