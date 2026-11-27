jest.mock('../src/database/connection', () => ({
  query: jest.fn(),
}));
jest.mock('../src/utils/password', () => ({
  comparePassword: jest.fn(),
}));
jest.mock('../src/utils/jwt', () => ({
  signToken: jest.fn(() => 'signed-token'),
}));
jest.mock('../src/config', () => ({
  cookie: { secure: true, sameSite: 'none' },
}));

const pool = require('../src/database/connection');
const { comparePassword } = require('../src/utils/password');
const { login, recordRateLimitedLoginAttempt } = require('../src/controllers/authController');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    cookie: jest.fn(),
  };
}

describe('counsellor sign in', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('authenticates with email and password without requiring profile fields', async () => {
    pool.query
      .mockResolvedValueOnce([[
        {
          id: 27,
          email: 'counsellor@example.test',
          password_hash: 'password-hash',
          role: 'counsellor',
          first_name: 'Test',
          last_name: 'Counsellor',
          is_active: 1,
          is_verified: 1,
        },
      ]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    comparePassword.mockResolvedValue(true);
    const response = createResponse();

    await login({
      body: { email: 'counsellor@example.test', password: 'a-secure-password' },
    }, response);

    expect(response.json.mock.calls[0][0].success).toBe(true);
    expect(response.cookie).toHaveBeenCalledWith('token', 'signed-token', expect.objectContaining({
      secure: true,
      sameSite: 'none',
    }));
    expect(pool.query).toHaveBeenCalledTimes(3);
    expect(pool.query.mock.calls[1][0]).toContain('UPDATE users SET last_login');
    expect(pool.query.mock.calls[2][0]).toContain('INSERT INTO login_attempts');
    expect(pool.query.mock.calls[2][1]).toEqual([
      27,
      'counsellor@example.test',
      null,
      null,
      'success',
      null,
    ]);
  });

  test('records an unknown-account failure without recording the password', async () => {
    pool.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    const response = createResponse();

    await login({
      body: { email: 'unknown@example.test', password: 'a-secure-password' },
      ip: '192.0.2.10',
      headers: { 'user-agent': 'test-client' },
    }, response);

    expect(response.status).toHaveBeenCalledWith(401);
    expect(pool.query.mock.calls[1][0]).toContain('INSERT INTO login_attempts');
    expect(pool.query.mock.calls[1][1]).toEqual([
      null,
      'unknown@example.test',
      '192.0.2.10',
      'test-client',
      'failure',
      'account_not_found',
    ]);
    expect(pool.query.mock.calls[1][1]).not.toContain('a-secure-password');
  });

  test('records unverified-account failures before returning the verification response', async () => {
    pool.query
      .mockResolvedValueOnce([[
        {
          id: 27,
          email: 'student@example.test',
          password_hash: 'password-hash',
          role: 'student',
          first_name: 'Test',
          last_name: 'Student',
          is_active: 1,
          is_verified: 0,
        },
      ]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    comparePassword.mockResolvedValue(true);
    const response = createResponse();

    await login({
      body: { email: 'student@example.test', password: 'a-secure-password' },
    }, response);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(pool.query.mock.calls[1][1][4]).toBe('failure');
    expect(pool.query.mock.calls[1][1][5]).toBe('unverified_account');
  });

  test('records inactive-account failures without checking the password', async () => {
    pool.query
      .mockResolvedValueOnce([[
        {
          id: 27,
          email: 'inactive@example.test',
          password_hash: 'password-hash',
          role: 'counsellor',
          is_active: 0,
          is_verified: 1,
        },
      ]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    const response = createResponse();

    await login({
      body: { email: 'inactive@example.test', password: 'a-secure-password' },
    }, response);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(comparePassword).not.toHaveBeenCalled();
    expect(pool.query.mock.calls[1][1][5]).toBe('inactive_account');
  });

  test('records rate-limited requests with the request metadata and no credentials', async () => {
    pool.query.mockResolvedValueOnce([{ affectedRows: 1 }]);

    await recordRateLimitedLoginAttempt({
      body: { email: 'blocked@example.test', password: 'do-not-store' },
      ip: '192.0.2.15',
      get: () => 'test-agent',
    });

    expect(pool.query.mock.calls[0][1]).toEqual([
      null,
      'blocked@example.test',
      '192.0.2.15',
      'test-agent',
      'failure',
      'rate_limited',
    ]);
    expect(pool.query.mock.calls[0][1]).not.toContain('do-not-store');
  });
});
