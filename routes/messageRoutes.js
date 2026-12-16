const express = require('express');
const validate = require('../middleware/validate');
const { uploadMessageFiles } = require('../middleware/messageUpload');
const controller = require('../controllers/messageController');
const {
  conversationIdParamSchema,
  messageAttachmentParamsSchema,
  createSpaceSchema,
  startDirectMessageSchema,
  createMessageSchema,
  messageListQuerySchema,
} = require('../utils/schemas');

const router = express.Router();

router.get('/users', controller.listUsers);
router.get('/conversations', controller.listConversations);
router.post('/spaces', validate(createSpaceSchema), controller.createSpace);
router.post('/direct', validate(startDirectMessageSchema), controller.startDirect);
router.get('/:id/messages', validate(conversationIdParamSchema, 'params'), controller.requireConversationMember, validate(messageListQuerySchema, 'query'), controller.listMessages);
router.post('/:id/messages', validate(conversationIdParamSchema, 'params'), controller.requireConversationMember, uploadMessageFiles, validate(createMessageSchema), controller.sendMessage);
router.get('/:id/messages/:messageId/attachments/:attachmentId', validate(messageAttachmentParamsSchema, 'params'), controller.requireConversationMember, controller.downloadAttachment);

module.exports = router;
