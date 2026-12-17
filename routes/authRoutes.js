const express = require('express');
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const { requireAuth, requireRole } = require('../middleware/auth');
const { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } = require('../utils/schemas');
const authController = require('../controllers/authController');
const { createRateLimitStore } = require('../utils/rateLimitRedis');

const router = express.Router();

const authLimiter = rateLimit({
  store: createRateLimitStore('asset-manager:auth:'),
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'TooManyRequests', message: 'Too many attempts, please try again shortly' },
});

router.post('/register', authLimiter, validate(registerSchema), requireAuth, requireRole('superadmin'), authController.register);
router.post('/login', authLimiter, validate(loginSchema), authController.login);
router.get('/ldap-status', authController.ldapStatus);
router.get('/saml/status', authController.samlStatus);
router.get('/saml/metadata', authController.samlMetadata);
router.get('/saml/login', authLimiter, authController.samlLogin);
router.post('/saml/callback', express.urlencoded({ extended: false, limit: '100kb' }), authLimiter, authController.samlCallback);
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), authController.requestPasswordReset);
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), authController.resetPassword);
router.post('/refresh', authController.refresh);
router.post('/switch-institution', requireAuth, authController.switchInstitution);
router.get('/institutions', requireAuth, authController.listUserInstitutions);
router.post('/logout', authController.logout);
router.get('/me', requireAuth, authController.me);
router.patch('/me', requireAuth, authController.updateProfile);

module.exports = router;
