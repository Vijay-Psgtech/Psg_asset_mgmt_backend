const test = require('node:test');
const assert = require('node:assert/strict');
const { samlConfigurationIssues } = require('../services/samlAuthentication');

test('SAML configuration requires an Entra endpoint, issuer, callback, and signing certificate', () => {
  assert.deepEqual(samlConfigurationIssues({}), ['SAML_ENTRY_POINT', 'SAML_ISSUER', 'SAML_CALLBACK_URL', 'SAML_IDP_CERT']);
  assert.deepEqual(samlConfigurationIssues({
    SAML_ENTRY_POINT: 'https://entra.example.test/sso',
    SAML_ISSUER: 'https://assets.example.test/saml/metadata',
    SAML_CALLBACK_URL: 'https://assets.example.test/api/auth/saml/callback',
    SAML_IDP_CERT: 'test-certificate',
  }), []);
});

test('SAML SP private key and certificate must be configured as a pair', () => {
  const env = {
    SAML_ENTRY_POINT: 'https://entra.example.test/sso',
    SAML_ISSUER: 'https://assets.example.test/saml/metadata',
    SAML_CALLBACK_URL: 'https://assets.example.test/api/auth/saml/callback',
    SAML_IDP_CERT: 'test-certificate',
    SAML_SP_PRIVATE_KEY: 'test-key',
  };
  assert.deepEqual(samlConfigurationIssues(env), ['SAML_SP_PRIVATE_KEY and SAML_SP_PUBLIC_CERT (must be set together)']);
});
