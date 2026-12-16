const express = require('express');
const { z } = require('zod');
const { API_TOKEN_SCOPES } = require('../models/ApiToken');
const { requireAuth } = require('../middleware/auth');
const { ForbiddenError } = require('../utils/errors');
const validate = require('../middleware/validate');
const controller = require('../controllers/apiTokenController');

const router = express.Router();
const createTokenSchema = z.object({
  name: z.string().trim().min(2).max(100),
  scopes: z.array(z.enum(API_TOKEN_SCOPES)).min(1).max(API_TOKEN_SCOPES.length)
    .refine((scopes) => new Set(scopes).size === scopes.length, 'Scopes must be unique'),
  expiresInDays: z.number().int().min(1).max(365),
});
const idSchema = z.object({ id: z.string().regex(/^[a-fA-F0-9]{24}$/) });

router.use(requireAuth);
router.use((req, res, next) => req.apiToken
  ? next(new ForbiddenError('API tokens cannot manage API tokens'))
  : next());
router.get('/', controller.list);
router.post('/', validate(createTokenSchema), controller.create);
router.delete('/:id', validate(idSchema, 'params'), controller.revoke);

module.exports = router;
