const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { createTicketSchema, updateTicketSchema } = require('../utils/schemas');
const controller = require('../controllers/ticketController');

const router = express.Router();
router.use(requireAuth);
router.get('/configuration', controller.configuration);
router.get('/', controller.list);
router.post('/', validate(createTicketSchema), controller.create);
router.patch('/:id', requireRole('service_technician', 'admin', 'superadmin'), validate(updateTicketSchema), controller.update);
module.exports = router;
