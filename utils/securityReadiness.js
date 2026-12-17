const { samlConfigurationIssues } = require('../services/samlAuthentication');

function isHttpsUrl(value) {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

function mongoUsesTls(uri = '') {
  if (uri.startsWith('mongodb+srv://')) return true;
  try {
    const parsed = new URL(uri);
    return parsed.searchParams.get('tls') === 'true' || parsed.searchParams.get('ssl') === 'true';
  } catch { return false; }
}

function getSecurityReadiness(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const integrations = {
    entraSaml: { configured: samlConfigurationIssues(env).length === 0, liveCheck: 'not_performed' },
    ldap: { configured: Boolean(env.LDAP_URL && env.LDAP_BASE_DN && env.LDAP_BIND_DN && env.LDAP_BIND_PASSWORD && env.LDAP_URL.startsWith('ldaps://')), liveCheck: 'not_performed' },
    scim: { configured: Boolean(env.SCIM_BEARER_TOKEN && env.SCIM_BEARER_TOKEN.length >= 32 && env.SCIM_INSTITUTION_ID), liveCheck: 'not_performed' },
    slack: { configured: isHttpsUrl(env.SLACK_ASSIGNMENT_WEBHOOK_URL || ''), liveCheck: 'not_performed' },
    teams: { configured: isHttpsUrl(env.TEAMS_ASSIGNMENT_WEBHOOK_URL || ''), liveCheck: 'not_performed' },
    smtp: { configured: Boolean(env.SMTP_HOST && env.SMTP_PORT && env.MAIL_FROM), liveCheck: 'not_performed' },
    objectStorage: { configured: Boolean(env.OBJECT_STORAGE_BUCKET), liveCheck: 'not_performed' },
    encryptedBackups: { configured: Boolean(env.BACKUP_ENCRYPTION_KEY), liveCheck: 'not_performed' },
  };
  const controls = {
    httpsPublicUrl: { configured: isHttpsUrl(env.PUBLIC_BASE_URL || ''), verified: env.HTTPS_TERMINATION_CONFIRMED === 'true' },
    mongoTls: { configured: mongoUsesTls(env.MONGO_URI || ''), verified: false },
    databaseEncryptionAtRest: { configured: env.MONGO_ENCRYPTION_AT_REST_CONFIRMED === 'true', verified: false },
    objectStorageEncryptionAtRest: { configured: env.OBJECT_STORAGE_ENCRYPTION_AT_REST_CONFIRMED === 'true', verified: false },
    trustedProxy: { configured: Boolean(env.TRUST_PROXY), verified: false },
  };
  const productionIssues = productionSecurityIssues(env);
  return {
    production,
    ready: productionIssues.length === 0,
    productionIssues,
    controls,
    integrations,
    note: 'Configured means required values are present and structurally valid. Live provider checks require deployment credentials and have not been run by this status endpoint.',
  };
}

function productionSecurityIssues(env = process.env) {
  if (env.NODE_ENV !== 'production') return [];
  const issues = [];
  if (!isHttpsUrl(env.PUBLIC_BASE_URL)) issues.push('PUBLIC_BASE_URL must use HTTPS');
  if (!isHttpsUrl(env.CLIENT_URL)) issues.push('CLIENT_URL must use HTTPS');
  if (env.HTTPS_TERMINATION_CONFIRMED !== 'true') issues.push('HTTPS_TERMINATION_CONFIRMED must be true after HTTPS is configured at the reverse proxy/load balancer');
  if (!env.TRUST_PROXY) issues.push('TRUST_PROXY must identify the trusted reverse proxy topology');
  if (!mongoUsesTls(env.MONGO_URI)) issues.push('MONGO_URI must use MongoDB TLS (mongodb+srv or tls=true)');
  if (env.MONGO_ENCRYPTION_AT_REST_CONFIRMED !== 'true') issues.push('MONGO_ENCRYPTION_AT_REST_CONFIRMED must be true after database encryption at rest is enabled');
  if (env.OBJECT_STORAGE_BUCKET && env.OBJECT_STORAGE_ENCRYPTION_AT_REST_CONFIRMED !== 'true') issues.push('OBJECT_STORAGE_ENCRYPTION_AT_REST_CONFIRMED must be true after bucket encryption at rest is enabled');
  if (env.OBJECT_STORAGE_ENDPOINT && !isHttpsUrl(env.OBJECT_STORAGE_ENDPOINT)) issues.push('OBJECT_STORAGE_ENDPOINT must use HTTPS');
  if (env.SAML_CALLBACK_URL && !isHttpsUrl(env.SAML_CALLBACK_URL)) issues.push('SAML_CALLBACK_URL must use HTTPS');
  for (const key of ['SLACK_ASSIGNMENT_WEBHOOK_URL', 'TEAMS_ASSIGNMENT_WEBHOOK_URL']) {
    if (env[key] && !isHttpsUrl(env[key])) issues.push(`${key} must use HTTPS`);
  }
  if (env.LDAP_URL && !env.LDAP_URL.startsWith('ldaps://')) issues.push('LDAP_URL must use LDAPS');
  const smtpConfigured = [env.SMTP_HOST, env.SMTP_PORT, env.MAIL_FROM].some(Boolean);
  if (smtpConfigured && ![env.SMTP_HOST, env.SMTP_PORT, env.MAIL_FROM].every(Boolean)) issues.push('SMTP_HOST, SMTP_PORT, and MAIL_FROM must be configured together');
  return issues;
}

module.exports = { getSecurityReadiness, productionSecurityIssues, isHttpsUrl, mongoUsesTls };
