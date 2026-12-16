const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const { ForbiddenError, NotFoundError, ValidationError } = require('../utils/errors');
const { scopeInstitution } = require('../utils/institutionScope');
const asyncHandler = require('../utils/asyncHandler');
const objectStorage = require('../utils/objectStorage');

const MESSAGE_UPLOAD_ROOT = path.join(__dirname, '..', 'uploads', 'messages');

function getInstitutionId(req) {
  const institutionId = scopeInstitution(req, {}).institution;
  if (!institutionId) throw new ForbiddenError('Select an institution to use messaging');
  return institutionId.toString();
}

function serializeMessage(message) {
  const item = typeof message.toObject === 'function' ? message.toObject() : message;
  return {
    _id: item._id,
    text: item.text,
    sender: item.sender,
    replyTo: item.replyTo,
    attachments: (item.attachments || []).map((attachment) => ({
      _id: attachment._id,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      size: attachment.size,
    })),
    createdAt: item.createdAt,
  };
}

function serializeConversation(conversation, unreadCount = 0) {
  const item = typeof conversation.toObject === 'function' ? conversation.toObject() : conversation;
  return {
    _id: item._id,
    type: item.type,
    name: item.name,
    description: item.description,
    createdBy: item.createdBy,
    members: item.members,
    lastMessageAt: item.lastMessageAt,
    unreadCount,
    updatedAt: item.updatedAt,
  };
}

const requireConversationMember = asyncHandler(async (req, res, next) => {
  const institution = getInstitutionId(req);
  const conversation = await Conversation.findOne({
    _id: req.params.id,
    institution,
    'members.user': req.user._id,
  });
  if (!conversation) throw new NotFoundError('Conversation not found');
  req.conversation = conversation;
  req.messagingInstitutionId = institution;
  next();
});

const listUsers = asyncHandler(async (req, res) => {
  const institution = getInstitutionId(req);
  const users = await User.find({
    institution,
    _id: { $ne: req.user._id },
    active: true,
    deletedAt: null,
  }).select('name email avatar').sort({ name: 1 }).limit(500).lean();
  res.json({ users });
});

const listConversations = asyncHandler(async (req, res) => {
  const institution = getInstitutionId(req);
  const conversations = await Conversation.find({
    institution,
    'members.user': req.user._id,
  })
    .populate('members.user', 'name email avatar')
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .limit(100)
    .lean();

  const unreadClauses = conversations.map((conversation) => {
    const membership = conversation.members.find((member) => member.user?._id?.toString() === req.user._id.toString());
    return {
      conversation: conversation._id,
      createdAt: { $gt: membership?.lastReadAt || new Date(0) },
      sender: { $ne: req.user._id },
    };
  });

  const unreadRows = unreadClauses.length
    ? await Message.aggregate([
      { $match: { institution: conversations[0].institution, $or: unreadClauses } },
      { $group: { _id: '$conversation', count: { $sum: 1 } } },
    ])
    : [];
  const unreadByConversation = new Map(unreadRows.map((row) => [row._id.toString(), row.count]));

  res.json({
    conversations: conversations.map((conversation) => serializeConversation(
      conversation,
      unreadByConversation.get(conversation._id.toString()) || 0
    )),
  });
});

const createSpace = asyncHandler(async (req, res) => {
  const institution = getInstitutionId(req);
  const memberIds = [...new Set([req.user._id.toString(), ...req.body.memberIds])];
  const users = await User.find({
    _id: { $in: memberIds },
    institution,
    active: true,
    deletedAt: null,
  }).select('_id').lean();
  if (users.length !== memberIds.length) {
    throw new ValidationError('Every space member must be an active user in this institution');
  }

  const now = new Date();
  const conversation = await Conversation.create({
    institution,
    type: 'space',
    name: req.body.name,
    description: req.body.description || '',
    createdBy: req.user._id,
    members: memberIds.map((user) => ({ user, joinedAt: now, lastReadAt: now })),
  });
  await conversation.populate('members.user', 'name email avatar');
  res.status(201).json({ conversation: serializeConversation(conversation) });
});

const startDirect = asyncHandler(async (req, res) => {
  const institution = getInstitutionId(req);
  const recipient = await User.findOne({
    _id: req.body.userId,
    institution,
    active: true,
    deletedAt: null,
  }).select('_id');
  if (!recipient || recipient._id.equals(req.user._id)) {
    throw new ValidationError('Choose another active user in this institution');
  }

  const memberIds = [req.user._id.toString(), recipient._id.toString()].sort();
  const directKey = memberIds.join(':');
  let conversation = await Conversation.findOne({ institution, directKey });
  if (!conversation) {
    const now = new Date();
    try {
      conversation = await Conversation.create({
        institution,
        type: 'direct',
        createdBy: req.user._id,
        directKey,
        members: memberIds.map((user) => ({ user, joinedAt: now, lastReadAt: now })),
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      conversation = await Conversation.findOne({ institution, directKey });
      if (!conversation) throw error;
    }
  }
  await conversation.populate('members.user', 'name email avatar');
  res.status(200).json({ conversation: serializeConversation(conversation) });
});

const listMessages = asyncHandler(async (req, res) => {
  const readAt = new Date();
  const membership = req.conversation.members.find((member) => member.user.equals(req.user._id));
  if (membership && (!membership.lastReadAt || membership.lastReadAt < readAt)) {
    membership.lastReadAt = readAt;
    await req.conversation.save();
  }

  const messages = await Message.find({
    institution: req.messagingInstitutionId,
    conversation: req.conversation._id,
    ...(req.query.before ? { createdAt: { $lt: new Date(req.query.before) } } : {}),
  })
    .populate('sender', 'name email avatar')
    .populate({ path: 'replyTo', select: 'text sender createdAt', populate: { path: 'sender', select: 'name email avatar' } })
    .sort({ createdAt: -1 })
    .limit(req.query.limit)
    .lean();

  res.json({ messages: messages.reverse().map(serializeMessage) });
});

const sendMessage = asyncHandler(async (req, res) => {
  const files = req.files || [];
  const text = req.body.text || '';
  if (!text && files.length === 0) {
    throw new ValidationError('Add a message or at least one attachment');
  }

  let replyTo = null;
  if (req.body.replyTo) {
    replyTo = await Message.findOne({
      _id: req.body.replyTo,
      institution: req.messagingInstitutionId,
      conversation: req.conversation._id,
    }).select('_id');
    if (!replyTo) throw new ValidationError('Reply target must be a message in this conversation');
  }

  const storageDriver = objectStorage.isConfigured() ? 's3' : 'local';
  const directory = path.join(MESSAGE_UPLOAD_ROOT, req.messagingInstitutionId, req.conversation._id.toString());
  const storedFiles = [];
  let savedMessage;
  try {
    if (files.length && storageDriver === 'local') await fs.promises.mkdir(directory, { recursive: true });
    const attachments = [];
    for (const file of files) {
      const originalName = path.basename(file.originalname.replace(/\\/g, '/')).slice(0, 200);
      const storageName = storageDriver === 's3'
        ? objectStorage.objectKey('messages', req.messagingInstitutionId, req.conversation._id.toString(), crypto.randomBytes(16).toString('hex'))
        : crypto.randomBytes(16).toString('hex');
      if (storageDriver === 's3') {
        await objectStorage.putObject({ key: storageName, body: file.buffer, contentType: file.mimetype });
      } else {
        await fs.promises.writeFile(path.join(directory, storageName), file.buffer, { flag: 'wx' });
      }
      storedFiles.push({ storageName, driver: storageDriver });
      attachments.push({
        originalName,
        mimeType: file.mimetype,
        size: file.size,
        storageName,
        storageDriver,
      });
    }

    const message = await Message.create({
      institution: req.messagingInstitutionId,
      conversation: req.conversation._id,
      sender: req.user._id,
      text,
      replyTo: replyTo?._id || null,
      attachments,
    });
    savedMessage = message;
    req.conversation.lastMessageAt = message.createdAt;
    await req.conversation.save();
    await message.populate([
      { path: 'sender', select: 'name email avatar' },
      { path: 'replyTo', select: 'text sender createdAt', populate: { path: 'sender', select: 'name email avatar' } },
    ]);
    res.status(201).json({ message: serializeMessage(message) });
  } catch (error) {
    if (savedMessage) await Message.deleteOne({ _id: savedMessage._id });
    await Promise.all(storedFiles.map(async ({ storageName, driver }) => {
      if (driver === 's3') return objectStorage.deleteObject(storageName);
      return fs.promises.unlink(path.join(directory, storageName)).catch((unlinkError) => {
        if (unlinkError.code !== 'ENOENT') throw unlinkError;
      });
    }));
    throw error;
  }
});

const downloadAttachment = asyncHandler(async (req, res) => {
  const message = await Message.findOne({
    _id: req.params.messageId,
    institution: req.messagingInstitutionId,
    conversation: req.conversation._id,
  }).select('+attachments.storageName');
  const attachment = message?.attachments.id(req.params.attachmentId);
  if (!attachment) throw new NotFoundError('Attachment not found');

  if (attachment.storageDriver === 's3') {
    const content = await objectStorage.getObjectBuffer(attachment.storageName);
    return res.type(attachment.mimeType).attachment(attachment.originalName).send(content);
  }

  const root = path.resolve(MESSAGE_UPLOAD_ROOT);
  const filePath = path.resolve(root, req.messagingInstitutionId, req.conversation._id.toString(), attachment.storageName);
  const relativePath = path.relative(root, filePath);
  if (!relativePath || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
    throw new NotFoundError('Attachment is missing from storage');
  }

  let realPath;
  try {
    realPath = await fs.promises.realpath(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') throw new NotFoundError('Attachment is missing from storage');
    throw error;
  }
  const realRoot = await fs.promises.realpath(root);
  const realRelativePath = path.relative(realRoot, realPath);
  if (!realRelativePath || realRelativePath.startsWith(`..${path.sep}`) || path.isAbsolute(realRelativePath)) {
    throw new NotFoundError('Attachment is missing from storage');
  }

  res.download(realPath, attachment.originalName);
});

module.exports = {
  listUsers,
  listConversations,
  createSpace,
  startDirect,
  requireConversationMember,
  listMessages,
  sendMessage,
  downloadAttachment,
};
