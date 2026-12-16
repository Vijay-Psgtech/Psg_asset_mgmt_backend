const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeFilterValue, getLdapConfiguration, isLdapEnabled } = require('../services/ldapAuthentication');

test('escapes LDAP filter metacharacters in a supplied login identifier', () => {
  assert.equal(escapeFilterValue('a*)(uid=*)\\b'), 'a\\2a\\29\\28uid=\\2a\\29\\5cb');
});

test('requires LDAPS and a fully configured search account', () => {
  const config = {
    LDAP_URL: 'ldap://directory.example.test',
    LDAP_BASE_DN: 'dc=example,dc=test',
    LDAP_BIND_DN: 'cn=reader,dc=example,dc=test',
    LDAP_BIND_PASSWORD: 'local-test-secret',
  };
  assert.throws(() => getLdapConfiguration(config), /ldaps:\/\/ URL/);
  assert.equal(isLdapEnabled(config), false);
});

test('accepts a complete LDAPS configuration without exposing credentials', () => {
  const config = getLdapConfiguration({
    LDAP_URL: 'ldaps://directory.example.test:636',
    LDAP_BASE_DN: 'dc=example,dc=test',
    LDAP_BIND_DN: 'cn=reader,dc=example,dc=test',
    LDAP_BIND_PASSWORD: 'local-test-secret',
  });
  assert.equal(config.url, 'ldaps://directory.example.test:636');
  assert.equal(config.userFilter, '(&(objectClass=person)(mail={username}))');
  assert.equal(isLdapEnabled({
    LDAP_URL: 'ldaps://directory.example.test:636',
    LDAP_BASE_DN: 'dc=example,dc=test',
    LDAP_BIND_DN: 'cn=reader,dc=example,dc=test',
    LDAP_BIND_PASSWORD: 'local-test-secret',
  }), true);
});
