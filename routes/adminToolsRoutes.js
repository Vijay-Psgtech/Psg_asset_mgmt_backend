const express = require('express');
const { z } = require('zod');
const { requireAuth, requireRole } = require('../middleware/auth');
const validate = require('../middleware/validate');
const controller = require('../controllers/adminToolsController');

const router = express.Router();
const backupParamSchema = z.object({
  filename: z.string().regex(/^asset-manager-\d{8}T\d{6}Z-[a-f0-9]{6}\.ambak$/),
});
const verifyBackupSchema = z.object({ filename: backupParamSchema.shape.filename });

router.use(requireAuth, requireRole('superadmin'));
router.get('/backups', controller.listBackups);
router.post('/backups', controller.createBackup);
router.post('/backups/verify', validate(verifyBackupSchema), controller.verifyBackup);
router.get('/backups/:filename/download', validate(backupParamSchema, 'params'), controller.downloadBackup);
router.get('/purge-preview', controller.purgePreview);

module.exports = router;
