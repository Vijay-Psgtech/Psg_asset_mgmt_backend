import mongoose from 'mongoose';
import AssetModel from '../../models/Asset.js';
import InstitutionModel from '../../models/Institution.js';
import UserModel from '../../models/User.js';
import VendorModel from '../../models/Vendor.js';

const defaultPassword = 'TestPassword!234';

export async function createInstitution(overrides = {}) {
  const suffix = new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase();
  return InstitutionModel.create({
    name: `Test Institution ${suffix}`,
    code: `T${suffix}`,
    ...overrides,
  });
}

export async function createUser(overrides = {}) {
  return UserModel.create({
    name: 'Test User',
    email: `user-${new mongoose.Types.ObjectId()}@example.test`,
    password: defaultPassword,
    role: 'admin',
    ...overrides,
  });
}

export async function createAsset(overrides = {}) {
  const institution = overrides.institution || await createInstitution();
  const assetTag = `AST-${new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase()}`;
  const { category, ...assetOverrides } = overrides;

  return AssetModel.create({
    institution: institution._id || institution,
    assetTag,
    name: 'Test Laptop',
    category: category?.value || category || 'Laptop',
    ...assetOverrides,
  });
}

export async function createVendor(overrides = {}) {
  const institution = overrides.institution || await createInstitution();
  return VendorModel.create({
    institution: institution._id || institution,
    name: `Test Vendor ${new mongoose.Types.ObjectId().toString().slice(-8)}`,
    ...overrides,
  });
}

export function categoryFactory(overrides = {}) {
  return { value: 'Laptop', label: 'Laptop', ...overrides };
}

export function departmentFactory(overrides = {}) {
  return { name: 'IT', ...overrides };
}

export function locationFactory(overrides = {}) {
  return { name: 'Head Office', ...overrides };
}
