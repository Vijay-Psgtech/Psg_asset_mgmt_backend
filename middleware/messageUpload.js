const multer = require('multer');
const { ValidationError } = require('../utils/errors');

const allowedMimeTypes = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, callback) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      return callback(new ValidationError('Unsupported attachment type', [
        { path: 'files', message: 'Use PDF, image, text, Word, or Excel files.' },
      ]));
    }
    callback(null, true);     
  },
}).array('files', 5);

function uploadMessageFiles(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Each attachment must be 10 MB or smaller'
        : error.code === 'LIMIT_FILE_COUNT'
          ? 'A message can include up to 5 attachments'
          : 'Invalid attachment upload';
      return next(new ValidationError(message, [{ path: 'files', message }]));
    }
    next(error);
  });
}

module.exports = { uploadMessageFiles };
