const express = require('express');
const { requireScimAuth } = require('../middleware/scimAuth');
const controller = require('../controllers/scimController');

const router = express.Router();
router.use(requireScimAuth);
router.get('/ServiceProviderConfig', controller.serviceProviderConfig);
router.get('/Users', controller.listUsers);
router.post('/Users', controller.createUser);
router.patch('/Users/:id', controller.updateUser);
router.delete('/Users/:id', controller.deleteUser);
router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error.status) || 500;
  res.status(status).json({
    schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
    status: String(status),
    detail: status >= 500 && !error.expose ? 'SCIM request failed' : error.message,
  });
});

module.exports = router;
