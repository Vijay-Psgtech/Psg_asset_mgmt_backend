const express = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const controller = require('../controllers/privacyController');

const router = express.Router();
const consentSchema = z.object({
  noticeVersion: z.string().min(1).max(40),
  productUpdates: z.boolean(),
});
const requestSchema = z.object({
  type: z.enum(['access', 'correction', 'deletion', 'restriction']),
  details: z.string().trim().max(2000).optional(),
});

router.get('/notice', controller.notice);
router.use(requireAuth);
router.get('/consent', controller.getConsent);
router.put('/consent', validate(consentSchema), controller.saveConsent);
router.get('/requests', controller.listMyRequests);
router.post('/requests', validate(requestSchema), controller.createRequest);
router.get('/requests/:id/export', controller.exportMyData);

module.exports = router;
