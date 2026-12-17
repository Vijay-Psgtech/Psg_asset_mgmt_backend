const AuditLog = require('../models/AuditLog');
const logger = require('./logger');

function sanitizeAuditChanges(value) {
  if (Array.isArray(value)) return value.map(sanitizeAuditChanges);
  if (!value || typeof value !== 'object' || value instanceof Date || Buffer.isBuffer(value) || typeof value.toHexString === 'function') {
    return value;
  }
  const source = typeof value.toObject === 'function' ? value.toObject() : value;
  return Object.fromEntries(
    Object.entries(source)
      .filter(([key]) => !/password/i.test(key))
      .map(([key, child]) => [key, sanitizeAuditChanges(child)])
  );
}

/**
 * Records an audit trail entry. Never throws - a logging failure should
 * not break the primary request, but we do surface it to the console.
 */
async function recordAudit({ req, action, entityType, entityId, entityLabel, changes }) {
  try {
    const activeInstitution = req.institution || req.user?.institution;
    await AuditLog.create({
      institution: activeInstitution?._id || activeInstitution || undefined,
      action,
      entityType,
      entityId,
      entityLabel,
      changes: sanitizeAuditChanges(changes),
      performedBy: req.user
        ? { id: req.user._id, name: req.user.name, email: req.user.email }
        : undefined,
      impersonation: req.impersonation ? {
        actorId: req.impersonation.actor.id,
        actorEmail: req.impersonation.actor.email,
        reason: req.impersonation.reason,
      } : undefined,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  } catch (err) {
    logger.warn('audit_record_failed', {
      requestId: req.requestId,
      errorName: err.name || 'Error',
      errorCode: err.code,
    });
  }
}

module.exports = { recordAudit };
