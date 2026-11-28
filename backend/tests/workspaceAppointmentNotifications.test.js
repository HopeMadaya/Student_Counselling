jest.mock('../src/database/connection', () => ({
  getConnection: jest.fn(),
  query: jest.fn(),
}));
jest.mock('../src/utils/appointmentEmail', () => ({
  sendAppointmentStatusEmails: jest.fn().mockResolvedValue({
    status: 'sent',
    sentCount: 2,
    failedCount: 0,
  }),
}));
jest.mock('../src/sockets/realtime', () => ({
  notifyUser: jest.fn(),
  notifyAvailabilityChanged: jest.fn(),
}));

const pool = require('../src/database/connection');
const { sendAppointmentStatusEmails } = require('../src/utils/appointmentEmail');
const {
  createAppointment,
  updateAppointment,
  requestReschedule,
  reviewReschedule,
} = require('../src/controllers/workspaceController');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

function createConnection(queryResult) {
  return {
    beginTransaction: jest.fn(),
    commit: jest.fn(),
    rollback: jest.fn(),
    release: jest.fn(),
    query: jest.fn(queryResult),
  };
}

function insertResult(insertId = 1) {
  return [{ insertId, affectedRows: 1 }];
}

describe('appointment email event integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('sends appointment request email to both student and counsellor after booking', async () => {
    const conn = createConnection(async (sql) => {
      if (sql.includes('SELECT st.id, u.email')) return [[{ id: 4, email: 'student@example.test', firstName: 'Sam' }]];
      if (sql.includes('SELECT s.id, s.counsellor_id')) {
        expect(sql).toContain('? > UTC_TIMESTAMP()');
        expect(sql).toContain('u.is_verified = 1');
        return [[{
          id: 8,
          counsellor_id: 3,
          status: 'available',
          start_time: '2099-03-01 10:00:00',
          end_time: '2099-03-01 11:00:00',
          counsellor_user_id: 20,
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
        }]];
      }
      if (sql.includes('INSERT INTO appointments')) return insertResult(31);
      return insertResult();
    });
    pool.getConnection.mockResolvedValue(conn);
    const response = createResponse();

    await createAppointment({
      user: { id: 10, role: 'student' },
      body: { slotId: 8, startTime: '2099-03-01T10:00:00.000Z', reasonCategory: 'Academic stress', studentNotes: '' },
      ip: '127.0.0.1',
    }, response);

    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(conn.query.mock.calls.some(([sql]) => sql.includes("VALUES (?, ?, ?, 'pending', ?, ?)"))).toBe(true);
    expect(response.status).toHaveBeenCalledWith(201);
    expect(sendAppointmentStatusEmails).toHaveBeenCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'requested',
      student: { email: 'student@example.test', firstName: 'Sam' },
      counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
      scheduledStartTime: '2099-03-01 10:00:00',
      scheduledEndTime: '2099-03-01 11:00:00',
    }));
    expect(response.json.mock.calls[0][0].emailNotifications.sentCount).toBe(2);
  });

  test('sends an approval email to both participants when a counsellor confirms a request', async () => {
    const conn = createConnection(async (sql) => {
      if (sql.includes('SELECT a.id, a.status, a.slot_id')) {
        return [[{
          id: 31,
          status: 'pending',
          slot_id: 8,
          student_user_id: 10,
          counsellor_user_id: 20,
          student_email: 'student@example.test',
          student_first_name: 'Sam',
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
          scheduled_start_time: '2099-03-01 10:00:00',
          scheduled_end_time: '2099-03-01 11:00:00',
        }]];
      }
      return insertResult();
    });
    pool.getConnection.mockResolvedValue(conn);
    const response = createResponse();

    await updateAppointment({
      user: { id: 20, role: 'counsellor' },
      params: { id: '31' },
      body: { action: 'approve' },
      ip: '127.0.0.1',
    }, response);

    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(conn.query.mock.calls.some(([sql, values]) =>
      sql.includes('UPDATE appointments SET status = ? WHERE id = ?')
      && values[0] === 'confirmed'
    )).toBe(true);
    expect(sendAppointmentStatusEmails).toHaveBeenCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'approved',
      student: { email: 'student@example.test', firstName: 'Sam' },
      counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
      scheduledStartTime: '2099-03-01 10:00:00',
      scheduledEndTime: '2099-03-01 11:00:00',
    }));
    expect(response.json.mock.calls[0][0].status).toBe('confirmed');
  });

  test('rejects a slot the database reports as no longer in the future', async () => {
    const conn = createConnection(async (sql) => {
      if (sql.includes('SELECT st.id, u.email')) return [[{ id: 4, email: 'student@example.test', firstName: 'Sam' }]];
      if (sql.includes('SELECT s.id, s.counsellor_id')) {
        expect(sql).toContain('? > UTC_TIMESTAMP()');
        return [[]];
      }
      return insertResult();
    });
    pool.getConnection.mockResolvedValue(conn);
    const response = createResponse();

    await createAppointment({
      user: { id: 10, role: 'student' },
      body: { slotId: 8, startTime: '2099-03-01T10:00:00.000Z', reasonCategory: 'Academic stress', studentNotes: '' },
      ip: '127.0.0.1',
    }, response);

    expect(response.status).toHaveBeenCalledWith(409);
    expect(conn.rollback).toHaveBeenCalledTimes(1);
    expect(conn.commit).not.toHaveBeenCalled();
    expect(sendAppointmentStatusEmails).not.toHaveBeenCalled();
  });

  test('books the selected hour and preserves remaining availability', async () => {
    const conn = createConnection(async (sql) => {
      if (sql.includes('SELECT st.id, u.email')) return [[{ id: 4, email: 'student@example.test', firstName: 'Sam' }]];
      if (sql.includes('SELECT s.id, s.counsellor_id')) {
        return [[{
          id: 8,
          counsellor_id: 3,
          status: 'available',
          start_time: '2099-03-01 09:00:00',
          end_time: '2099-03-01 13:00:00',
          notes: null,
          counsellor_user_id: 20,
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
        }]];
      }
      if (sql.includes('INSERT INTO appointments')) return insertResult(31);
      return insertResult();
    });
    pool.getConnection.mockResolvedValue(conn);
    const response = createResponse();

    await createAppointment({
      user: { id: 10, role: 'student' },
      body: { slotId: 8, startTime: '2099-03-01T10:00:00.000Z', reasonCategory: 'Exam anxiety', studentNotes: '' },
      ip: '127.0.0.1',
    }, response);

    expect(conn.query).toHaveBeenCalledWith(
      expect.stringContaining("SET start_time = ?, end_time = ?, status = 'booked'"),
      ['2099-03-01 10:00:00', '2099-03-01 11:00:00', 8]
    );
    expect(conn.query).toHaveBeenCalledWith(
      expect.stringContaining("VALUES (?, ?, ?, 'available', ?)"),
      [3, '2099-03-01 09:00:00', '2099-03-01 10:00:00', null]
    );
    expect(conn.query).toHaveBeenCalledWith(
      expect.stringContaining("VALUES (?, ?, ?, 'available', ?)"),
      [3, '2099-03-01 11:00:00', '2099-03-01 13:00:00', null]
    );
    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(response.status).toHaveBeenCalledWith(201);
  });

  test('sends cancellation email to both participants after cancellation commits', async () => {
    const conn = createConnection(async (sql) => {
      if (sql.includes('SELECT a.id, a.status, a.slot_id')) {
        return [[{
          id: 31,
          status: 'confirmed',
          slot_id: 8,
          student_user_id: 10,
          counsellor_user_id: 20,
          student_email: 'student@example.test',
          student_first_name: 'Sam',
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
          scheduled_start_time: '2099-03-01 10:00:00',
          scheduled_end_time: '2099-03-01 11:00:00',
        }]];
      }
      if (sql.includes('SELECT id, proposed_slot_id')) return [[]];
      return insertResult();
    });
    pool.getConnection.mockResolvedValue(conn);
    const response = createResponse();

    await updateAppointment({
      user: { id: 10, role: 'student' },
      params: { id: '31' },
      body: { action: 'cancel' },
      ip: '127.0.0.1',
    }, response);

    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(sendAppointmentStatusEmails).toHaveBeenCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'cancelled',
      student: { email: 'student@example.test', firstName: 'Sam' },
      counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
    }));
  });

  test('sends completion email to both participants after completion commits', async () => {
    const conn = createConnection(async (sql) => {
      if (sql.includes('SELECT a.id, a.status, a.slot_id')) {
        return [[{
          id: 31,
          status: 'confirmed',
          slot_id: 8,
          student_user_id: 10,
          counsellor_user_id: 20,
          student_email: 'student@example.test',
          student_first_name: 'Sam',
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
          scheduled_start_time: '2099-03-01 10:00:00',
          scheduled_end_time: '2099-03-01 11:00:00',
        }]];
      }
      return insertResult();
    });
    pool.getConnection.mockResolvedValue(conn);
    const response = createResponse();

    await updateAppointment({
      user: { id: 20, role: 'counsellor' },
      params: { id: '31' },
      body: { action: 'complete' },
      ip: '127.0.0.1',
    }, response);

    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(sendAppointmentStatusEmails).toHaveBeenCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'completed',
      student: { email: 'student@example.test', firstName: 'Sam' },
      counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
    }));
  });

  test('allows a counsellor to reschedule and emails both participants', async () => {
    const conn = createConnection(async (sql) => {
      if (sql.includes('SELECT a.id, a.status, a.slot_id AS current_slot_id')) {
        return [[{
          id: 31,
          status: 'confirmed',
          current_slot_id: 8,
          counsellor_id: 3,
          student_user_id: 10,
          counsellor_user_id: 20,
          student_email: 'student@example.test',
          student_first_name: 'Sam',
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
          scheduled_start_time: '2099-03-01 10:00:00',
          scheduled_end_time: '2099-03-01 11:00:00',
        }]];
      }
      if (sql.includes('SELECT id, start_time, end_time, status')) {
        return [[{ id: 9, start_time: '2099-03-02 10:00:00', end_time: '2099-03-02 11:00:00', status: 'available' }]];
      }
      return insertResult(44);
    });
    pool.getConnection.mockResolvedValue(conn);
    const response = createResponse();

    await requestReschedule({
      user: { id: 20, role: 'counsellor' },
      params: { id: '31' },
      body: { slotId: 9, reason: 'Counsellor schedule changed' },
      ip: '127.0.0.1',
    }, response);

    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(sendAppointmentStatusEmails).toHaveBeenLastCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'reschedule_approved',
      proposedStartTime: '2099-03-02 10:00:00',
      student: { email: 'student@example.test', firstName: 'Sam' },
      counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
    }));
  });

  test('emails both participants when a reschedule is requested and when it is approved', async () => {
    const requestConnection = createConnection(async (sql) => {
      if (sql.includes('SELECT a.id, a.status') && sql.includes('FROM appointments a')) {
        return [[{
          id: 31,
          status: 'confirmed',
          counsellor_id: 3,
          student_user_id: 10,
          counsellor_user_id: 20,
          student_email: 'student@example.test',
          student_first_name: 'Sam',
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
          scheduled_start_time: '2099-03-01 10:00:00',
          scheduled_end_time: '2099-03-01 11:00:00',
        }]];
      }
      if (sql.includes('SELECT id FROM appointment_change_requests')) return [[]];
      if (sql.includes('SELECT id, start_time, end_time, status')) {
        return [[{ id: 9, start_time: '2099-03-02 10:00:00', end_time: '2099-03-02 11:00:00', status: 'available' }]];
      }
      if (sql.includes('INSERT INTO appointment_change_requests')) return insertResult(44);
      return insertResult();
    });
    pool.getConnection.mockResolvedValueOnce(requestConnection);
    const requestResponse = createResponse();

    await requestReschedule({
      user: { id: 10, role: 'student' },
      params: { id: '31' },
      body: { slotId: 9 },
      ip: '127.0.0.1',
    }, requestResponse);

    expect(requestConnection.commit).toHaveBeenCalledTimes(1);
    expect(sendAppointmentStatusEmails).toHaveBeenLastCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'reschedule_requested',
      proposedStartTime: '2099-03-02 10:00:00',
      student: { email: 'student@example.test', firstName: 'Sam' },
      counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
    }));

    const reviewConnection = createConnection(async (sql) => {
      if (sql.includes('SELECT cr.id, cr.status')) {
        return [[{
          id: 44,
          status: 'pending',
          proposed_slot_id: 9,
          appointment_id: 31,
          appointment_status: 'rescheduled',
          current_slot_id: 8,
          student_user_id: 10,
          counsellor_user_id: 20,
          student_email: 'student@example.test',
          student_first_name: 'Sam',
          counsellor_email: 'counsellor@example.test',
          counsellor_first_name: 'Alex',
          scheduled_start_time: '2099-03-01 10:00:00',
          scheduled_end_time: '2099-03-01 11:00:00',
          proposed_start_time: '2099-03-02 10:00:00',
          proposed_end_time: '2099-03-02 11:00:00',
        }]];
      }
      return insertResult();
    });
    pool.getConnection.mockResolvedValueOnce(reviewConnection);
    const reviewResponse = createResponse();

    await reviewReschedule({
      user: { id: 20, role: 'counsellor' },
      params: { id: '31', changeId: '44' },
      body: { action: 'approve' },
      ip: '127.0.0.1',
    }, reviewResponse);

    expect(reviewConnection.commit).toHaveBeenCalledTimes(1);
    expect(sendAppointmentStatusEmails).toHaveBeenLastCalledWith(expect.objectContaining({
      appointmentId: 31,
      event: 'reschedule_approved',
      proposedStartTime: '2099-03-02 10:00:00',
      student: { email: 'student@example.test', firstName: 'Sam' },
      counsellor: { email: 'counsellor@example.test', firstName: 'Alex' },
    }));
  });
});
