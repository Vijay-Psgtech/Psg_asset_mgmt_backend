import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

process.env.JWT_ACCESS_SECRET = 'jest-integration-access-secret';
process.env.JWT_REFRESH_SECRET = 'jest-integration-refresh-secret';
process.env.NODE_ENV = 'test';

function inMemoryUploadStorage() {
  return {
    _handleFile(_req, file, callback) {
      const chunks = [];
      file.stream.on('data', (chunk) => chunks.push(chunk));
      file.stream.once('error', callback);
      file.stream.once('end', () => {
        const buffer = Buffer.concat(chunks);
        const filename = `${crypto.randomBytes(8).toString('hex')}-${file.originalname}`;
        callback(null, {
          destination: 'memory://uploads',
          filename,
          path: `memory://uploads/${filename}`,
          size: buffer.length,
        });
      });
    },
    _removeFile(_req, _file, callback) {
      callback(null);
    },
  };
}

const multer = require('multer');
const originalDiskStorage = multer.diskStorage;
multer.diskStorage = () => inMemoryUploadStorage();

let app;
try {
  app = require('../../app');
} finally {
  multer.diskStorage = originalDiskStorage;
}

export { app };
app.set('trust proxy', 'loopback');
export const request = require('supertest');
export const User = require('../../models/User');
export const Institution = require('../../models/Institution');
export const Asset = require('../../models/Asset');
export const Accessory = require('../../models/Accessory');
export const AssetAudit = require('../../models/AssetAudit');
export const AssetDisposal = require('../../models/AssetDisposal');
export const Assignment = require('../../models/Assignment');
export const AuditLog = require('../../models/AuditLog');
export const DepreciationEntry = require('../../models/DepreciationEntry');
export const Consumable = require('../../models/Consumable');
export const Component = require('../../models/Component');
export const EmailOutbox = require('../../models/EmailOutbox');
export const License = require('../../models/License');
export const Maintenance = require('../../models/Maintenance');
export const Notification = require('../../models/Notification');
export const notifications = require('../../utils/notifications');
export const Ticket = require('../../models/Ticket');
export const WorkflowRequest = require('../../models/WorkflowRequest');
export const { signAccessToken } = require('../../utils/tokens');
export { clearDatabase, connect, disconnect } from './db.mjs';

export const testPassword = 'TestPassword!234';
let nextTestIp = 1;

export function authRequest(method, path) {
  const ip = `192.0.2.${nextTestIp}`;
  nextTestIp = (nextTestIp % 250) + 1;
  return request(app)[method.toLowerCase()](path).set('X-Forwarded-For', ip);
}

export async function createTestInstitution(overrides = {}) {
  const suffix = new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase();
  return Institution.create({
    name: `Integration Institution ${suffix}`,
    code: `I${suffix}`,
    ...overrides,
  });
}

export async function createTestUser({ institution, ...overrides } = {}) {
  const id = new mongoose.Types.ObjectId().toString();
  return User.create({
    name: 'Integration User',
    email: `user-${id}@example.test`,
    password: testPassword,
    role: 'admin',
    institution: institution?._id || institution || null,
    institutions: institution ? [institution._id || institution] : [],
    ...overrides,
  });
}

export async function createTestAsset(institution, overrides = {}) {
  const suffix = new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase();
  return Asset.create({
    institution: institution._id || institution,
    assetTag: `AST-${suffix}`,
    name: 'Integration Laptop',
    category: 'Laptop',
    ...overrides,
  });
}

export function tokenFor(user) {
  return signAccessToken(user);
}
