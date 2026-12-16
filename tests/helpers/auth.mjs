import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

const roleNames = ['Admin', 'AssetManager', 'DepartmentHead', 'Employee', 'Auditor'];
const accessSecret = process.env.JWT_ACCESS_SECRET || crypto.randomBytes(32).toString('hex');
process.env.JWT_ACCESS_SECRET ||= accessSecret;

export function authTokenForRole(role, overrides = {}) {
  const userId = overrides.userId || new mongoose.Types.ObjectId().toString();
  return jwt.sign(
    {
      sub: userId,
      role,
      institution: overrides.institution || null,
      institutions: overrides.institutions || [],
    },
    accessSecret,
    { expiresIn: '15m' }
  );
}

export function authTokensByRole(overrides = {}) {
  return Object.fromEntries(
    roleNames.map((role) => [role, authTokenForRole(role, overrides)])
  );
}
