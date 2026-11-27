jest.mock('../src/database/connection', () => ({
  query: jest.fn(),
}));

const pool = require('../src/database/connection');
const { getAdminAnalytics } = require('../src/controllers/workspaceController');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

describe('getAdminAnalytics', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('rejects invalid and reversed date ranges before querying', async () => {
    const invalidResponse = createResponse();
    await getAdminAnalytics({ query: { startDate: '2025-02-29', endDate: '2025-03-01' } }, invalidResponse);
    expect(invalidResponse.status).toHaveBeenCalledWith(400);

    const reversedResponse = createResponse();
    await getAdminAnalytics({ query: { startDate: '2025-03-02', endDate: '2025-03-01' } }, reversedResponse);
    expect(reversedResponse.status).toHaveBeenCalledWith(400);

    const oversizedResponse = createResponse();
    await getAdminAnalytics({ query: { startDate: '2024-01-01', endDate: '2025-01-01' } }, oversizedResponse);
    expect(oversizedResponse.status).toHaveBeenCalledWith(400);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('fills empty dates with zeroes and returns no identifying or counselling content', async () => {
    pool.query
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[], []]);
    const response = createResponse();

    await getAdminAnalytics({ query: { startDate: '2025-03-01', endDate: '2025-03-03' } }, response);

    const payload = response.json.mock.calls[0][0].analytics;
    expect(payload.sessionsByDate).toEqual([
      { date: '2025-03-01', count: 0 },
      { date: '2025-03-02', count: 0 },
      { date: '2025-03-03', count: 0 },
    ]);
    expect(payload.appointmentCountsByStatus).toHaveLength(6);
    expect(payload.finishedSessions).toBe(0);
    expect(payload.averageDurationSeconds).toBe(0);
    expect(JSON.stringify(payload)).not.toMatch(/student|name|notes|counselling content/i);
  });

  test('aggregates session completion and duration across the selected range', async () => {
    pool.query
      .mockResolvedValueOnce([[
        { sessionDate: '2025-03-01', sessionCount: 2, finishedSessions: 1, durationSecondsTotal: 600, durationSampleCount: 1 },
        { sessionDate: '2025-03-03', sessionCount: 1, finishedSessions: 1, durationSecondsTotal: 1200, durationSampleCount: 1 },
      ], []])
      .mockResolvedValueOnce([[
        { appointmentMonth: '2025-03', status: 'completed', appointmentCount: 2 },
        { appointmentMonth: '2025-03', status: 'cancelled', appointmentCount: 1 },
      ], []]);
    const response = createResponse();

    await getAdminAnalytics({ query: { startDate: '2025-03-01', endDate: '2025-03-03' } }, response);

    const payload = response.json.mock.calls[0][0].analytics;
    expect(payload.totalSessions).toBe(3);
    expect(payload.finishedSessions).toBe(2);
    expect(payload.averageDurationSeconds).toBe(900);
    expect(payload.sessionsByDate).toEqual([
      { date: '2025-03-01', count: 2 },
      { date: '2025-03-02', count: 0 },
      { date: '2025-03-03', count: 1 },
    ]);
    expect(payload.appointmentCountsByStatus.find((item) => item.status === 'completed').count).toBe(2);
    expect(payload.monthlyBreakdown).toEqual([{
      month: '2025-03',
      totalSessions: 3,
      finishedSessions: 2,
      averageDurationSeconds: 900,
      appointmentCountsByStatus: [
        { status: 'pending', count: 0 },
        { status: 'confirmed', count: 0 },
        { status: 'rescheduled', count: 0 },
        { status: 'cancelled', count: 1 },
        { status: 'completed', count: 2 },
        { status: 'declined', count: 0 },
      ],
    }]);
  });
});
