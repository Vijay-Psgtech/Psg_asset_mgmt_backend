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

const { requireAuth, requirePermission } = require('../middleware/auth');

router.use(requireAuth);

router.get('/my-dashboard', getMyDashboard);
router.patch('/:id/accept', validate(assetIdParamSchema, 'params'), acceptAssignment);
const allocationRoles = ['admin', 'asset_manager'];
router.get('/unaccepted', requirePermission('assignments.read', allocationRoles), getUnacceptedAssignments);
router.get('/', requirePermission('assignments.read', allocationRoles), getAssignments);
router.get('/:id', requirePermission('assignments.read', allocationRoles), getAssignment);
router.post('/checkout', requirePermission('assignments.checkout', allocationRoles), checkoutAsset);
router.post('/bulk-checkout', requirePermission('assignments.checkout', allocationRoles), validate(bulkCheckoutSchema), bulkCheckoutAssets);
router.patch('/:id/checkin', requirePermission('assignments.checkin', allocationRoles), checkinAsset);
router.patch('/:id/transfer', requirePermission('assignments.transfer', allocationRoles), transferAsset);
router.delete('/:id', requirePermission('assignments.delete', allocationRoles), deleteAssignment);

module.exports = router;
