const MODULES = Object.freeze([
  { key: 'dashboard', label: 'Dashboard', route: '/', configurable: false },
  { key: 'calendar', label: 'Calendar', route: '/calendar' },
  { key: 'super-dashboard', label: 'Super dashboard', route: '/super-dashboard' },
  { key: 'requirements', label: 'Requirements', route: '/requirements' },
  { key: 'assets', label: 'Asset Management', route: '/assets' },
  { key: 'assignments', label: 'Assignments', route: '/assignments' },
  { key: 'maintenance', label: 'Maintenance', route: '/maintenance' },
  { key: 'inventory', label: 'Inventory', route: '/accessories' },
  { key: 'reports', label: 'Reports', route: '/reports' },
  { key: 'people', label: 'People', route: '/users' },
  { key: 'settings', label: 'Settings', route: '/institutions' },
  { key: 'audit-log', label: 'Audit Log', route: '/audit-log' },
  { key: 'my-assets', label: 'My Asset Dashboard', route: '/my-assets' },
  { key: 'requestable-items', label: 'Requestable Items', route: '/requestable-items' },
  { key: 'import', label: 'Import', route: '/import' },
  { key: 'approvals', label: 'Approvals', route: '/approvals' },
  { key: 'tickets', label: 'Tickets', route: '/tickets' },
  { key: 'vendors', label: 'Vendors', route: '/vendors' },
  { key: 'endpoint-inventory', label: 'Endpoint inventory', route: '/endpoints' },
  { key: 'setup-config', label: 'Setup configuration', route: '/setup' },
  { key: 'tasks', label: 'Tasks', route: '/tasks' },
  { key: 'problems', label: 'Problems', route: '/problems' },
  { key: 'changes', label: 'Changes', route: '/changes', requires: ['approvals'] },
  { key: 'releases', label: 'Releases', route: '/releases' },
  { key: 'knowledge-base', label: 'Knowledge Base', route: '/knowledge' },
  { key: 'deployment-tracking', label: 'Deployment tracking', route: '/deployments' },
]);

const MODULE_KEYS = new Set(MODULES.map(({ key }) => key));

module.exports = { MODULES, MODULE_KEYS };
