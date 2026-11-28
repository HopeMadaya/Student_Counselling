jest.mock('../src/database/connection', () => ({
  query: jest.fn(),
  getConnection: jest.fn(),
}));

jest.mock('../src/utils/password', () => ({
  hashPassword: jest.fn(),
}));

const pool = require('../src/database/connection');
const { hashPassword } = require('../src/utils/password');
const {
  getUsers,
  createAdminUser,
  updateUser,
  getCounsellorApplications,
  getCounsellorProfiles,
  getCounsellorSchedule,
  reviewCounsellorApplication,
  getCounsellors,
  getAvailableSlots,
  getAppointments,
} = require('../src/controllers/workspaceController');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

describe('admin user management', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('does not expose verification state in the user list', async () => {
    pool.query.mockResolvedValueOnce([[
      { id: 12, email: 'student@example.test', role: 'student', firstName: 'Test', lastName: 'Student', isActive: 1 },
    ]]);
    const response = createResponse();

    await getUsers({ user: { role: 'admin', adminDepartment: 'it' } }, response);

    expect(pool.query.mock.calls[0][0]).not.toMatch(/is_verified/i);
    expect(response.json.mock.calls[0][0].users[0]).not.toHaveProperty('isVerified');
  });

  test('limits Counsellor Manager user listings to counsellor accounts', async () => {
    pool.query.mockResolvedValueOnce([[]]);
    const response = createResponse();

    await getUsers({ user: { role: 'admin', adminDepartment: 'counselling' } }, response);

    expect(pool.query.mock.calls[0][0]).toContain("WHERE role = 'counsellor'");
  });

  test('creates an active admin account with a hashed password and an audit record', async () => {
    hashPassword.mockResolvedValueOnce('bcrypt-hash');
    const connection = {
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
      query: jest.fn()
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ insertId: 33 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
    };
    pool.getConnection.mockResolvedValueOnce(connection);
    const response = createResponse();

    await createAdminUser({
      user: { id: 4, role: 'admin', adminDepartment: 'it' },
      body: {
        firstName: '  Riley ',
        lastName: ' Manager ',
        email: ' New.Manager@Example.Test ',
        password: 'Temporary123!',
        adminDepartment: 'counselling',
      },
      ip: '192.0.2.20',
    }, response);

    expect(hashPassword).toHaveBeenCalledWith('Temporary123!');
    expect(connection.query.mock.calls[1][0]).toContain('is_active, is_verified');
    expect(connection.query.mock.calls[1][1]).toEqual([
      'new.manager@example.test',
      'bcrypt-hash',
      'counselling',
      'Riley',
      'Manager',
    ]);
    expect(JSON.parse(connection.query.mock.calls[2][1][2])).toEqual({
      email: 'new.manager@example.test',
      role: 'admin',
      adminDepartment: 'counselling',
    });
    expect(connection.query.mock.calls[2][1][2]).not.toContain('Temporary123!');
    expect(response.status).toHaveBeenCalledWith(201);
    expect(response.json.mock.calls[0][0].user).not.toHaveProperty('password');
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('rejects admin account creation by a Counsellor Manager', async () => {
    const response = createResponse();

    await createAdminUser({
      user: { id: 4, role: 'admin', adminDepartment: 'counselling' },
      body: {},
    }, response);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('rejects an email that already has an account', async () => {
    hashPassword.mockResolvedValueOnce('bcrypt-hash');
    const connection = {
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
      query: jest.fn().mockResolvedValueOnce([[{ id: 20 }]]),
    };
    pool.getConnection.mockResolvedValueOnce(connection);
    const response = createResponse();

    await createAdminUser({
      user: { id: 4, role: 'admin', adminDepartment: 'it' },
      body: {
        firstName: 'New',
        lastName: 'Manager',
        email: 'existing@example.test',
        password: 'Temporary123!',
        adminDepartment: 'counselling',
      },
    }, response);

    expect(response.status).toHaveBeenCalledWith(409);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.query).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('does not let Counsellor Managers change non-counsellor accounts', async () => {
    const response = createResponse();

    await updateUser({
      params: { id: '12' },
      user: { id: 2, role: 'admin', adminDepartment: 'counselling' },
      body: { role: 'student', isActive: true },
    }, response);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('keeps student notes out of Counsellor Manager appointment listings', async () => {
    pool.query.mockResolvedValueOnce([[]]);
    const response = createResponse();

    await getAppointments({
      user: { role: 'admin', adminDepartment: 'counselling' },
    }, response);

    expect(pool.query.mock.calls[0][0]).toContain('NULL AS studentNotes');
    expect(pool.query.mock.calls[0][0]).toContain('NULL AS reasonCategory');
    expect(pool.query.mock.calls[0][0]).toContain('NULL AS studentEmail');
  });

  test('includes a database-clock upcoming flag in appointment listings', async () => {
    const appointments = [{ id: 1, isUpcoming: 0 }];
    pool.query.mockResolvedValueOnce([appointments]);
    const response = createResponse();

    await getAppointments({
      user: { id: 12, role: 'student' },
    }, response);

    expect(pool.query.mock.calls[0][0]).toContain('s.start_time > UTC_TIMESTAMP() AS isUpcoming');
    expect(response.json.mock.calls[0][0].appointments).toEqual(appointments);
  });

  test('does not expose appointment records to IT admins', async () => {
    const response = createResponse();

    await getAppointments({
      user: { role: 'admin', adminDepartment: 'it' },
    }, response);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('provides counsellor profile and schedule data without case notes', async () => {
    pool.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);
    const profilesResponse = createResponse();
    const scheduleResponse = createResponse();

    await getCounsellorProfiles({}, profilesResponse);
    await getCounsellorSchedule({}, scheduleResponse);

    expect(pool.query.mock.calls[0][0]).not.toMatch(/student_notes|FROM appointments|JOIN appointments/i);
    expect(pool.query.mock.calls[1][0]).not.toMatch(/notes|student/i);
    expect(profilesResponse.json.mock.calls[0][0].counsellors).toEqual([]);
    expect(scheduleResponse.json.mock.calls[0][0].schedule).toEqual([]);
  });

  test('only exposes verified counsellors and their availability to students', async () => {
    pool.query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);
    const counsellorsResponse = createResponse();
    const slotsResponse = createResponse();

    await getCounsellors({}, counsellorsResponse);
    await getAvailableSlots({ query: { counsellorId: '3' } }, slotsResponse);

    expect(pool.query.mock.calls[0][0]).toContain('u.is_verified = 1');
    expect(pool.query.mock.calls[1][0]).toContain('u.is_verified = 1');
  });

  test('prevents assigning the last active IT admin to Counselling', async () => {
    const connection = {
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
      query: jest.fn()
        .mockResolvedValueOnce([[{ id: 12, role: 'admin', adminDepartment: 'it', isVerified: 1 }]])
        .mockResolvedValueOnce([[{ total: 0 }]]),
    };
    pool.getConnection.mockResolvedValueOnce(connection);
    const response = createResponse();

    await updateUser({
      params: { id: '12' },
      user: { id: 2, role: 'admin', adminDepartment: 'it' },
      body: { role: 'admin', adminDepartment: 'counselling', isActive: true },
    }, response);

    expect(response.status).toHaveBeenCalledWith(409);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.query).toHaveBeenCalledTimes(2);
  });

  test('requires a verified account before granting admin access', async () => {
    const connection = {
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
      query: jest.fn().mockResolvedValueOnce([[
        { id: 12, role: 'student', adminDepartment: null, isVerified: 0 },
      ]]),
    };
    pool.getConnection.mockResolvedValueOnce(connection);
    const response = createResponse();

    await updateUser({
      params: { id: '12' },
      user: { id: 1, role: 'admin', adminDepartment: 'it' },
      body: { role: 'admin', adminDepartment: 'counselling', isActive: true },
    }, response);

    expect(response.status).toHaveBeenCalledWith(409);
    expect(response.json.mock.calls[0][0].message).toMatch(/verify its email/i);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.query).toHaveBeenCalledTimes(1);
  });

  test('promotes a verified account to an active Counsellor Manager', async () => {
    const connection = {
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
      query: jest.fn()
        .mockResolvedValueOnce([[
          { id: 12, role: 'student', adminDepartment: null, isVerified: 1 },
        ]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
    };
    pool.getConnection.mockResolvedValueOnce(connection);
    const response = createResponse();

    await updateUser({
      params: { id: '12' },
      user: { id: 1, role: 'admin', adminDepartment: 'it' },
      body: { role: 'admin', adminDepartment: 'counselling', isActive: true },
      ip: '192.0.2.20',
    }, response);

    expect(connection.query.mock.calls[1][1]).toEqual(['admin', 'counselling', 1, 12]);
    expect(response.json.mock.calls[0][0].success).toBe(true);
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('updates role and active state without changing verification state', async () => {
    const connection = {
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
      query: jest.fn()
        .mockResolvedValueOnce([[{ id: 12, role: 'student', adminDepartment: null }]])
        .mockResolvedValueOnce([[{ id: 24 }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
    };
    pool.getConnection.mockResolvedValueOnce(connection);
    const response = createResponse();

    await updateUser({
      params: { id: '12' },
      user: { id: 1 },
      body: { role: 'student', isActive: true, isVerified: false },
    }, response);

    const [updateSql] = connection.query.mock.calls[2];
    const [, auditValues] = connection.query.mock.calls[3];
    expect(updateSql).toBe('UPDATE users SET role = ?, admin_department = ?, is_active = ? WHERE id = ?');
    expect(JSON.parse(auditValues[4])).toEqual({ role: 'student', adminDepartment: null, isActive: true });
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('lists pending counsellor requests without exposing password hashes', async () => {
    pool.query.mockResolvedValueOnce([[
      {
        id: 8,
        email: 'counsellor@example.test',
        firstName: 'Test',
        lastName: 'Counsellor',
        department: 'Student Counselling',
        specialisations: '["Academic Stress"]',
      },
    ]]);
    const response = createResponse();

    await getCounsellorApplications({}, response);

    expect(pool.query.mock.calls[0][0]).not.toMatch(/password_hash/i);
    expect(response.json.mock.calls[0][0].applications[0].specialisations).toEqual(['Academic Stress']);
  });

  test('approves a pending request by creating an active counsellor account and clearing its password hash', async () => {
    const connection = {
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
      query: jest.fn()
        .mockResolvedValueOnce([[
          {
            id: 8,
            email: 'counsellor@example.test',
            password_hash: 'stored-password-hash',
            first_name: 'Test',
            last_name: 'Counsellor',
            department: 'Student Counselling',
            specialisations: '["Academic Stress"]',
            status: 'pending',
          },
        ]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ insertId: 31 }])
        .mockResolvedValueOnce([{ insertId: 14 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
    };
    pool.getConnection.mockResolvedValueOnce(connection);
    const response = createResponse();

    await reviewCounsellorApplication({
      params: { id: '8' },
      user: { id: 1 },
      body: { action: 'approve' },
    }, response);

    expect(connection.query.mock.calls[2][0]).toContain("'counsellor'");
    expect(connection.query.mock.calls[2][1]).toContain('stored-password-hash');
    expect(connection.query.mock.calls[3][1]).toEqual([31, 'Student Counselling', '["Academic Stress"]']);
    expect(connection.query.mock.calls[4][0]).toContain('password_hash = NULL');
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
    expect(response.json.mock.calls[0][0].message).toContain('can now sign in');
  });
});
