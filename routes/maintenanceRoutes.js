const express = require('express');
const router = express.Router();
const {
  getMaintenanceTypes,
  getMaintenanceRecords,
  getMaintenanceRecord,
  createMaintenanceRecord,
  updateMaintenanceRecord,
  deleteMaintenanceRecord,
} = require('../controllers/maintenanceController');

const { requireAuth, requireRole } = require('../middleware/auth');

router.use(requireAuth, requireRole('service_technician', 'admin', 'superadmin'));

router.get('/types', getMaintenanceTypes);
router.get('/', getMaintenanceRecords);
router.get('/:id', getMaintenanceRecord);
router.post('/', createMaintenanceRecord);
router.patch('/:id', updateMaintenanceRecord);
router.delete('/:id', deleteMaintenanceRecord);

module.exports = router;
