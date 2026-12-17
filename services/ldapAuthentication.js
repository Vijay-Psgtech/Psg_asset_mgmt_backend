const { Client, InvalidCredentialsError } = require('ldapts');
const { ServiceUnavailableError } = require('../utils/errors');
const logger = require('../utils/logger');

const escapeFilterValue = (value) => String(value)
  .replace(/\\/g, '\\5c')
  .replace(/\*/g, '\\2a')
  .replace(/\(/g, '\\28')
  .replace(/\)/g, '\\29')
  .replace(/\0/g, '\\00');

function getLdapConfiguration(env = process.env) {
  const url = String(env.LDAP_URL || '').trim();
  const baseDN = String(env.LDAP_BASE_DN || '').trim();
  const bindDN = String(env.LDAP_BIND_DN || '').trim();
  const bindPassword = String(env.LDAP_BIND_PASSWORD || '');
  const userFilter = String(env.LDAP_USER_FILTER || '(&(objectClass=person)(mail={username}))');
  const emailAttribute = String(env.LDAP_EMAIL_ATTRIBUTE || 'mail').trim();
  const nameAttribute = String(env.LDAP_NAME_ATTRIBUTE || 'cn').trim();

  if (!url && !baseDN && !bindDN && !bindPassword) return null;
  if (!url || !baseDN || !bindDN || !bindPassword || !userFilter.includes('{username}')) {
    throw new ServiceUnavailableError('LDAP sign-in is not fully configured on the server', { expose: true });
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new ServiceUnavailableError('LDAP sign-in has an invalid server URL', { expose: true });
  }
  if (parsedUrl.protocol !== 'ldaps:') {
    throw new ServiceUnavailableError('LDAP sign-in requires an ldaps:// URL with certificate verification enabled', { expose: true });
  }
  if (![emailAttribute, nameAttribute].every((attribute) => /^[A-Za-z][A-Za-z0-9;-]{0,63}$/.test(attribute))) {
    throw new ServiceUnavailableError('LDAP attribute configuration is invalid', { expose: true });
  }
  return { url, baseDN, bindDN, bindPassword, userFilter, emailAttribute, nameAttribute };
}

function createLdapClient(url) {
  return new Client({
    url,
    timeout: 5000,
    connectTimeout: 5000,
    tlsOptions: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    strictDN: true,
  });
}

async function closeClient(client) {
  if (!client?.isConnected) return;
  await client.unbind();
}

async function authenticateLdap(email, password, env = process.env) {
  const config = getLdapConfiguration(env);
  if (!config) throw new ServiceUnavailableError('LDAP sign-in is not enabled on this server', { expose: true });

  let searchClient;
  let userClient;
  try {
    searchClient = createLdapClient(config.url);
    await searchClient.bind(config.bindDN, config.bindPassword);
    const filter = config.userFilter.replaceAll('{username}', escapeFilterValue(email));
    const { searchEntries } = await searchClient.search(config.baseDN, {
      scope: 'sub',
      filter,
      sizeLimit: 2,
      timeLimit: 5,
      attributes: ['dn', config.emailAttribute, config.nameAttribute],
    });
    if (searchEntries.length !== 1) return false;
    const userDN = searchEntries[0].dn;
    if (typeof userDN !== 'string' || !userDN) return false;
    const directoryEmail = String(searchEntries[0][config.emailAttribute] || '').trim().toLowerCase();
    if (directoryEmail !== String(email).trim().toLowerCase()) return false;
    const directoryName = String(searchEntries[0][config.nameAttribute] || '').trim();

    userClient = createLdapClient(config.url);
    try {
      await userClient.bind(userDN, password);
      return { email: directoryEmail, name: directoryName || directoryEmail };
    } catch (error) {
      if (error instanceof InvalidCredentialsError || error.code === 49) return false;
      throw error;
    }
  } catch (error) {
    if (error instanceof ServiceUnavailableError) throw error;
    logger.error('ldap_authentication_failed', { errorName: error.name || 'Error', errorCode: error.code });
    throw new ServiceUnavailableError('LDAP sign-in is temporarily unavailable', { expose: true });
  } finally {
    await closeClient(userClient);
    await closeClient(searchClient);
  }
}

function isLdapEnabled(env = process.env) {
  try {
    return Boolean(getLdapConfiguration(env));
  } catch {
    return false;
  }
}

module.exports = { authenticateLdap, escapeFilterValue, getLdapConfiguration, isLdapEnabled };
