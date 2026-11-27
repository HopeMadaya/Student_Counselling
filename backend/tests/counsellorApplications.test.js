jest.mock('../src/database/connection', () => ({
  getConnection: jest.fn(),
}));
jest.mock('../src/utils/password', () => ({
  hashPassword: jest.fn(),
}));
jest.mock('express-validator', () => ({
  validationResult: () => ({ isEmpty: () => true, array: () => [] }),
}));

const pool = require('../src/database/connection');
const { hashPassword } = require('../src/utils/password');
const { registerCounsellorApplication } = require('../src/controllers/authController');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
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

describe('counsellor account requests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('stores a password hash in a pending request without creating an account', async () => {
    const connection = createConnection();
    connection.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([{ insertId: 5 }]);
    pool.getConnection.mockResolvedValueOnce(connection);
    hashPassword.mockResolvedValue('stored-password-hash');
    const response = createResponse();

    await registerCounsellorApplication({
      body: {
        email: 'counsellor@example.test',
        password: 'a-secure-password',
        firstName: 'Test',
        lastName: 'Counsellor',
        department: 'Student Counselling',
        jobSpecialisation: 'Academic Stress',
      },
    }, response);

    const [insertSql, insertValues] = connection.query.mock.calls[2];
    expect(insertSql).toContain('INSERT INTO counsellor_applications');
    expect(insertValues).toContain('stored-password-hash');
    expect(insertValues).not.toContain('a-secure-password');
    expect(connection.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO users'))).toBe(false);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(response.status).toHaveBeenCalledWith(201);
    expect(response.json.mock.calls[0][0].message).toContain('staff review');
  });
});
