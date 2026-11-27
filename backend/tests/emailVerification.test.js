jest.mock('../src/database/connection', () => ({
  getConnection: jest.fn(),
  query: jest.fn(),
}));
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));
jest.mock('../src/utils/password', () => ({
  hashPassword: jest.fn(),
  comparePassword: jest.fn(),
}));
jest.mock('../src/utils/jwt', () => ({
  signToken: jest.fn(() => 'signed-token'),
}));
jest.mock('../src/config', () => ({
  email: {
    host: 'smtp.example.test',
    port: 587,
    secure: false,
    user: 'test-user',
    pass: 'test-password',
    from: 'UCU Test <noreply@example.test>',
  },
  clientUrl: 'http://localhost:5173',
  jwt: { secret: 'test-secret' },
  cookie: { secure: true, sameSite: 'none' },
}));
jest.mock('express-validator', () => ({
  validationResult: () => ({ isEmpty: () => true, array: () => [] }),
}));

const pool = require('../src/database/connection');
const nodemailer = require('nodemailer');
const { hashPassword, comparePassword } = require('../src/utils/password');
const { register, verifyEmail, resendVerification, login } = require('../src/controllers/authController');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    cookie: jest.fn(),
  };
}

function createConnection() {
  return {
    beginTransaction: jest.fn(),
    commit: jest.fn(),
    rollback: jest.fn(),
    release: jest.fn(),
    query: jest.fn(),
  };
}

describe('student email verification', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('sends a verification link without returning its token or creating a session', async () => {
    const registrationConnection = createConnection();
    registrationConnection.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ insertId: 42 }])
      .mockResolvedValueOnce([{ insertId: 12 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    pool.getConnection.mockResolvedValueOnce(registrationConnection);
    hashPassword.mockResolvedValue('password-hash');

    const sendMail = jest.fn().mockResolvedValue({ accepted: ['student.test@example.com'] });
    nodemailer.createTransport.mockReturnValue({ sendMail, close: jest.fn() });
    const registrationResponse = createResponse();

    await register({
      body: {
        role: 'student',
        email: 'student.test@example.com',
        password: 'a-secure-password',
        firstName: 'Test',
        lastName: 'Student',
      },
    }, registrationResponse);

    const registrationPayload = registrationResponse.json.mock.calls[0][0];
    const email = sendMail.mock.calls[0][0];
    const verificationUrl = new URL(email.text.match(/https?:\/\/\S+/)[0]);
    const token = verificationUrl.searchParams.get('token');
    const storedTokenHash = registrationConnection.query.mock.calls
      .find(([sql]) => sql.includes('INSERT INTO email_verification_codes'))[1][1];

    expect(registrationResponse.status).toHaveBeenCalledWith(201);
    expect(registrationPayload.verificationRequired).toBe(true);
    expect(registrationPayload).not.toHaveProperty('token');
    expect(email.to).toBe('student.test@example.com');
    expect(email.subject).toContain('Confirm your UCU Tele-Counselling registration');
    expect(verificationUrl.origin).toBe('http://localhost:5173');
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(storedTokenHash).not.toBe(token);
    expect(storedTokenHash).toHaveLength(64);
    expect(registrationConnection.query.mock.calls.some(([sql]) => sql === 'INSERT INTO students (user_id) VALUES (?)')).toBe(true);
    expect(registrationResponse.cookie).not.toHaveBeenCalled();
  });

  test('verifies a valid email link and authenticates the student', async () => {
    const registrationConnection = createConnection();
    registrationConnection.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ insertId: 42 }])
      .mockResolvedValueOnce([{ insertId: 12 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    const verificationConnection = createConnection();
    verificationConnection.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ insertId: 42 }])
      .mockResolvedValueOnce([{ insertId: 12 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    pool.getConnection
      .mockResolvedValueOnce(registrationConnection)
      .mockResolvedValueOnce(verificationConnection);
    hashPassword.mockResolvedValue('password-hash');
    nodemailer.createTransport.mockReturnValue({
      sendMail: jest.fn().mockResolvedValue({ accepted: ['student.test@example.com'] }),
      close: jest.fn(),
    });

    const registrationResponse = createResponse();
    await register({
      body: {
        role: 'student',
        email: 'student.test@example.com',
        password: 'a-secure-password',
        firstName: 'Test',
        lastName: 'Student',
      },
    }, registrationResponse);
    const email = nodemailer.createTransport.mock.results[0].value.sendMail.mock.calls[0][0];
    const token = new URL(email.text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');

    verificationConnection.query.mockReset();
    verificationConnection.query
      .mockResolvedValueOnce([[
        {
          id: 42,
          email: 'student.test@example.com',
          role: 'student',
          first_name: 'Test',
          last_name: 'Student',
          is_verified: 0,
          token_is_valid: 1,
        },
      ]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    const verificationResponse = createResponse();

    await verifyEmail({ body: { token } }, verificationResponse);

    expect(verificationConnection.commit).toHaveBeenCalledTimes(1);
    expect(verificationResponse.cookie).toHaveBeenCalledWith('token', 'signed-token', expect.objectContaining({
      secure: true,
      sameSite: 'none',
    }));
    expect(verificationResponse.json.mock.calls[0][0].user.isVerified).toBe(true);
  });

  test('denies public admin registration and blocks unverified student login', async () => {
    const registrationResponse = createResponse();
    await register({ body: { role: 'admin' } }, registrationResponse);

    expect(registrationResponse.status).toHaveBeenCalledWith(403);
    expect(pool.getConnection).not.toHaveBeenCalled();

    pool.query.mockResolvedValueOnce([[
      {
        id: 19,
        email: 'student.test@example.com',
        password_hash: 'password-hash',
        role: 'student',
        first_name: 'Test',
        last_name: 'Student',
        is_active: 1,
        is_verified: 0,
      },
    ]]);
    comparePassword.mockResolvedValue(true);
    const loginResponse = createResponse();

    await login({ body: { email: 'student.test@example.com', password: 'a-secure-password' } }, loginResponse);

    expect(loginResponse.status).toHaveBeenCalledWith(403);
    expect(loginResponse.json.mock.calls[0][0].verificationRequired).toBe(true);
    expect(loginResponse.cookie).not.toHaveBeenCalled();
  });

  test('resends a fresh code only after the cooldown and commits the replacement atomically', async () => {
    const connection = createConnection();
    connection.query
      .mockResolvedValueOnce([[
        {
          id: 42,
          email: 'student.test@example.com',
          password_hash: 'password-hash',
          role: 'student',
          first_name: 'Test',
          is_verified: 0,
        },
      ]])
      .mockResolvedValueOnce([[{ isCoolingDown: 0 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    pool.getConnection.mockResolvedValueOnce(connection);
    comparePassword.mockResolvedValue(true);
    const sendMail = jest.fn().mockResolvedValue({ accepted: ['student.test@example.com'] });
    nodemailer.createTransport.mockReturnValue({ sendMail, close: jest.fn() });
    const response = createResponse();

    await resendVerification({
      body: { email: 'student.test@example.com', password: 'a-secure-password' },
    }, response);

    expect(connection.beginTransaction).toHaveBeenCalledTimes(1);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
    expect(connection.query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(connection.query.mock.calls[1][0]).toContain('FOR UPDATE');
    expect(sendMail.mock.calls[0][0].text).toContain('/verify-email?token=');
    expect(response.json.mock.calls[0][0].success).toBe(true);
  });

  test('does not report registration email as sent when SMTP rejects the recipient', async () => {
    const connection = createConnection();
    connection.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ insertId: 42 }])
      .mockResolvedValueOnce([{ insertId: 12 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    pool.getConnection.mockResolvedValueOnce(connection);
    hashPassword.mockResolvedValue('password-hash');
    nodemailer.createTransport.mockReturnValue({
      sendMail: jest.fn().mockResolvedValue({ accepted: [], rejected: ['student.test@example.com'] }),
      close: jest.fn(),
    });
    const response = createResponse();

    await register({
      body: {
        role: 'student',
        email: 'student.test@example.com',
        password: 'a-secure-password',
        firstName: 'Test',
        lastName: 'Student',
      },
    }, response);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json.mock.calls[0][0].verificationPending).toBe(true);
    expect(response.json.mock.calls[0][0].message).toContain('email could not be sent');
  });
});
