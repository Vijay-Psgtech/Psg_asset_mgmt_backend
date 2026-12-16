const express = require('express');
const router = express.Router();
const {
  getLicenses,
  getLicense,
  createLicense,
  updateLicense,
  deleteLicense,
  checkoutSeat,
  checkinSeat,
} = require('../controllers/licenseController');

const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { licenseSchema, licenseUpdateSchema } = require('../utils/schemas');

router.use(requireAuth, requireRole('admin', 'superadmin'));

router.get('/', getLicenses);
router.get('/:id', getLicense);
router.post('/', validate(licenseSchema), createLicense);
router.patch('/:id', validate(licenseUpdateSchema), updateLicense);
router.delete('/:id', deleteLicense);
router.post('/:id/checkout', checkoutSeat);
router.delete('/:id/seats/:seatId', checkinSeat);

module.exports = router;