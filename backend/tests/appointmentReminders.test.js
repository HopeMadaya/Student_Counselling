jest.mock('../src/database/connection', () => ({
  query: jest.fn().mockResolvedValue([[]]),
}));
jest.mock('../src/utils/appointmentEmail', () => ({
  sendAppointmentStatusEmails: jest.fn(),
}));

const pool = require('../src/database/connection');
const { sendAppointmentStatusEmails } = require('../src/utils/appointmentEmail');
const { sendAppointmentReminders } = require('../src/utils/appointmentReminders');

describe('appointment reminder schedule', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pool.query.mockResolvedValue([[]]);
  });

  test('uses UTC database time to select both reminder windows for UTC appointment slots', async () => {
    await sendAppointmentReminders();

    expect(pool.query).toHaveBeenCalledTimes(2);
    const [thirtyMinuteSql, thirtyMinuteParams] = pool.query.mock.calls[0];
    expect(thirtyMinuteSql).toContain('DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND)');
    expect(thirtyMinuteSql).toContain('LOWER(l.recipient_email) = LOWER(su.email)');
    expect(thirtyMinuteSql).toContain('LOWER(l.recipient_email) = LOWER(cu.email)');
    expect(thirtyMinuteSql).not.toContain('DATE_ADD(NOW(),');
    expect(thirtyMinuteParams).toEqual([
      29 * 60 + 30,
      30 * 60 + 30,
      'appointment_reminder_30_minutes',
      'appointment_reminder_30_minutes',
    ]);

    const [, tenMinuteParams] = pool.query.mock.calls[1];
    expect(tenMinuteParams).toEqual([
      9 * 60 + 30,
      10 * 60 + 30,
      'appointment_reminder_10_minutes',
      'appointment_reminder_10_minutes',
    ]);
  });

  test('retries the reminder for recipients who have not received it yet', async () => {
    pool.query.mockImplementation(async (sql, params) => (
      params[2] === 'appointment_reminder_30_minutes'
        ? [[{
          appointmentId: 31,
          studentEmail: 'student@example.test',
          studentFirstName: 'Sam',
          counsellorEmail: 'counsellor@example.test',
          counsellorFirstName: 'Alex',
          scheduledStartTime: '2099-03-01 10:00:00',
          scheduledEndTime: '2099-03-01 11:00:00',
        }]]
        : [[]]
    ));

    await sendAppointmentReminders();

    expect(sendAppointmentStatusEmails).toHaveBeenCalledTimes(1);
    expect(sendAppointmentStatusEmails).toHaveBeenCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'reminder_30_minutes',
      skipSentRecipients: true,
    }));
  });
});
