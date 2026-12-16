const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { z } = require('zod');
const controller = require('../controllers/moduleController');

const router = express.Router();
const updateModuleSchema = z.object({
  key: z.string().trim().min(1).max(64),
  enabled: z.boolean(),
});

router.use(requireAuth);
router.get('/', controller.list);
router.patch('/', requireRole('admin', 'superadmin'), validate(updateModuleSchema), controller.update);

module.exports = router;
