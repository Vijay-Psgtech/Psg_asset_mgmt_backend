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
const retentionPolicySchema = z.object({
  deletedAssetDays: z.number().int().min(30).max(3650),
  deletedUserDays: z.number().int().min(30).max(3650),
  auditLogDays: z.number().int().min(90).max(3650),
  privacyRequestDays: z.number().int().min(365).max(3650),
  automaticPurgeEnabled: z.boolean(),
}).strict();
const purgeSchema = z.object({ confirmation: z.literal('PURGE EXPIRED DATA') });
const idParamSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
const privacyRequestReviewSchema = z.object({
  status: z.enum(['in_review', 'awaiting_identity', 'completed', 'rejected']),
  response: z.string().trim().max(2000).optional(),
});

router.use(requireAuth, requireRole('superadmin'));
router.get('/backups', controller.listBackups);
router.post('/backups', controller.createBackup);
router.post('/backups/verify', validate(verifyBackupSchema), controller.verifyBackup);
router.get('/backups/:filename/download', validate(backupParamSchema, 'params'), controller.downloadBackup);
router.get('/purge-preview', controller.purgePreview);
router.get('/retention-policy', controller.getRetentionPolicy);
router.put('/retention-policy', validate(retentionPolicySchema), controller.updateRetentionPolicy);
router.post('/purge', validate(purgeSchema), controller.runPurge);
router.get('/security-readiness', controller.securityReadiness);
router.get('/privacy-requests', controller.listPrivacyRequests);
router.patch('/privacy-requests/:id', validate(idParamSchema, 'params'), validate(privacyRequestReviewSchema), controller.reviewPrivacyRequest);

module.exports = router;
