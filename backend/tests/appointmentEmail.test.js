jest.mock('../src/database/connection', () => ({
  query: jest.fn().mockResolvedValue([{ insertId: 1 }]),
}));
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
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
}));

const pool = require('../src/database/connection');
const nodemailer = require('nodemailer');
const { sendAppointmentStatusEmails } = require('../src/utils/appointmentEmail');

const appointmentDetails = {
  appointmentId: 31,
  event: 'requested',
  student: { email: 'student@example.test', firstName: 'Sam' },
  counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
  scheduledStartTime: '2025-03-01 10:00:00',
  scheduledEndTime: '2025-03-01 11:00:00',
};

describe('appointment email notifications', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pool.query.mockResolvedValue([{ insertId: 1 }]);
  });

  test('sends and logs the appointment update separately for both participants', async () => {
    const sendMail = jest.fn()
      .mockResolvedValueOnce({ accepted: ['student@example.test'] })
      .mockResolvedValueOnce({ accepted: ['counsellor@example.test'] });
    const close = jest.fn();
    nodemailer.createTransport.mockReturnValue({ sendMail, close });

    const result = await sendAppointmentStatusEmails(appointmentDetails);

    expect(result).toEqual({ status: 'sent', sentCount: 2, failedCount: 0 });
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sendMail.mock.calls.map(([mail]) => mail.to)).toEqual([
      'student@example.test',
      'counsellor@example.test',
    ]);
    expect(sendMail.mock.calls[0][0].text).toContain('appointment request has been submitted');
    expect(sendMail.mock.calls[0][0].text).not.toMatch(/reason|notes|counselling content/i);
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls.every(([sql, values]) => sql.includes('INSERT INTO email_logs')
      && values[2] === 'appointment_requested' && values[3] === 'sent' && values[5] === 31)).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test('reports partial delivery and still attempts the second account', async () => {
    const sendMail = jest.fn()
      .mockRejectedValueOnce(new Error('SMTP unavailable'))
      .mockResolvedValueOnce({ accepted: ['counsellor@example.test'] });
    nodemailer.createTransport.mockReturnValue({ sendMail, close: jest.fn() });

    const result = await sendAppointmentStatusEmails(appointmentDetails);

    expect(result).toEqual({ status: 'partial', sentCount: 1, failedCount: 1 });
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls.map(([, values]) => values[3])).toEqual(['failed', 'sent']);
  });

  test('declined reschedules include the original rather than proposed appointment time', async () => {
    const sendMail = jest.fn().mockResolvedValue({ accepted: ['student@example.test'] });
    nodemailer.createTransport.mockReturnValue({ sendMail, close: jest.fn() });

    await sendAppointmentStatusEmails({
      ...appointmentDetails,
      event: 'reschedule_declined',
      proposedStartTime: '2025-03-01 15:00:00',
      proposedEndTime: '2025-03-01 16:00:00',
    });

    const emailText = sendMail.mock.calls[0][0].text;
    const originalStart = new Intl.DateTimeFormat('en-UG', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Africa/Kampala',
    }).format(new Date('2025-03-01T10:00:00Z'));
    const proposedStart = new Intl.DateTimeFormat('en-UG', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Africa/Kampala',
    }).format(new Date('2025-03-01T15:00:00Z'));

    expect(emailText).toContain(originalStart);
    expect(emailText).not.toContain(proposedStart);
  });

  test('sends and labels a 30-minute appointment reminder', async () => {
    const sendMail = jest.fn()
      .mockResolvedValueOnce({ accepted: ['student@example.test'] })
      .mockResolvedValueOnce({ accepted: ['counsellor@example.test'] });
    nodemailer.createTransport.mockReturnValue({ sendMail, close: jest.fn() });

    const result = await sendAppointmentStatusEmails({
      ...appointmentDetails,
      event: 'reminder_30_minutes',
    });

    expect(result).toEqual({ status: 'sent', sentCount: 2, failedCount: 0 });
    expect(sendMail.mock.calls[0][0].text).toContain('starts in approximately 30 minutes');
    expect(pool.query.mock.calls.every(([, values]) =>
      values[2] === 'appointment_reminder_30_minutes'
    )).toBe(true);
  });

  test('retries a reminder only for the participant without a sent email log', async () => {
    const sendMail = jest.fn().mockResolvedValue({ accepted: ['counsellor@example.test'] });
    nodemailer.createTransport.mockReturnValue({ sendMail, close: jest.fn() });
    pool.query.mockImplementation(async (sql) => {
      if (sql.includes('SELECT recipient_email')) {
        return [[{ recipient_email: 'STUDENT@example.test' }]];
      }
      return [{ insertId: 1 }];
    });

    const result = await sendAppointmentStatusEmails({
      ...appointmentDetails,
      event: 'reminder_10_minutes',
      skipSentRecipients: true,
    });

    expect(result).toEqual({ status: 'sent', sentCount: 2, failedCount: 0 });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe('counsellor@example.test');
    expect(pool.query).toHaveBeenCalledTimes(2);
  });

  test('reports and logs both failures when SMTP cannot be configured', async () => {
    const logError = jest.spyOn(console, 'error').mockImplementation(() => {});
    nodemailer.createTransport.mockImplementation(() => {
      throw new Error('SMTP settings are missing');
    });

    const result = await sendAppointmentStatusEmails(appointmentDetails);

    expect(result).toEqual({ status: 'failed', sentCount: 0, failedCount: 2 });
    expect(pool.query.mock.calls.map(([, values]) => values[3])).toEqual(['failed', 'failed']);
    expect(logError).toHaveBeenCalled();
    logError.mockRestore();
  });
});
