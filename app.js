const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const rateLimit = require('express-rate-limit');
const { createRateLimitStore, rateLimitRedisStatus } = require('./utils/rateLimitRedis');

const authRoutes = require('./routes/authRoutes');
const scimRoutes = require('./routes/scimRoutes');
const assetRoutes = require('./routes/assetRoutes');
const assignmentRoutes = require('./routes/assignmentRoutes');
const maintenanceRoutes = require('./routes/maintenanceRoutes');
const auditRoutes = require('./routes/auditRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const accessoryRoutes = require('./routes/accessoryRoutes');
const consumableRoutes = require('./routes/consumableRoutes');
const licenseRoutes = require('./routes/licenseRoutes');
const documentListRoutes = require('./routes/documentListRoutes');
const reportRoutes = require('./routes/reportRoutes');
const requirementRoutes = require('./routes/requirementRoutes');
const assetRequestRoutes = require('./routes/assetRequestRoutes');
const requestRoutes = require('./routes/requestRoutes');
const assetAuditRoutes = require('./routes/assetAuditRoutes');
const userRoutes = require('./routes/userRoutes');
const componentRoutes = require('./routes/componentRoutes');
const kitRoutes = require('./routes/kitRoutes');
const eulaRoutes = require('./routes/eulaRoutes');
const importRoutes = require('./routes/importRoutes');
const calendarRoutes = require('./routes/calendarRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const messageRoutes = require('./routes/messageRoutes');
const institutionRoutes = require('./routes/institutionRoutes');
const locationRoutes = require('./routes/locationRoutes');
const moduleRoutes = require('./routes/moduleRoutes');
const vendorRoutes = require('./routes/vendorRoutes');
const endpointRoutes = require('./routes/endpointRoutes');
const endpointCollectorRoutes = require('./routes/endpointCollectorRoutes');
const deploymentCallbackRoutes = require('./routes/deploymentCallbackRoutes');
const approvalRoutes = require('./routes/approvalRoutes');
const setupRoutes = require('./routes/setupRoutes');
const adminToolsRoutes = require('./routes/adminToolsRoutes');
const privacyRoutes = require('./routes/privacyRoutes');
const permissionGroupRoutes = require('./routes/permissionGroupRoutes');
const apiTokenRoutes = require('./routes/apiTokenRoutes');
const ticketRoutes = require('./routes/ticketRoutes');
const createServiceWorkflowRoutes = require('./routes/serviceWorkflowRoutes');
const { requireEnabledModule } = require('./controllers/moduleController');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { requireAuth } = require('./middleware/auth');
const logger = require('./utils/logger');

const app = express();

const trustProxy = process.env.TRUST_PROXY;
if (trustProxy) {
  app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true' ? 1 : trustProxy);
}

app.disable('x-powered-by');
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'http://localhost:5173', 'http://127.0.0.1:5173'],
        fontSrc: ["'self'", 'data:'],
        formAction: ["'self'"],
      },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    frameguard: { action: 'deny' },
    noSniff: true,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    originAgentCluster: true,
    hsts: process.env.NODE_ENV === 'production',
  })
);

const allowedOrigins = [...new Set([process.env.CLIENT_URL || 'http://localhost:5173', 'capacitor://localhost', 'http://localhost'])];

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },  
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Credential-Id', 'X-Timestamp', 'X-Signature'],
    exposedHeaders: ['X-Request-Id'],
  })
);
app.use(express.json({
  limit: '1mb',
  verify: (req, res, buffer) => {
    req.rawBody = Buffer.from(buffer);
  },
}));
app.use(cookieParser());

app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && !req.secure) {
    return res.status(426).json({ error: 'HttpsRequired', message: 'Use HTTPS to access this service.' });
  }
  next();
});

app.use((req, res, next) => {
  req.requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  const startedAt = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    if ((res.statusCode >= 500 && req.path !== '/api/ready') || durationMs >= 1000) {
      logger.warn('http_request_slow_or_failed', {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs,
      });
    }
  });
  next();
});

app.use('/api', rateLimit({
  store: createRateLimitStore('asset-manager:api:'),
  windowMs: 15 * 60 * 1000,
  limit: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/health' || req.path === '/ready',
  message: { error: 'TooManyRequests', message: 'Too many requests, please try again later' },
}));

app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
app.get('/api/ready', (req, res) => {
  const redisStatus = rateLimitRedisStatus();
  const ready = mongoose.connection.readyState === 1
    && (redisStatus === 'not_configured' || redisStatus === 'connected');
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      redis: redisStatus,
    },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/privacy', privacyRoutes);
app.use('/api/scim/v2', scimRoutes);
app.use('/api/modules', moduleRoutes);
app.use('/api/admin-tools', requireAuth, requireEnabledModule('setup-config'), adminToolsRoutes);
app.use('/api/permission-groups', requireAuth, requireEnabledModule('settings'), permissionGroupRoutes);
app.use('/api/api-tokens', apiTokenRoutes);
app.use('/api/endpoint-collector', endpointCollectorRoutes);
app.use('/api/deployment-callbacks', deploymentCallbackRoutes);

app.use('/api/assets', requireAuth, requireEnabledModule('assets'));
app.use('/api/assignments', requireAuth, requireEnabledModule('assignments'));
app.use('/api/maintenance', requireAuth, requireEnabledModule('maintenance'));
app.use('/api/audit-logs', requireAuth, requireEnabledModule('audit-log'));
app.use('/api/dashboard', requireAuth, requireEnabledModule('dashboard'));
app.use('/api/accessories', requireAuth, requireEnabledModule('inventory'));
app.use('/api/consumables', requireAuth, requireEnabledModule('inventory'));
app.use('/api/licenses', requireAuth, requireEnabledModule('inventory'));
app.use('/api/documents', requireAuth, requireEnabledModule('inventory'));
app.use('/api/reports', requireAuth, requireEnabledModule('reports'));
app.use('/api/requirements', requireAuth, requireEnabledModule('requirements'));
app.use('/api/asset-requests', requireAuth, requireEnabledModule('requestable-items'));
app.use('/api/requests', requireAuth, requireEnabledModule('requestable-items'));
app.use('/api/asset-audits', requireAuth, requireEnabledModule('audit-log'));
app.use('/api/users', requireAuth, requireEnabledModule('people'));
app.use('/api/components', requireAuth, requireEnabledModule('inventory'));
app.use('/api/kits', requireAuth, requireEnabledModule('inventory'));
app.use('/api/eulas', requireAuth, requireEnabledModule('inventory'));
app.use('/api/import', requireAuth, requireEnabledModule('import'));
app.use('/api/calendar', requireAuth, requireEnabledModule('calendar'));
app.use('/api/notifications', requireAuth, requireEnabledModule('dashboard'));
app.use('/api/messages', requireAuth, requireEnabledModule('dashboard'), messageRoutes);
app.use('/api/institutions', requireAuth, requireEnabledModule('settings'));
app.use('/api/vendors', requireAuth, requireEnabledModule('vendors'));
app.use('/api/endpoints', requireAuth, requireEnabledModule('endpoint-inventory'));
app.use('/api/approvals', requireAuth, requireEnabledModule('approvals'));
app.use('/api/setup', requireAuth, requireEnabledModule('setup-config'));
app.use('/api/tickets', requireAuth, requireEnabledModule('tickets'));
app.use('/api/tasks', requireAuth, requireEnabledModule('tasks'));
app.use('/api/problems', requireAuth, requireEnabledModule('problems'));
app.use('/api/changes', requireAuth, requireEnabledModule('changes'), requireEnabledModule('approvals'));
app.use('/api/releases', requireAuth, requireEnabledModule('releases'));
app.use('/api/knowledge', requireAuth, requireEnabledModule('knowledge-base'));
app.use('/api/deployments', requireAuth, requireEnabledModule('deployment-tracking'));

app.use('/api/assets', assetRoutes);
app.use('/api/assignments', assignmentRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/accessories', accessoryRoutes);
app.use('/api/consumables', consumableRoutes);
app.use('/api/licenses', licenseRoutes);
app.use('/api/documents', documentListRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/requirements', requirementRoutes);
app.use('/api/asset-requests', assetRequestRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/asset-audits', assetAuditRoutes);
app.use('/api/users', userRoutes);
app.use('/api/components', componentRoutes);
app.use('/api/kits', kitRoutes);
app.use('/api/eulas', eulaRoutes);
app.use('/api/import', importRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/institutions', institutionRoutes);
app.use('/api/locations', requireAuth, requireEnabledModule('settings'), locationRoutes);
app.use('/api/vendors', vendorRoutes);
app.use('/api/endpoints', endpointRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/setup', setupRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/tasks', createServiceWorkflowRoutes('tasks'));
app.use('/api/problems', createServiceWorkflowRoutes('problems'));
app.use('/api/changes', createServiceWorkflowRoutes('changes'));
app.use('/api/releases', createServiceWorkflowRoutes('releases'));
app.use('/api/knowledge', createServiceWorkflowRoutes('knowledge-base'));
app.use('/api/deployments', createServiceWorkflowRoutes('deployment-tracking'));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
