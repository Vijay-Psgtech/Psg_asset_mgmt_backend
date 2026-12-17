const User = require('../models/User');
const { verifyAccessToken } = require('../utils/tokens');
const { UnauthorizedError, ForbiddenError } = require('../utils/errors');
const { authenticateApiToken } = require('../services/apiTokens');

async function requireAuth(req, res, next) {
  if (req.user) return next();

  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(new UnauthorizedError('Missing access token'));
  if (token.startsWith('am_pat_')) {
    try {
      const authenticated = await authenticateApiToken(token);
      req.user = authenticated.user;
      req.apiToken = authenticated.apiToken;
      req.institution = authenticated.user.institution;
      return next();
    } catch (error) {
      return next(error);
    }
  }
  if (!process.env.JWT_ACCESS_SECRET) {
    return next(new Error('Access token verification is not configured'));
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(new UnauthorizedError('Invalid or expired access token'));
  }

  try {
    const user = await User.findById(payload.sub).populate('institution institutions permissionGroups');
    if (!user || user.deletedAt || !user.active || user.loginEnabled === false
      || (payload.v !== undefined && user.refreshTokenVersion !== payload.v)) {
      throw new UnauthorizedError('Account not found or disabled');
    }

    const institutionId = payload.institution || (user.institution ? user.institution._id?.toString?.() || user.institution.toString() : null);
    if (institutionId && !user.institution) {
      user.institution = institutionId;
    }

    if (user.institution && typeof user.institution === 'object' && user.institution._id && !user.institutions?.some((item) => item._id?.toString() === user.institution._id.toString())) {
      user.institutions = [...(user.institutions || []), user.institution];
    }

    req.user = user;
    req.institution = user.institution;
    if (payload.impersonatorId) {
      const allowlist = (process.env.ALLOW_USER_IMPERSONATION || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
      const actor = await User.findById(payload.impersonatorId).select('name email role active deletedAt');
      if (!actor || actor.role !== 'superadmin' || !actor.active || actor.deletedAt || !allowlist.includes(actor.email.toLowerCase())) {
        throw new UnauthorizedError('Impersonation session is no longer authorized');
      }
      req.impersonation = { actor: { id: actor._id, name: actor.name, email: actor.email }, reason: payload.impersonationReason || '' };
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (req.apiToken) return next(new ForbiddenError('API tokens cannot access role-restricted actions'));
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ForbiddenError('Insufficient permissions'));
    }
    next();
  };
}

function requirePermission(permission, defaultRoles = []) {
  return (req, res, next) => {
    if (req.apiToken) return next(new ForbiddenError('API tokens cannot access permission-restricted actions'));
    if (!req.user) return next(new UnauthorizedError('Authentication required'));
    if (req.user.role === 'superadmin' || defaultRoles.includes(req.user.role)) return next();
    const institutionId = req.user.institution?._id?.toString?.() || req.user.institution?.toString?.();
    const granted = (req.user.permissionGroups || []).some((group) => {
      const groupInstitution = group?.institution?._id?.toString?.() || group?.institution?.toString?.();
      return groupInstitution === institutionId && (group.permissions || []).includes(permission);
    });
    if (!granted) return next(new ForbiddenError(`Missing required permission: ${permission}`));
    next();
  };
}

function requireInstitution(req, res, next) {
  if (!req.user) return next(new UnauthorizedError('Authentication required'));
  if (req.user.role === 'superadmin') return next();

  const currentInstitutionId = req.user.institution?._id?.toString?.() || req.user.institution?.toString?.() || req.user.institution;
  if (!currentInstitutionId) {
    return next(new ForbiddenError('Select an institution before accessing this data'));
  }

  req.institution = req.user.institution;
  next();
}

module.exports = { requireAuth, requireRole, requirePermission, requireInstitution };
