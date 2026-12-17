const PERMISSION_KEYS = Object.freeze([
  'assets.read', 'assets.create', 'assets.update', 'assets.delete', 'assets.archive',
  'assignments.read', 'assignments.checkout', 'assignments.checkin', 'assignments.transfer', 'assignments.delete',
  'kits.read', 'kits.manage', 'kits.checkout', 'kits.checkin',
  'maintenance.read', 'maintenance.manage', 'reports.read', 'users.manage',
]);

module.exports = { PERMISSION_KEYS };
