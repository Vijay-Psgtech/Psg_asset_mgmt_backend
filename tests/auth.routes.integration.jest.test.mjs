import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  app,
  authRequest,
  clearDatabase,
  connect,
  createTestInstitution,
  createTestUser,
  disconnect,
  notifications,
  request,
  testPassword,
  tokenFor,
  User,
} from './helpers/integrationApp.mjs';

beforeAll(async () => {
  await connect();
  await Promise.all([User.init()]);
});

beforeEach(async () => {
  await clearDatabase();
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await disconnect();
});

describe('authentication routes', () => {
  it('allows only superadmins to register users', async () => {
    const institution = await createTestInstitution();
    const admin = await createTestUser({ institution, email: 'admin-register@example.test' });
    const superadmin = await createTestUser({
      institution,
      email: 'superadmin-register@example.test',
      role: 'superadmin',
    });
    const payload = {
      name: 'Registered User',
      email: 'new-user@example.test',
      password: testPassword,
      role: 'asset_user',
      institutionId: institution._id.toString(),
    };

    const anonymous = await authRequest('POST', '/api/auth/register').send(payload);
    const adminResponse = await authRequest('POST', '/api/auth/register')
      .set('Authorization', `Bearer ${tokenFor(admin)}`)
      .send(payload);
    const registered = await authRequest('POST', '/api/auth/register')
      .set('Authorization', `Bearer ${tokenFor(superadmin)}`)
      .send(payload);

    expect(anonymous.status).toBe(401);
    expect(adminResponse.status).toBe(403);
    expect(registered.status).toBe(201);
    expect(registered.body.user.email).toBe(payload.email);
    expect(registered.body.user.password).toBeUndefined();
    expect(registered.body.user.role).toBe('asset_user');
  });

  it('logs in, rejects incorrect credentials, and blocks inactive users', async () => {
    const institution = await createTestInstitution();
    const user = await createTestUser({ institution, email: 'login@example.test' });
    await createTestUser({ institution, email: 'inactive@example.test', active: false });

    const success = await authRequest('POST', '/api/auth/login')
      .send({ email: user.email, password: testPassword });
    const wrongPassword = await authRequest('POST', '/api/auth/login')
      .send({ email: user.email, password: 'wrong-password' });
    const inactive = await authRequest('POST', '/api/auth/login')
      .send({ email: 'inactive@example.test', password: testPassword });

    expect(success.status).toBe(200);
    expect(success.body.accessToken).toEqual(expect.any(String));
    expect(success.headers['set-cookie'][0]).toMatch(/^refresh_token=/);
    expect(success.body.user.password).toBeUndefined();
    expect(wrongPassword.status).toBe(401);
    expect(inactive.status).toBe(401);
    expect(inactive.body.message).toBe('Account is disabled');
  });

  it('refreshes and revokes a session through the refresh cookie', async () => {
    const institution = await createTestInstitution();
    const user = await createTestUser({ institution, email: 'refresh@example.test' });
    const login = await authRequest('POST', '/api/auth/login')
      .send({ email: user.email, password: testPassword });
    const cookie = login.headers['set-cookie'];

    const refreshed = await authRequest('POST', '/api/auth/refresh')
      .set('Cookie', cookie);
    const loggedOut = await authRequest('POST', '/api/auth/logout')
      .set('Cookie', cookie);
    const revokedRefresh = await authRequest('POST', '/api/auth/refresh')
      .set('Cookie', cookie);

    expect(refreshed.status).toBe(200);
    expect(refreshed.body.accessToken).toEqual(expect.any(String));
    expect(loggedOut.status).toBe(204);
    expect(loggedOut.headers['set-cookie'][0]).toMatch(/refresh_token=;/);
    expect(revokedRefresh.status).toBe(401);
  });

  it('completes forgot-password and reset-password flows using mocked email delivery', async () => {
    const institution = await createTestInstitution();
    const user = await createTestUser({ institution, email: 'reset@example.test' });
    const sendResetEmail = jest.spyOn(notifications, 'sendPasswordResetEmail').mockResolvedValue(true);
    jest.spyOn(notifications, 'isPasswordResetDeliveryConfigured').mockReturnValue(true);

    const forgot = await authRequest('POST', '/api/auth/forgot-password')
      .send({ email: user.email });
    const mailText = sendResetEmail.mock.calls[0][0].text;
    const resetUrl = mailText.match(/https?:\/\/\S+/)[0];
    const resetToken = new URL(resetUrl).searchParams.get('resetToken');
    const reset = await authRequest('POST', '/api/auth/reset-password')
      .send({ token: resetToken, password: 'NewPassword!234' });
    const oldPasswordLogin = await authRequest('POST', '/api/auth/login')
      .send({ email: user.email, password: testPassword });
    const newPasswordLogin = await authRequest('POST', '/api/auth/login')
      .send({ email: user.email, password: 'NewPassword!234' });

    expect(forgot.status).toBe(200);
    expect(sendResetEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: user.email,
      subject: expect.any(String),
      text: expect.stringContaining('resetToken='),
    }));
    expect(reset.status).toBe(200);
    expect(oldPasswordLogin.status).toBe(401);
    expect(newPasswordLogin.status).toBe(200);
  });

  it('returns a consistent response for unknown reset accounts and rejects invalid reset tokens', async () => {
    jest.spyOn(notifications, 'isPasswordResetDeliveryConfigured').mockReturnValue(true);
    const unknownAccount = await authRequest('POST', '/api/auth/forgot-password')
      .send({ email: 'missing@example.test' });
    const invalidToken = await authRequest('POST', '/api/auth/reset-password')
      .send({ token: 'a'.repeat(64), password: 'NewPassword!234' });
    const malformedToken = await authRequest('POST', '/api/auth/reset-password')
      .send({ token: 'short', password: 'NewPassword!234' });

    expect(unknownAccount.status).toBe(200);
    expect(unknownAccount.body.message).toMatch(/If an active account exists/);
    expect(invalidToken.status).toBe(400);
    expect(malformedToken.status).toBe(400);
  });

  it('requires a bearer token for protected auth endpoints', async () => {
    const response = await authRequest('GET', '/api/auth/me');

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('UnauthorizedError');
  });
});
