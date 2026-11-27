jest.mock('../src/database/connection', () => ({
  query: jest.fn(),
}));

const pool = require('../src/database/connection');
const {
  getAdminSecurityAnalytics,
  getAdminSystemHealth,
  getAdminLoginAttempts,
  getCounsellorAnalytics,
  getCounsellorActivityDetails,
  getAdminAppointmentDetails,
} = require('../src/controllers/workspaceController');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

describe('admin security analytics', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('rejects invalid date ranges before querying login or account data', async () => {
    const response = createResponse();
    await getAdminSecurityAnalytics({ query: { startDate: '2025-02-29', endDate: '2025-03-01' } }, response);
    expect(response.status).toHaveBeenCalledWith(400);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('fills empty login dates and returns explicit review thresholds', async () => {
    pool.query
      .mockResolvedValueOnce([[{ attempts: 0, successes: null, failures: null }], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[
        { role: 'student', outcome: 'success', attemptCount: 2 },
        { role: 'counsellor', outcome: 'failure', attemptCount: 1 },
        { role: 'admin', outcome: 'success', attemptCount: 1 },
        { role: 'unknown', outcome: 'failure', attemptCount: 3 },
      ], []]);
    const response = createResponse();

    await getAdminSecurityAnalytics({ query: { startDate: '2025-03-01', endDate: '2025-03-03' } }, response);

    const analytics = response.json.mock.calls[0][0].analytics;
    expect(analytics.loginAttemptsByDate).toEqual([
      { date: '2025-03-01', successes: 0, failures: 0 },
      { date: '2025-03-02', successes: 0, failures: 0 },
      { date: '2025-03-03', successes: 0, failures: 0 },
    ]);
    expect(analytics.totals).toEqual({ attempts: 0, successes: 0, failures: 0, suspiciousPatterns: 0 });
    expect(analytics.loginAttemptsByRole).toEqual([
      { role: 'student', successes: 2, failures: 0 },
      { role: 'counsellor', successes: 0, failures: 1 },
      { role: 'admin', successes: 1, failures: 0 },
      { role: 'unknown', successes: 0, failures: 3 },
    ]);
    expect(analytics.suspiciousThresholds).toMatchObject({
      accountFailuresIn15Minutes: 5,
      ipFailuresIn15Minutes: 10,
      distinctAccountsForIpPattern: 3,
    });
  });

  test('flags repeated account and multi-account IP patterns with source records', async () => {
    pool.query
      .mockResolvedValueOnce([[{ attempts: 15, successes: 2, failures: 13 }], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[
        { email: 'account@example.test', sourceIp: '192.0.2.5', failures: 5, bucketStart: '2025-03-01 09:00:00' },
      ], []])
      .mockResolvedValueOnce([[
        { sourceIp: '192.0.2.9', failures: 10, distinctAccounts: 3, bucketStart: '2025-03-01 09:00:00' },
      ], []])
      .mockResolvedValueOnce([[], []]);
    const response = createResponse();

    await getAdminSecurityAnalytics({ query: { startDate: '2025-03-01', endDate: '2025-03-01' } }, response);

    const analytics = response.json.mock.calls[0][0].analytics;
    expect(analytics.suspiciousActivities).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'repeated_account_failures', email: 'account@example.test', failures: 5 }),
      expect.objectContaining({ type: 'multiple_accounts_from_ip', sourceIp: '192.0.2.9', distinctAccounts: 3 }),
    ]));
    expect(pool.query.mock.calls[3][0]).toContain('HAVING COUNT(*) >= 5');
    expect(pool.query.mock.calls[4][0]).toContain('HAVING COUNT(*) >= 10 AND COUNT(DISTINCT email) >= 3');
  });

  test('reports API and database health without exposing diagnostics publicly through this controller', async () => {
    pool.query.mockResolvedValueOnce([[{ health: 1 }], []]);
    const response = createResponse();

    await getAdminSystemHealth({}, response);

    expect(response.json.mock.calls[0][0].health).toMatchObject({
      api: 'healthy',
      database: 'healthy',
    });
    expect(response.json.mock.calls[0][0].health.memoryBytes.heapUsed).toEqual(expect.any(Number));
  });

  test('applies parameterized outcome, date, account, and IP filters to login records', async () => {
    pool.query.mockResolvedValueOnce([[], []]);
    const response = createResponse();

    await getAdminLoginAttempts({
      query: {
        startDate: '2025-03-01',
        endDate: '2025-03-02',
        date: '2025-03-02',
        outcome: 'failure',
        email: 'account@example.test',
        sourceIp: '192.0.2.5',
        role: 'counsellor',
      },
    }, response);

    expect(pool.query.mock.calls[0][0]).toContain('DATE(la.created_at) = ?');
    expect(pool.query.mock.calls[0][1]).toEqual([
      '2025-03-01 00:00:00',
      '2025-03-02 00:00:00',
      'failure',
      '2025-03-02',
      'account@example.test',
      '192.0.2.5',
      'counsellor',
    ]);
  });
});

describe('counsellor manager activity analytics', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('aggregates counselor appointment and session data with zero-filled dates', async () => {
    pool.query
      .mockResolvedValueOnce([[
        {
          counsellorId: 7,
          userId: 17,
          firstName: 'Casey',
          lastName: 'Counsellor',
          email: 'casey@example.test',
          accountActive: 1,
          department: 'Student Counselling',
          title: 'Counsellor',
        },
      ], []])
      .mockResolvedValueOnce([[
        { counsellorId: 7, status: 'completed', appointmentCount: 2 },
        { counsellorId: 7, status: 'cancelled', appointmentCount: 1 },
      ], []])
      .mockResolvedValueOnce([[
        {
          counsellorId: 7,
          sessionDate: '2025-03-01',
          sessionCount: 2,
          finishedSessions: 1,
          durationSecondsTotal: 600,
          durationSampleCount: 1,
        },
      ], []]);
    const response = createResponse();

    await getCounsellorAnalytics({ query: { startDate: '2025-03-01', endDate: '2025-03-02' } }, response);

    const analytics = response.json.mock.calls[0][0].analytics;
    expect(analytics.totals).toEqual({
      appointments: 3,
      sessionsStarted: 2,
      finishedSessions: 1,
      averageDurationSeconds: 600,
    });
    expect(analytics.sessionsByDate).toEqual([
      { date: '2025-03-01', count: 2 },
      { date: '2025-03-02', count: 0 },
    ]);
    expect(analytics.counsellors[0]).toMatchObject({
      counsellorId: 7,
      appointments: 3,
      sessionsStarted: 2,
      finishedSessions: 1,
      averageDurationSeconds: 600,
    });
    expect(JSON.stringify(analytics)).not.toMatch(/studentNotes|studentEmail|reasonCategory|counselling content/i);
  });

  test('includes student identity/contact only in manager appointment drill-downs', async () => {
    pool.query.mockResolvedValueOnce([[
      {
        appointmentId: 12,
        status: 'completed',
        scheduledStartTime: '2025-03-01 10:00:00',
        scheduledEndTime: '2025-03-01 11:00:00',
        counsellorId: 7,
        counsellorFirstName: 'Casey',
        counsellorLastName: 'Counsellor',
        counsellorEmail: 'casey@example.test',
        studentFirstName: 'Jordan',
        studentLastName: 'Student',
        studentEmail: 'jordan@example.test',
        studentPhone: '+256700000000',
        sessionStartedAt: '2025-03-01 10:02:00',
        sessionEndedAt: '2025-03-01 10:32:00',
        durationSeconds: 1800,
      },
    ], []]);
    const response = createResponse();

    await getCounsellorActivityDetails({
      query: { startDate: '2025-03-01', endDate: '2025-03-01', counsellorId: '7', eventType: 'session' },
    }, response);

    expect(response.json.mock.calls[0][0].details[0]).toMatchObject({
      studentFirstName: 'Jordan',
      studentEmail: 'jordan@example.test',
      studentPhone: '+256700000000',
      counsellorEmail: 'casey@example.test',
    });
    expect(pool.query.mock.calls[0][0]).toContain('su.email AS studentEmail');
    expect(pool.query.mock.calls[0][0]).not.toMatch(/student_notes|reason_category|cancellation_reason|room_id/i);
    expect(response.json.mock.calls[0][0].privacy).toMatch(/notes, reasons, and counselling content are excluded/i);
  });

  test('rejects an out-of-range date filter without running the detail query', async () => {
    const response = createResponse();
    await getCounsellorActivityDetails({
      query: { startDate: '2025-03-01', endDate: '2025-03-02', date: '2025-03-03' },
    }, response);
    expect(response.status).toHaveBeenCalledWith(400);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('shows appointment source records to IT without selecting student identity', async () => {
    pool.query.mockResolvedValueOnce([[
      {
        appointmentId: 12,
        status: 'completed',
        appointmentCreatedAt: '2025-03-01 09:00:00',
        appointmentUpdatedAt: '2025-03-01 11:00:00',
        scheduledStartTime: '2025-03-01 10:00:00',
        scheduledEndTime: '2025-03-01 11:00:00',
        counsellorId: 7,
        counsellorUserId: 17,
        counsellorFirstName: 'Casey',
        counsellorLastName: 'Counsellor',
        counsellorEmail: 'casey@example.test',
        counsellorActive: 1,
        sessionId: 4,
        sessionStartedAt: '2025-03-01 10:02:00',
        sessionEndedAt: '2025-03-01 10:32:00',
        sessionUpdatedAt: '2025-03-01 10:32:00',
        durationSeconds: 1800,
      },
    ], []]);
    const response = createResponse();

    await getAdminAppointmentDetails({
      user: { role: 'admin', adminDepartment: 'it' },
      query: { startDate: '2025-03-01', endDate: '2025-03-02', status: 'completed' },
    }, response);

    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('a.created_at AS appointmentCreatedAt');
    expect(sql).toContain('a.updated_at AS appointmentUpdatedAt');
    expect(sql).toContain('cs.started_at AS sessionStartedAt');
    expect(sql).not.toMatch(/JOIN students|student_number|su\.email|su\.phone|student_notes|reason_category|cancellation_reason/i);
    expect(params).toEqual(['2025-03-01 00:00:00', '2025-03-02 00:00:00', 'completed']);
    expect(response.json.mock.calls[0][0].appointments[0]).toMatchObject({
      appointmentId: 12,
      status: 'completed',
      counsellorEmail: 'casey@example.test',
    });
    expect(response.json.mock.calls[0][0].studentIdentityIncluded).toBe(false);
  });

  test('includes student contact details only for Counsellor Manager appointment drill-downs', async () => {
    pool.query.mockResolvedValueOnce([[], []]);
    const response = createResponse();

    await getAdminAppointmentDetails({
      user: { role: 'admin', adminDepartment: 'counselling' },
      query: { startDate: '2025-03-01', endDate: '2025-03-01' },
    }, response);

    expect(pool.query.mock.calls[0][0]).toContain('JOIN students st');
    expect(pool.query.mock.calls[0][0]).toContain('su.email AS studentEmail');
    expect(pool.query.mock.calls[0][0]).toContain('su.phone AS studentPhone');
    expect(pool.query.mock.calls[0][0]).not.toMatch(/student_notes|reason_category|cancellation_reason|room_id/i);
    expect(response.json.mock.calls[0][0].studentIdentityIncluded).toBe(true);
  });
});
