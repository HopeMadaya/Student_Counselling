const pool = require('../database/connection');
const config = require('../config');
const { randomUUID } = require('crypto');
const { hashPassword } = require('../utils/password');
const { validationResult } = require('express-validator');
const { notifyUser, notifyAvailabilityChanged } = require('../sockets/realtime');
const { sendAppointmentStatusEmails } = require('../utils/appointmentEmail');
const { createCloudflareTurnIceServers } = require('../services/cloudflareTurn');
const { createMeteredTurnIceServers } = require('../services/meteredTurn');

const appointmentDurationMs = 60 * 60 * 1000;

function sendError(res, message, status = 500) {
  return res.status(status).json({ success: false, message });
}

function parseSpecialisations(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

function parseDateRange(startDate, endDate, maxDays = 366) {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const isValidDate = (value) => {
    if (typeof value !== 'string' || !datePattern.test(value) || Number(value.slice(0, 4)) < 1000) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!isValidDate(startDate) || !isValidDate(endDate)) return null;

  const startTime = Date.parse(`${startDate}T00:00:00.000Z`);
  const endTime = Date.parse(`${endDate}T00:00:00.000Z`);
  const dayCount = Math.floor((endTime - startTime) / 86400000) + 1;
  if (dayCount < 1 || dayCount > maxDays) return null;
  return { startDate, endDate, startTime, dayCount };
}

async function addNotifications(conn, entries) {
  for (const entry of entries) {
    if (entry.userId) {
      const [result] = await conn.query(
        'INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)',
        [entry.userId, entry.title, entry.message, entry.type || 'update']
      );
      notifyUser(entry.userId, {
        id: result.insertId,
        title: entry.title,
        message: entry.message,
        type: entry.type || 'update',
        readAt: null,
        createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      });
    }
  }
}

async function addAudit(target, userId, action, entityType, entityId, details, ipAddress = null) {
  await target.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, action, entityType, entityId, JSON.stringify(details || {}), ipAddress]
  );
}

async function getCounsellors(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT c.id, u.first_name AS firstName, u.last_name AS lastName,
              c.title, c.department, c.office_location AS officeLocation, c.bio,
              c.specialisations, c.years_experience AS yearsExperience
       FROM counsellors c
       JOIN users u ON u.id = c.user_id
      WHERE u.role = 'counsellor' AND u.is_active = 1 AND u.is_verified = 1
        AND c.is_accepting_appointments = 1
       ORDER BY (
         SELECT COUNT(*) FROM availability_slots s
         WHERE s.counsellor_id = c.id AND s.status = 'available' AND s.end_time > UTC_TIMESTAMP()
       ) DESC, u.first_name, u.last_name`
    );
    res.json({ success: true, counsellors: rows.map((row) => ({
      ...row,
      specialisations: parseSpecialisations(row.specialisations),
    })) });
  } catch (err) {
    console.error('Get counsellors error:', err);
    sendError(res, 'Could not load counsellors');
  }
}

async function getCounsellorProfile(req, res) {
  try {
    const [[profile]] = await pool.query(
      `SELECT title, department, office_location AS officeLocation, bio,
              specialisations, years_experience AS yearsExperience,
              is_accepting_appointments AS isAcceptingAppointments
       FROM counsellors WHERE user_id = ?`,
      [req.user.id]
    );
    if (!profile) return sendError(res, 'Counsellor profile not found', 404);
    res.json({ success: true, profile: {
      ...profile,
      specialisations: parseSpecialisations(profile.specialisations),
      isAcceptingAppointments: Boolean(profile.isAcceptingAppointments),
    } });
  } catch (err) {
    console.error('Get counsellor profile error:', err);
    sendError(res, 'Could not load your profile');
  }
}

async function updateCounsellorProfile(req, res) {
  const title = String(req.body.title || '').trim().slice(0, 100);
  const department = String(req.body.department || '').trim().slice(0, 150);
  const officeLocation = String(req.body.officeLocation || '').trim().slice(0, 180);
  const bio = String(req.body.bio || '').trim().slice(0, 2000);
  const specialisations = Array.isArray(req.body.specialisations)
    ? req.body.specialisations.map((item) => String(item).trim().slice(0, 80)).filter(Boolean).slice(0, 12)
    : [];
  if (typeof req.body.isAcceptingAppointments !== 'boolean') {
    return sendError(res, 'Choose whether you are accepting appointments', 400);
  }
  try {
    const [[counsellor]] = await pool.query('SELECT id FROM counsellors WHERE user_id = ?', [req.user.id]);
    if (!counsellor) return sendError(res, 'Counsellor profile not found', 404);
    await pool.query(
      `UPDATE counsellors
       SET title = ?, department = ?, office_location = ?, bio = ?, specialisations = ?, is_accepting_appointments = ?
       WHERE user_id = ?`,
      [title || null, department || null, officeLocation || null, bio || null, JSON.stringify(specialisations), req.body.isAcceptingAppointments ? 1 : 0, req.user.id]
    );
    notifyAvailabilityChanged();
    await addAudit(pool, req.user.id, 'counsellor.profile_updated', 'counsellor', counsellor.id, {
      department: department || null,
      officeLocation: officeLocation || null,
      isAcceptingAppointments: req.body.isAcceptingAppointments,
    }, req.ip);
    res.json({ success: true, message: 'Counsellor profile updated' });
  } catch (err) {
    console.error('Update counsellor profile error:', err);
    sendError(res, 'Could not update your profile');
  }
}

async function getAvailableSlots(req, res) {
  const counsellorId = Number(req.query.counsellorId);
  if (!Number.isInteger(counsellorId) || counsellorId < 1) {
    return sendError(res, 'Select a counsellor', 400);
  }
  try {
    const [rows] = await pool.query(
      `SELECT s.id, s.start_time AS startTime, s.end_time AS endTime
       FROM availability_slots s
       JOIN counsellors c ON c.id = s.counsellor_id
       JOIN users u ON u.id = c.user_id
       WHERE s.counsellor_id = ? AND s.status = 'available' AND s.end_time > UTC_TIMESTAMP()
         AND u.role = 'counsellor' AND u.is_active = 1 AND u.is_verified = 1
         AND c.is_accepting_appointments = 1
       ORDER BY s.start_time LIMIT 100`,
      [counsellorId]
    );
    res.json({ success: true, slots: rows });
  } catch (err) {
    console.error('Get available slots error:', err);
    sendError(res, 'Could not load available times');
  }
}

async function getAppointments(req, res) {
  if (req.user.role === 'admin' && req.user.adminDepartment === 'it') {
    return sendError(res, 'Appointment operations are limited to the Counsellor Manager', 403);
  }
  const isAdminView = req.user.role === 'admin';
  const noteField = isAdminView ? 'NULL AS studentNotes' : 'a.student_notes AS studentNotes';
  const reasonField = isAdminView ? 'NULL AS reasonCategory' : 'a.reason_category AS reasonCategory';
  const studentEmailField = isAdminView ? 'NULL AS studentEmail' : 'su.email AS studentEmail';
  const counsellorEmailField = isAdminView ? 'NULL AS counsellorEmail' : 'cu.email AS counsellorEmail';
  let where = '';
  let params = [];
  if (req.user.role === 'student') {
    where = 'WHERE su.id = ?';
    params = [req.user.id];
  } else if (req.user.role === 'counsellor') {
    where = 'WHERE cu.id = ?';
    params = [req.user.id];
  }

  try {
    const [rows] = await pool.query(
      `SELECT a.id, a.status, ${reasonField}, ${noteField},
              a.created_at AS createdAt, s.start_time AS startTime, s.end_time AS endTime,
              s.start_time > UTC_TIMESTAMP() AS isUpcoming,
              a.slot_id AS slotId, a.student_id AS studentId, a.counsellor_id AS counsellorId,
              cr.id AS changeRequestId, cr.proposed_slot_id AS proposedSlotId,
              ps.start_time AS proposedStartTime, ps.end_time AS proposedEndTime,
              su.first_name AS studentFirstName, su.last_name AS studentLastName,
              ${studentEmailField}, cu.first_name AS counsellorFirstName,
              cu.last_name AS counsellorLastName, ${counsellorEmailField}
       FROM appointments a
       JOIN students st ON st.id = a.student_id
       JOIN users su ON su.id = st.user_id
       JOIN counsellors c ON c.id = a.counsellor_id
       JOIN users cu ON cu.id = c.user_id
       JOIN availability_slots s ON s.id = a.slot_id
      LEFT JOIN appointment_change_requests cr ON cr.appointment_id = a.id AND cr.status = 'pending'
      LEFT JOIN availability_slots ps ON ps.id = cr.proposed_slot_id
       ${where}
       ORDER BY s.start_time DESC LIMIT 200`,
      params
    );
    res.json({ success: true, appointments: rows });
  } catch (err) {
    console.error('Get appointments error:', err);
    sendError(res, 'Could not load appointments');
  }
}

async function createAppointment(req, res) {
  const slotId = Number(req.body.slotId);
  const reasonCategory = String(req.body.reasonCategory || '').trim().slice(0, 100);
  const studentNotes = String(req.body.studentNotes || '').trim().slice(0, 500);
  const requestedStart = new Date(req.body.startTime);
  if (!Number.isInteger(slotId) || slotId < 1 || !reasonCategory || Number.isNaN(requestedStart.getTime())) {
    return sendError(res, 'Choose an available time and a reason for your request', 400);
  }
  const requestedEnd = new Date(requestedStart.getTime() + appointmentDurationMs);
  const requestedStartSql = requestedStart.toISOString().slice(0, 19).replace('T', ' ');
  const requestedEndSql = requestedEnd.toISOString().slice(0, 19).replace('T', ' ');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[student]] = await conn.query(
      `SELECT st.id, u.email, u.first_name AS firstName
       FROM students st JOIN users u ON u.id = st.user_id
       WHERE st.user_id = ?`,
      [req.user.id]
    );
    if (!student) {
      await conn.rollback();
      return sendError(res, 'Student profile not found', 403);
    }

    const [[slot]] = await conn.query(
      `SELECT s.id, s.counsellor_id, s.status, s.start_time, s.end_time, s.notes,
              c.user_id AS counsellor_user_id, u.email AS counsellor_email,
              u.first_name AS counsellor_first_name
       FROM availability_slots s
       JOIN counsellors c ON c.id = s.counsellor_id
       JOIN users u ON u.id = c.user_id
      WHERE s.id = ? AND s.status = 'available'
        AND s.start_time <= ? AND s.end_time >= ? AND ? > UTC_TIMESTAMP()
        AND u.role = 'counsellor' AND u.is_active = 1 AND u.is_verified = 1
        AND c.is_accepting_appointments = 1
       FOR UPDATE`,
      [slotId, requestedStartSql, requestedEndSql, requestedStartSql]
    );
    if (!slot) {
      await conn.rollback();
      return sendError(res, 'That time is no longer available. Refresh the schedule and choose another.', 409);
    }

    await conn.query(
      `UPDATE availability_slots
       SET start_time = ?, end_time = ?, status = 'booked'
       WHERE id = ?`,
      [requestedStartSql, requestedEndSql, slot.id]
    );
    if (slot.start_time < requestedStartSql) {
      await conn.query(
        `INSERT INTO availability_slots (counsellor_id, start_time, end_time, status, notes)
         VALUES (?, ?, ?, 'available', ?)`,
        [slot.counsellor_id, slot.start_time, requestedStartSql, slot.notes]
      );
    }
    if (requestedEndSql < slot.end_time) {
      await conn.query(
        `INSERT INTO availability_slots (counsellor_id, start_time, end_time, status, notes)
         VALUES (?, ?, ?, 'available', ?)`,
        [slot.counsellor_id, requestedEndSql, slot.end_time, slot.notes]
      );
    }
    const [result] = await conn.query(
      `INSERT INTO appointments (student_id, counsellor_id, slot_id, status, reason_category, student_notes)
       VALUES (?, ?, ?, 'pending', ?, ?)`,
      [student.id, slot.counsellor_id, slot.id, reasonCategory, studentNotes || null]
    );
    await addNotifications(conn, [
      { userId: req.user.id, title: 'Request sent', message: 'Your appointment request is waiting for counsellor approval.', type: 'appointment' },
      { userId: slot.counsellor_user_id, title: 'New appointment request', message: 'A student requested an available counselling time.', type: 'appointment' },
    ]);
    await addAudit(conn, req.user.id, 'appointment.requested', 'appointment', result.insertId, { status: 'pending' }, req.ip);
    await conn.commit();
    notifyAvailabilityChanged();
    const emailNotifications = await sendAppointmentStatusEmails({
      appointmentId: result.insertId,
      event: 'requested',
      student: { email: student.email, firstName: student.firstName },
      counsellor: { email: slot.counsellor_email, firstName: slot.counsellor_first_name },
      scheduledStartTime: requestedStartSql,
      scheduledEndTime: requestedEndSql,
    });
    res.status(201).json({
      success: true,
      appointmentId: result.insertId,
      message: 'Appointment request sent for approval',
      emailNotifications,
    });
  } catch (err) {
    await conn.rollback();
    console.error('Create appointment error:', err);
    sendError(res, 'Could not create appointment request');
  } finally {
    conn.release();
  }
}

async function getAvailability(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT s.id, s.start_time AS startTime, s.end_time AS endTime,
              s.status, s.notes
       FROM availability_slots s
       JOIN counsellors c ON c.id = s.counsellor_id
       WHERE c.user_id = ? AND s.end_time > UTC_TIMESTAMP()
       ORDER BY s.start_time LIMIT 200`,
      [req.user.id]
    );
    res.json({ success: true, slots: rows });
  } catch (err) {
    console.error('Get availability error:', err);
    sendError(res, 'Could not load your schedule');
  }
}

async function createAvailability(req, res) {
  const start = new Date(req.body.startTime);
  const end = new Date(req.body.endTime);
  const notes = String(req.body.notes || '').trim().slice(0, 255);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start || start <= new Date()) {
    return sendError(res, 'Choose a future time range with an end after its start', 400);
  }

  const startSql = start.toISOString().slice(0, 19).replace('T', ' ');
  const endSql = end.toISOString().slice(0, 19).replace('T', ' ');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[counsellor]] = await conn.query('SELECT id FROM counsellors WHERE user_id = ? FOR UPDATE', [req.user.id]);
    if (!counsellor) {
      await conn.rollback();
      return sendError(res, 'Counsellor profile not found', 403);
    }
    const [overlaps] = await conn.query(
      `SELECT id FROM availability_slots
       WHERE counsellor_id = ? AND start_time < ? AND end_time > ? FOR UPDATE`,
      [counsellor.id, endSql, startSql]
    );
    if (overlaps.length) {
      await conn.rollback();
      return sendError(res, 'This time overlaps an existing schedule slot', 409);
    }
    const [result] = await conn.query(
      `INSERT INTO availability_slots (counsellor_id, start_time, end_time, status, notes)
       VALUES (?, ?, ?, 'available', ?)`,
      [counsellor.id, startSql, endSql, notes || null]
    );
    await conn.commit();
    notifyAvailabilityChanged();
    res.status(201).json({ success: true, slotId: result.insertId, message: 'Availability published' });
  } catch (err) {
    await conn.rollback();
    console.error('Create availability error:', err);
    sendError(res, 'Could not publish availability');
  } finally {
    conn.release();
  }
}

async function updateAvailability(req, res) {
  const blocked = req.body.blocked;
  if (typeof blocked !== 'boolean') return sendError(res, 'Provide blocked as true or false', 400);
  try {
    const [result] = await pool.query(
      `UPDATE availability_slots s
       JOIN counsellors c ON c.id = s.counsellor_id
       SET s.status = ?
       WHERE s.id = ? AND c.user_id = ? AND s.status <> 'booked'`,
      [blocked ? 'blocked' : 'available', req.params.id, req.user.id]
    );
    if (!result.affectedRows) return sendError(res, 'Slot not found or already booked', 404);
    notifyAvailabilityChanged();
    res.json({ success: true, message: blocked ? 'Time blocked' : 'Time opened' });
  } catch (err) {
    console.error('Update availability error:', err);
    sendError(res, 'Could not update this time');
  }
}

async function updateAppointment(req, res) {
  if (req.user.role === 'admin' && req.user.adminDepartment === 'it') {
    return sendError(res, 'Appointment operations are limited to the Counsellor Manager', 403);
  }
  const { action } = req.body;
  if (!['approve', 'decline', 'cancel', 'complete'].includes(action)) {
    return sendError(res, 'Unsupported appointment action', 400);
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[appointment]] = await conn.query(
      `SELECT a.id, a.status, a.slot_id, a.student_id, a.counsellor_id,
              st.user_id AS student_user_id, c.user_id AS counsellor_user_id,
              su.email AS student_email, su.first_name AS student_first_name,
              cu.email AS counsellor_email, cu.first_name AS counsellor_first_name,
              s.start_time AS scheduled_start_time, s.end_time AS scheduled_end_time
       FROM appointments a
       JOIN students st ON st.id = a.student_id
       JOIN users su ON su.id = st.user_id
       JOIN counsellors c ON c.id = a.counsellor_id
       JOIN users cu ON cu.id = c.user_id
       JOIN availability_slots s ON s.id = a.slot_id
       WHERE a.id = ? FOR UPDATE`,
      [req.params.id]
    );
    if (!appointment) {
      await conn.rollback();
      return sendError(res, 'Appointment not found', 404);
    }

    const isStudentOwner = req.user.role === 'student' && appointment.student_user_id === req.user.id;
    const isCounsellorOwner = req.user.role === 'counsellor' && appointment.counsellor_user_id === req.user.id;
    const isAdmin = req.user.role === 'admin';
    let status;
    if (action === 'approve' || action === 'decline') {
      if (!isCounsellorOwner && !isAdmin) {
        await conn.rollback();
        return sendError(res, 'Only the assigned counsellor or an administrator can review this request', 403);
      }
      if (appointment.status !== 'pending') {
        await conn.rollback();
        return sendError(res, 'Only pending requests can be reviewed', 409);
      }
      status = action === 'approve' ? 'confirmed' : 'declined';
    } else if (action === 'cancel') {
      if (!isStudentOwner && !isCounsellorOwner && !isAdmin) {
        await conn.rollback();
        return sendError(res, 'You cannot cancel this appointment', 403);
      }
      if (!['pending', 'confirmed', 'rescheduled'].includes(appointment.status)) {
        await conn.rollback();
        return sendError(res, 'This appointment can no longer be cancelled', 409);
      }
      status = 'cancelled';
    } else {
      if (!isCounsellorOwner && !isAdmin) {
        await conn.rollback();
        return sendError(res, 'Only the assigned counsellor or an administrator can complete this appointment', 403);
      }
      if (!['confirmed', 'rescheduled'].includes(appointment.status)) {
        await conn.rollback();
        return sendError(res, 'Only approved appointments can be completed', 409);
      }
      status = 'completed';
    }

    await conn.query('UPDATE appointments SET status = ? WHERE id = ?', [status, appointment.id]);
    if (status === 'declined' || status === 'cancelled') {
      await conn.query("UPDATE availability_slots SET status = 'available' WHERE id = ? AND status = 'booked'", [appointment.slot_id]);
      const [pendingChanges] = await conn.query(
        `SELECT id, proposed_slot_id FROM appointment_change_requests
         WHERE appointment_id = ? AND status = 'pending' FOR UPDATE`,
        [appointment.id]
      );
      for (const change of pendingChanges) {
        await conn.query("UPDATE availability_slots SET status = 'available' WHERE id = ? AND status = 'booked'", [change.proposed_slot_id]);
        await conn.query("UPDATE appointment_change_requests SET status = 'cancelled' WHERE id = ?", [change.id]);
      }
    }
    const recipientId = req.user.id === appointment.student_user_id ? appointment.counsellor_user_id : appointment.student_user_id;
    const labels = {
      confirmed: ['Appointment approved', 'Your appointment request was approved.'],
      declined: ['Appointment declined', 'Your appointment request was declined. You can choose another available time.'],
      cancelled: ['Appointment cancelled', 'An appointment was cancelled and its time is available again.'],
      completed: ['Appointment completed', 'Your counselling appointment was marked complete.'],
    };
    await addNotifications(conn, [{ userId: recipientId, title: labels[status][0], message: labels[status][1], type: 'appointment' }]);
    await addAudit(conn, req.user.id, `appointment.${status}`, 'appointment', appointment.id, { status }, req.ip);
    await conn.commit();
    if (status === 'declined' || status === 'cancelled') notifyAvailabilityChanged();
    const emailEvent = {
      confirmed: 'approved',
      declined: 'declined',
      cancelled: 'cancelled',
      completed: 'completed',
    }[status];
    const emailNotifications = emailEvent ? await sendAppointmentStatusEmails({
      appointmentId: appointment.id,
      event: emailEvent,
      student: { email: appointment.student_email, firstName: appointment.student_first_name },
      counsellor: { email: appointment.counsellor_email, firstName: appointment.counsellor_first_name },
      scheduledStartTime: appointment.scheduled_start_time,
      scheduledEndTime: appointment.scheduled_end_time,
    }) : null;
    res.json({ success: true, status, message: labels[status][0], emailNotifications });
  } catch (err) {
    await conn.rollback();
    console.error('Update appointment error:', err);
    sendError(res, 'Could not update appointment');
  } finally {
    conn.release();
  }
}

async function requestReschedule(req, res) {
  const proposedSlotId = Number(req.body.slotId);
  const reason = String(req.body.reason || '').trim().slice(0, 500);
  if (!Number.isInteger(proposedSlotId) || proposedSlotId < 1) return sendError(res, 'Choose a new available time', 400);
  const isCounsellorReschedule = req.user.role === 'counsellor';

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[appointment]] = await conn.query(
      `SELECT a.id, a.status, a.slot_id AS current_slot_id, a.counsellor_id, st.user_id AS student_user_id,
              c.user_id AS counsellor_user_id,
              su.email AS student_email, su.first_name AS student_first_name,
              cu.email AS counsellor_email, cu.first_name AS counsellor_first_name,
              current_slot.start_time AS scheduled_start_time,
              current_slot.end_time AS scheduled_end_time
       FROM appointments a
       JOIN students st ON st.id = a.student_id
       JOIN users su ON su.id = st.user_id
       JOIN counsellors c ON c.id = a.counsellor_id
       JOIN users cu ON cu.id = c.user_id
       JOIN availability_slots current_slot ON current_slot.id = a.slot_id
       WHERE a.id = ? FOR UPDATE`,
      [req.params.id]
    );
    if (!appointment || appointment.student_user_id !== req.user.id) {
      if (req.user.role !== 'counsellor' || appointment?.counsellor_user_id !== req.user.id) {
        await conn.rollback();
        return sendError(res, 'Appointment not found', 404);
      }
    }
    if (!['confirmed', 'rescheduled'].includes(appointment.status)) {
      await conn.rollback();
      return sendError(res, 'Only confirmed appointments can be rescheduled', 409);
    }
    if (!isCounsellorReschedule) {
      const [[existing]] = await conn.query(
        "SELECT id FROM appointment_change_requests WHERE appointment_id = ? AND status = 'pending' FOR UPDATE",
        [appointment.id]
      );
      if (existing) {
        await conn.rollback();
        return sendError(res, 'A time change is already awaiting review', 409);
      }
    }
    const [[slot]] = await conn.query(
      `SELECT id, start_time, end_time, status FROM availability_slots
       WHERE id = ? AND counsellor_id = ? AND start_time > UTC_TIMESTAMP() FOR UPDATE`,
      [proposedSlotId, appointment.counsellor_id]
    );
    if (!slot || slot.status !== 'available') {
      await conn.rollback();
      return sendError(res, 'That time is no longer available', 409);
    }
    let changeResult;
    if (isCounsellorReschedule) {
      changeResult = await conn.query(
        `INSERT INTO appointment_change_requests (appointment_id, requested_by_user_id, proposed_slot_id, reason, status)
         VALUES (?, ?, ?, ?, 'approved')`,
        [appointment.id, req.user.id, slot.id, reason || null]
      );
      await conn.query("UPDATE appointments SET slot_id = ?, status = 'rescheduled' WHERE id = ?", [slot.id, appointment.id]);
      await conn.query("UPDATE availability_slots SET status = 'available' WHERE id = ?", [appointment.current_slot_id]);
      await conn.query("UPDATE availability_slots SET status = 'booked' WHERE id = ?", [slot.id]);
      await addNotifications(conn, [{
        userId: appointment.student_user_id,
        title: 'Appointment rescheduled',
        message: 'Your counsellor moved the appointment to a new time.',
        type: 'appointment',
      }]);
      await addAudit(conn, req.user.id, 'appointment.reschedule_approved', 'appointment', appointment.id, { proposedSlotId: slot.id, reason: reason || null }, req.ip);
    } else {
      changeResult = await conn.query(
        `INSERT INTO appointment_change_requests (appointment_id, requested_by_user_id, proposed_slot_id, reason)
         VALUES (?, ?, ?, ?)`,
        [appointment.id, req.user.id, slot.id, reason || null]
      );
      await conn.query("UPDATE availability_slots SET status = 'booked' WHERE id = ?", [slot.id]);
      await addNotifications(conn, [{
        userId: appointment.counsellor_user_id,
        title: 'Appointment time change requested',
        message: 'A student proposed a new time for a confirmed appointment.',
        type: 'appointment',
      }]);
      await addAudit(conn, req.user.id, 'appointment.reschedule_requested', 'appointment', appointment.id, { changeRequestId: changeResult[0].insertId }, req.ip);
    }
    await conn.commit();
    notifyAvailabilityChanged();
    const emailNotifications = await sendAppointmentStatusEmails({
      appointmentId: appointment.id,
      event: isCounsellorReschedule ? 'reschedule_approved' : 'reschedule_requested',
      student: { email: appointment.student_email, firstName: appointment.student_first_name },
      counsellor: { email: appointment.counsellor_email, firstName: appointment.counsellor_first_name },
      scheduledStartTime: appointment.scheduled_start_time,
      scheduledEndTime: appointment.scheduled_end_time,
      proposedStartTime: slot.start_time,
      proposedEndTime: slot.end_time,
    });
    res.status(201).json({
      success: true,
      message: isCounsellorReschedule ? 'Appointment rescheduled' : 'Time change sent for counsellor approval',
      emailNotifications,
    });
  } catch (err) {
    await conn.rollback();
    console.error('Request reschedule error:', err);
    sendError(res, 'Could not request a new time');
  } finally {
    conn.release();
  }
}

async function reviewReschedule(req, res) {
  if (req.user.role === 'admin' && req.user.adminDepartment === 'it') {
    return sendError(res, 'Appointment operations are limited to the Counsellor Manager', 403);
  }
  const { action } = req.body;
  if (!['approve', 'decline'].includes(action)) return sendError(res, 'Choose approve or decline', 400);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[change]] = await conn.query(
      `SELECT cr.id, cr.status, cr.proposed_slot_id, cr.appointment_id,
              a.status AS appointment_status, a.slot_id AS current_slot_id,
              st.user_id AS student_user_id, c.user_id AS counsellor_user_id,
              su.email AS student_email, su.first_name AS student_first_name,
              cu.email AS counsellor_email, cu.first_name AS counsellor_first_name,
              current_slot.start_time AS scheduled_start_time,
              current_slot.end_time AS scheduled_end_time,
              proposed_slot.start_time AS proposed_start_time,
              proposed_slot.end_time AS proposed_end_time
       FROM appointment_change_requests cr
       JOIN appointments a ON a.id = cr.appointment_id
       JOIN students st ON st.id = a.student_id
       JOIN users su ON su.id = st.user_id
       JOIN counsellors c ON c.id = a.counsellor_id
       JOIN users cu ON cu.id = c.user_id
       JOIN availability_slots current_slot ON current_slot.id = a.slot_id
       JOIN availability_slots proposed_slot ON proposed_slot.id = cr.proposed_slot_id
       WHERE cr.id = ? AND cr.appointment_id = ? FOR UPDATE`,
      [req.params.changeId, req.params.id]
    );
    if (!change) {
      await conn.rollback();
      return sendError(res, 'Time-change request not found', 404);
    }
    if (req.user.role !== 'admin' && (req.user.role !== 'counsellor' || change.counsellor_user_id !== req.user.id)) {
      await conn.rollback();
      return sendError(res, 'Only the assigned counsellor can review this request', 403);
    }
    if (change.status !== 'pending' || !['confirmed', 'rescheduled'].includes(change.appointment_status)) {
      await conn.rollback();
      return sendError(res, 'This time-change request is no longer pending', 409);
    }

    if (action === 'approve') {
      await conn.query("UPDATE appointments SET slot_id = ?, status = 'rescheduled' WHERE id = ?", [change.proposed_slot_id, change.appointment_id]);
      await conn.query("UPDATE availability_slots SET status = 'available' WHERE id = ?", [change.current_slot_id]);
      await conn.query("UPDATE appointment_change_requests SET status = 'approved' WHERE id = ?", [change.id]);
    } else {
      await conn.query("UPDATE availability_slots SET status = 'available' WHERE id = ? AND status = 'booked'", [change.proposed_slot_id]);
      await conn.query("UPDATE appointment_change_requests SET status = 'declined' WHERE id = ?", [change.id]);
    }
    await addNotifications(conn, [{
      userId: change.student_user_id,
      title: action === 'approve' ? 'New appointment time approved' : 'Time change declined',
      message: action === 'approve' ? 'Your appointment has been moved to the proposed time.' : 'Your appointment remains at its original time.',
      type: 'appointment',
    }]);
    await addAudit(conn, req.user.id, `appointment.reschedule_${action}d`, 'appointment', change.appointment_id, { changeRequestId: change.id }, req.ip);
    await conn.commit();
    if (action === 'approve' || action === 'decline') notifyAvailabilityChanged();
    const emailNotifications = await sendAppointmentStatusEmails({
      appointmentId: change.appointment_id,
      event: action === 'approve' ? 'reschedule_approved' : 'reschedule_declined',
      student: { email: change.student_email, firstName: change.student_first_name },
      counsellor: { email: change.counsellor_email, firstName: change.counsellor_first_name },
      scheduledStartTime: change.scheduled_start_time,
      scheduledEndTime: change.scheduled_end_time,
      proposedStartTime: change.proposed_start_time,
      proposedEndTime: change.proposed_end_time,
    });
    res.json({
      success: true,
      message: action === 'approve' ? 'New time approved' : 'Time change declined',
      emailNotifications,
    });
  } catch (err) {
    await conn.rollback();
    console.error('Review reschedule error:', err);
    sendError(res, 'Could not review this time change');
  } finally {
    conn.release();
  }
}

async function createSession(req, res) {
  const appointmentId = Number(req.params.id);
  if (!Number.isInteger(appointmentId) || appointmentId < 1) return sendError(res, 'Invalid appointment', 400);
  try {
    const [[appointment]] = await pool.query(
      `SELECT a.id, a.status, st.user_id AS student_user_id, c.user_id AS counsellor_user_id,
          cs.id AS session_id, cs.room_id, cs.ended_at,
          UTC_TIMESTAMP() >= DATE_SUB(s.start_time, INTERVAL 10 MINUTE)
            AND UTC_TIMESTAMP() < s.end_time AS session_is_open
       FROM appointments a
       JOIN students st ON st.id = a.student_id
       JOIN counsellors c ON c.id = a.counsellor_id
        JOIN availability_slots s ON s.id = a.slot_id
       LEFT JOIN counselling_sessions cs ON cs.appointment_id = a.id
       WHERE a.id = ?`,
      [appointmentId]
    );
    if (!appointment) return sendError(res, 'Appointment not found', 404);
    if (![appointment.student_user_id, appointment.counsellor_user_id].includes(req.user.id)) {
      return sendError(res, 'Only the student and assigned counsellor can join this session', 403);
    }
    if (!['confirmed', 'rescheduled'].includes(appointment.status)) {
      return sendError(res, 'The appointment must be approved before joining a session', 409);
    }
    if (appointment.ended_at) return sendError(res, 'This session has ended', 409);
    if (!appointment.session_is_open) {
      return sendError(res, 'The session opens 10 minutes before the appointment and closes at its scheduled end', 409);
    }

    let sessionId = appointment.session_id;
    let roomId = appointment.room_id;
    if (!sessionId) {
      roomId = randomUUID();
      const [result] = await pool.query(
        `INSERT INTO counselling_sessions (appointment_id, room_id, started_at)
         VALUES (?, ?, NOW())`,
        [appointmentId, roomId]
      );
      sessionId = result.insertId;
    } else {
      await pool.query('UPDATE counselling_sessions SET started_at = COALESCE(started_at, NOW()) WHERE id = ?', [sessionId]);
    }

    const iceServers = [{ urls: config.webrtc.stunUrl }];
    iceServers.push(...await createCloudflareTurnIceServers());
    iceServers.push(...await createMeteredTurnIceServers());
    if (config.webrtc.turnUrl) {
      iceServers.push({
        urls: config.webrtc.turnUrl,
        username: config.webrtc.turnUsername,
        credential: config.webrtc.turnCredential,
      });
    }
    res.json({ success: true, sessionId, roomId, iceServers });
  } catch (err) {
    console.error('Create session error:', err);
    sendError(res, 'Could not open this counselling session');
  }
}

async function endSession(req, res) {
  try {
    const [[session]] = await pool.query(
      `SELECT cs.id, cs.ended_at, st.user_id AS student_user_id, c.user_id AS counsellor_user_id
       FROM counselling_sessions cs
       JOIN appointments a ON a.id = cs.appointment_id
       JOIN students st ON st.id = a.student_id
       JOIN counsellors c ON c.id = a.counsellor_id
       WHERE cs.id = ?`,
      [req.params.sessionId]
    );
    if (!session) return sendError(res, 'Session not found', 404);
    if (![session.student_user_id, session.counsellor_user_id].includes(req.user.id)) {
      return sendError(res, 'You cannot end this session', 403);
    }
    if (!session.ended_at) {
      await pool.query(
        `UPDATE counselling_sessions
         SET started_at = COALESCE(started_at, NOW()), ended_at = NOW(),
             duration_seconds = TIMESTAMPDIFF(SECOND, COALESCE(started_at, NOW()), NOW()),
             ended_by = ?
         WHERE id = ?`,
        [req.user.role, session.id]
      );
    }
    res.json({ success: true, message: 'Session ended. No audio or video was recorded.' });
  } catch (err) {
    console.error('End session error:', err);
    sendError(res, 'Could not end this session');
  }
}

async function getNotifications(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT id, title, message, type, read_at AS readAt, created_at AS createdAt
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`,
      [req.user.id]
    );
    res.json({ success: true, notifications: rows });
  } catch (err) {
    console.error('Get notifications error:', err);
    sendError(res, 'Could not load notifications');
  }
}

async function markNotificationRead(req, res) {
  try {
    const [result] = await pool.query(
      'UPDATE notifications SET read_at = NOW() WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (!result.affectedRows) return sendError(res, 'Notification not found', 404);
    res.json({ success: true });
  } catch (err) {
    console.error('Mark notification read error:', err);
    sendError(res, 'Could not update notification');
  }
}

async function getAdminSummary(req, res) {
  try {
    const [[users]] = await pool.query('SELECT COUNT(*) AS total FROM users');
    const [[pending]] = await pool.query("SELECT COUNT(*) AS total FROM appointments WHERE status = 'pending'");
    const [[appointments]] = await pool.query('SELECT COUNT(*) AS total FROM appointments');
    const [[slots]] = await pool.query("SELECT COUNT(*) AS total FROM availability_slots WHERE status = 'available' AND end_time > UTC_TIMESTAMP()");
    const [[audit]] = await pool.query('SELECT COUNT(*) AS total FROM audit_logs');
    res.json({ success: true, summary: { users: users.total, pendingAppointments: pending.total, appointments: appointments.total, openSlots: slots.total, auditEvents: audit.total } });
  } catch (err) {
    console.error('Get admin summary error:', err);
    sendError(res, 'Could not load system overview');
  }
}

async function getAdminAnalytics(req, res) {
  const { startDate, endDate } = req.query;
  const range = parseDateRange(startDate, endDate);
  if (!range) return sendError(res, 'Provide a valid date range in YYYY-MM-DD format, no longer than 366 days', 400);
  const { startTime, dayCount } = range;

  try {
    const [[sessionRows], [appointmentRows]] = await Promise.all([
      pool.query(
        `SELECT DATE(started_at) AS sessionDate, COUNT(*) AS sessionCount,
                SUM(CASE WHEN ended_at IS NOT NULL THEN 1 ELSE 0 END) AS finishedSessions,
                SUM(CASE WHEN ended_at IS NOT NULL AND duration_seconds IS NOT NULL THEN duration_seconds ELSE 0 END) AS durationSecondsTotal,
                SUM(CASE WHEN ended_at IS NOT NULL AND duration_seconds IS NOT NULL THEN 1 ELSE 0 END) AS durationSampleCount
         FROM counselling_sessions
         WHERE started_at >= ? AND started_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(started_at)
         ORDER BY DATE(started_at)`,
        [`${startDate} 00:00:00`, `${endDate} 00:00:00`]
      ),
      pool.query(
        `SELECT DATE_FORMAT(s.start_time, '%Y-%m') AS appointmentMonth,
                a.status, COUNT(*) AS appointmentCount
         FROM appointments a
         JOIN availability_slots s ON s.id = a.slot_id
         WHERE s.start_time >= ? AND s.start_time < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE_FORMAT(s.start_time, '%Y-%m'), a.status`,
        [`${startDate} 00:00:00`, `${endDate} 00:00:00`]
      ),
    ]);

    const knownStatuses = ['pending', 'confirmed', 'rescheduled', 'cancelled', 'completed', 'declined'];
    const firstMonth = Date.UTC(Number(startDate.slice(0, 4)), Number(startDate.slice(5, 7)) - 1, 1);
    const lastMonth = Date.UTC(Number(endDate.slice(0, 4)), Number(endDate.slice(5, 7)) - 1, 1);
    const months = [];
    for (let monthTime = firstMonth; monthTime <= lastMonth;) {
      months.push(new Date(monthTime).toISOString().slice(0, 7));
      const monthDate = new Date(monthTime);
      monthTime = Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 1, 1);
    }

    const monthlyTotals = new Map(months.map((month) => [month, {
      totalSessions: 0,
      finishedSessions: 0,
      durationSecondsTotal: 0,
      durationSampleCount: 0,
      appointmentCountsByStatus: Object.fromEntries(knownStatuses.map((status) => [status, 0])),
    }]));
    const sessionCounts = new Map(sessionRows.map((row) => [String(row.sessionDate).slice(0, 10), row]));
    const sessionsByDate = Array.from({ length: dayCount }, (_, index) => {
      const date = new Date(startTime + index * 86400000).toISOString().slice(0, 10);
      return { date, count: Number(sessionCounts.get(date)?.sessionCount || 0) };
    });

    for (const row of sessionRows) {
      const month = monthlyTotals.get(String(row.sessionDate).slice(0, 7));
      if (!month) continue;
      month.totalSessions += Number(row.sessionCount || 0);
      month.finishedSessions += Number(row.finishedSessions || 0);
      month.durationSecondsTotal += Number(row.durationSecondsTotal || 0);
      month.durationSampleCount += Number(row.durationSampleCount || 0);
    }
    for (const row of appointmentRows) {
      const month = monthlyTotals.get(String(row.appointmentMonth).slice(0, 7));
      if (month && Object.prototype.hasOwnProperty.call(month.appointmentCountsByStatus, row.status)) {
        month.appointmentCountsByStatus[row.status] += Number(row.appointmentCount || 0);
      }
    }

    const finishedSessions = [...monthlyTotals.values()].reduce((total, month) => total + month.finishedSessions, 0);
    const durationSecondsTotal = [...monthlyTotals.values()].reduce((total, month) => total + month.durationSecondsTotal, 0);
    const durationSampleCount = [...monthlyTotals.values()].reduce((total, month) => total + month.durationSampleCount, 0);
    const appointmentCountsByStatus = knownStatuses.map((status) => ({
      status,
      count: appointmentRows
        .filter((row) => row.status === status)
        .reduce((total, row) => total + Number(row.appointmentCount || 0), 0),
    }));
    const monthlyBreakdown = months.map((month) => {
      const totals = monthlyTotals.get(month);
      return {
        month,
        totalSessions: totals.totalSessions,
        finishedSessions: totals.finishedSessions,
        averageDurationSeconds: totals.durationSampleCount
          ? totals.durationSecondsTotal / totals.durationSampleCount
          : 0,
        appointmentCountsByStatus: knownStatuses.map((status) => ({
          status,
          count: totals.appointmentCountsByStatus[status],
        })),
      };
    });

    res.json({
      success: true,
      analytics: {
        startDate,
        endDate,
        totalSessions: sessionsByDate.reduce((total, item) => total + item.count, 0),
        finishedSessions,
        averageDurationSeconds: durationSampleCount ? durationSecondsTotal / durationSampleCount : 0,
        sessionsByDate,
        appointmentCountsByStatus,
        monthlyBreakdown,
      },
    });
  } catch (err) {
    console.error('Get admin analytics error:', err);
    sendError(res, 'Could not load session and appointment analytics');
  }
}

async function getAdminSystemHealth(req, res) {
  const checkedAt = new Date().toISOString();
  const startedAt = Date.now();
  try {
    await pool.query('SELECT 1');
    const memory = process.memoryUsage();
    res.json({
      success: true,
      health: {
        api: 'healthy',
        database: 'healthy',
        databaseResponseMs: Date.now() - startedAt,
        uptimeSeconds: Math.floor(process.uptime()),
        memoryBytes: {
          rss: memory.rss,
          heapUsed: memory.heapUsed,
          heapTotal: memory.heapTotal,
        },
        nodeVersion: process.version,
        checkedAt,
      },
    });
  } catch (err) {
    console.error('Get admin system health error:', err);
    res.status(503).json({
      success: false,
      health: {
        api: 'healthy',
        database: 'unavailable',
        databaseResponseMs: Date.now() - startedAt,
        uptimeSeconds: Math.floor(process.uptime()),
        checkedAt,
      },
      message: 'Database health check failed',
    });
  }
}

async function getAdminLoginAttempts(req, res) {
  const { startDate, endDate, outcome, date, email, sourceIp, role } = req.query;
  const range = parseDateRange(startDate, endDate);
  if (!range) return sendError(res, 'Provide a valid date range in YYYY-MM-DD format, no longer than 366 days', 400);
  if (outcome && !['success', 'failure'].includes(outcome)) return sendError(res, 'Invalid login outcome', 400);
  if (role && !['student', 'counsellor', 'admin', 'unknown'].includes(role)) return sendError(res, 'Invalid account role filter', 400);
  if (date && (!parseDateRange(date, date) || date < startDate || date > endDate)) {
    return sendError(res, 'The selected date must be within the requested date range', 400);
  }
  if (email !== undefined && (typeof email !== 'string' || email.length > 255)) {
    return sendError(res, 'Invalid account email filter', 400);
  }
  if (sourceIp !== undefined && (typeof sourceIp !== 'string' || sourceIp.length > 45)) {
    return sendError(res, 'Invalid source IP filter', 400);
  }

  const filters = ['la.created_at >= ?', 'la.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [`${startDate} 00:00:00`, `${endDate} 00:00:00`];
  if (outcome) {
    filters.push('la.outcome = ?');
    params.push(outcome);
  }
  if (date) {
    filters.push('DATE(la.created_at) = ?');
    params.push(date);
  }
  if (email !== undefined) {
    filters.push('la.email = ?');
    params.push(email);
  }
  if (sourceIp !== undefined) {
    filters.push('la.source_ip = ?');
    params.push(sourceIp);
  }
  if (role === 'unknown') {
    filters.push('u.role IS NULL');
  } else if (role) {
    filters.push('u.role = ?');
    params.push(role);
  }

  try {
    const [rows] = await pool.query(
      `SELECT la.id, la.user_id AS userId, la.email, u.first_name AS firstName,
              u.last_name AS lastName, u.role, la.source_ip AS sourceIp,
              la.user_agent AS userAgent, la.outcome, la.failure_reason AS failureReason,
              la.created_at AS createdAt
       FROM login_attempts la
       LEFT JOIN users u ON u.id = la.user_id
       WHERE ${filters.join(' AND ')}
       ORDER BY la.created_at DESC LIMIT 500`,
      params
    );
    res.json({ success: true, attempts: rows, limit: 500 });
  } catch (err) {
    console.error('Get admin login attempts error:', err);
    sendError(res, 'Could not load login attempt details');
  }
}

async function getAdminSecurityAnalytics(req, res) {
  const { startDate, endDate } = req.query;
  const range = parseDateRange(startDate, endDate);
  if (!range) return sendError(res, 'Provide a valid date range in YYYY-MM-DD format, no longer than 366 days', 400);

  try {
    const params = [`${startDate} 00:00:00`, `${endDate} 00:00:00`];
    const [
      [totalsRows],
      [dailyRows],
      [accountStatusRows],
      [accountFailureRows],
      [ipFailureRows],
      [roleRows],
    ] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS attempts,
                SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS successes,
                SUM(CASE WHEN outcome = 'failure' THEN 1 ELSE 0 END) AS failures
         FROM login_attempts WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
        params
      ),
      pool.query(
        `SELECT DATE(created_at) AS activityDate, outcome, COUNT(*) AS attemptCount
         FROM login_attempts
         WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at), outcome
         ORDER BY DATE(created_at)`,
        params
      ),
      pool.query(
        `SELECT role, is_active AS isActive, COUNT(*) AS accountCount
         FROM users GROUP BY role, is_active ORDER BY role, is_active`
      ),
      pool.query(
        `SELECT email, source_ip AS sourceIp, COUNT(*) AS failures,
                FROM_UNIXTIME(FLOOR(UNIX_TIMESTAMP(created_at) / 900) * 900) AS bucketStart
         FROM login_attempts
         WHERE outcome = 'failure' AND email IS NOT NULL AND source_ip IS NOT NULL
           AND created_at >= DATE_SUB(?, INTERVAL 15 MINUTE) AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY email, source_ip, FLOOR(UNIX_TIMESTAMP(created_at) / 900)
         HAVING COUNT(*) >= 5
         ORDER BY failures DESC LIMIT 100`,
        params
      ),
      pool.query(
        `SELECT source_ip AS sourceIp, COUNT(*) AS failures,
                COUNT(DISTINCT email) AS distinctAccounts,
                FROM_UNIXTIME(FLOOR(UNIX_TIMESTAMP(created_at) / 900) * 900) AS bucketStart
         FROM login_attempts
         WHERE outcome = 'failure' AND source_ip IS NOT NULL
           AND created_at >= DATE_SUB(?, INTERVAL 15 MINUTE) AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY source_ip, FLOOR(UNIX_TIMESTAMP(created_at) / 900)
         HAVING COUNT(*) >= 10 AND COUNT(DISTINCT email) >= 3
         ORDER BY failures DESC LIMIT 100`,
        params
      ),
      pool.query(
        `SELECT COALESCE(u.role, 'unknown') AS role, la.outcome, COUNT(*) AS attemptCount
         FROM login_attempts la
         LEFT JOIN users u ON u.id = la.user_id
         WHERE la.created_at >= ? AND la.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(u.role, 'unknown'), la.outcome
         ORDER BY role, la.outcome`,
        params
      ),
    ]);

    const dailyByDate = new Map();
    for (const row of dailyRows) {
      const date = String(row.activityDate).slice(0, 10);
      if (!dailyByDate.has(date)) dailyByDate.set(date, { date, successes: 0, failures: 0 });
      dailyByDate.get(date)[row.outcome === 'success' ? 'successes' : 'failures'] = Number(row.attemptCount || 0);
    }
    const loginAttemptsByDate = Array.from({ length: range.dayCount }, (_, index) => {
      const date = new Date(range.startTime + index * 86400000).toISOString().slice(0, 10);
      return dailyByDate.get(date) || { date, successes: 0, failures: 0 };
    });
    const suspiciousActivities = [
      ...accountFailureRows.map((row) => ({
        type: 'repeated_account_failures',
        severity: Number(row.failures) >= 10 ? 'high' : 'medium',
        email: row.email,
        sourceIp: row.sourceIp,
        failures: Number(row.failures),
        distinctAccounts: 1,
        bucketStart: row.bucketStart,
      })),
      ...ipFailureRows.map((row) => ({
        type: 'multiple_accounts_from_ip',
        severity: 'high',
        email: null,
        sourceIp: row.sourceIp,
        failures: Number(row.failures),
        distinctAccounts: Number(row.distinctAccounts),
        bucketStart: row.bucketStart,
      })),
    ].sort((a, b) => b.failures - a.failures);
    const totals = totalsRows[0] || {};
    const roleTotals = new Map(['student', 'counsellor', 'admin', 'unknown'].map((role) => [
      role,
      { role, successes: 0, failures: 0 },
    ]));
    for (const row of roleRows) {
      const entry = roleTotals.get(row.role);
      if (entry && ['success', 'failure'].includes(row.outcome)) {
        entry[row.outcome === 'success' ? 'successes' : 'failures'] = Number(row.attemptCount || 0);
      }
    }

    res.json({
      success: true,
      analytics: {
        startDate,
        endDate,
        totals: {
          attempts: Number(totals.attempts || 0),
          successes: Number(totals.successes || 0),
          failures: Number(totals.failures || 0),
          suspiciousPatterns: suspiciousActivities.length,
        },
        accountsByRoleAndStatus: accountStatusRows.map((row) => ({
          role: row.role,
          isActive: Boolean(row.isActive),
          count: Number(row.accountCount || 0),
        })),
        loginAttemptsByRole: [...roleTotals.values()],
        loginAttemptsByDate,
        suspiciousActivities,
        suspiciousPatternsTruncated: accountFailureRows.length === 100 || ipFailureRows.length === 100,
        suspiciousThresholds: {
          accountFailuresIn15Minutes: 5,
          ipFailuresIn15Minutes: 10,
          distinctAccountsForIpPattern: 3,
          retentionDays: 180,
          note: 'Patterns are review flags, not confirmed incidents.',
        },
      },
    });
  } catch (err) {
    console.error('Get admin security analytics error:', err);
    sendError(res, 'Could not load login security analytics');
  }
}

async function getCounsellorAnalytics(req, res) {
  const { startDate, endDate } = req.query;
  const range = parseDateRange(startDate, endDate);
  if (!range) return sendError(res, 'Provide a valid date range in YYYY-MM-DD format, no longer than 366 days', 400);

  const knownStatuses = ['pending', 'confirmed', 'rescheduled', 'cancelled', 'completed', 'declined'];
  const params = [`${startDate} 00:00:00`, `${endDate} 00:00:00`];
  try {
    const [[counsellorRows], [appointmentRows], [sessionRows]] = await Promise.all([
      pool.query(
        `SELECT c.id AS counsellorId, u.id AS userId, u.first_name AS firstName,
                u.last_name AS lastName, u.email, u.is_active AS accountActive,
                c.department, c.title
         FROM counsellors c
         JOIN users u ON u.id = c.user_id
         WHERE u.role = 'counsellor'
         ORDER BY u.first_name, u.last_name`
      ),
      pool.query(
        `SELECT a.counsellor_id AS counsellorId, a.status, COUNT(*) AS appointmentCount
         FROM appointments a
         JOIN availability_slots s ON s.id = a.slot_id
         WHERE s.start_time >= ? AND s.start_time < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY a.counsellor_id, a.status`,
        params
      ),
      pool.query(
        `SELECT a.counsellor_id AS counsellorId, DATE(cs.started_at) AS sessionDate,
                COUNT(*) AS sessionCount,
                SUM(CASE WHEN cs.ended_at IS NOT NULL THEN 1 ELSE 0 END) AS finishedSessions,
                SUM(CASE WHEN cs.ended_at IS NOT NULL AND cs.duration_seconds IS NOT NULL THEN cs.duration_seconds ELSE 0 END) AS durationSecondsTotal,
                SUM(CASE WHEN cs.ended_at IS NOT NULL AND cs.duration_seconds IS NOT NULL THEN 1 ELSE 0 END) AS durationSampleCount
         FROM counselling_sessions cs
         JOIN appointments a ON a.id = cs.appointment_id
         WHERE cs.started_at >= ? AND cs.started_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY a.counsellor_id, DATE(cs.started_at)
         ORDER BY DATE(cs.started_at)`,
        params
      ),
    ]);

    const counsellors = new Map(counsellorRows.map((row) => [Number(row.counsellorId), {
      counsellorId: Number(row.counsellorId),
      userId: Number(row.userId),
      firstName: row.firstName,
      lastName: row.lastName,
      email: row.email,
      accountActive: Boolean(row.accountActive),
      department: row.department,
      title: row.title,
      appointments: 0,
      appointmentCountsByStatus: Object.fromEntries(knownStatuses.map((status) => [status, 0])),
      sessionsStarted: 0,
      finishedSessions: 0,
      durationSecondsTotal: 0,
      durationSampleCount: 0,
      averageDurationSeconds: 0,
    }]));
    const appointmentsByStatus = Object.fromEntries(knownStatuses.map((status) => [status, 0]));
    for (const row of appointmentRows) {
      const counsellor = counsellors.get(Number(row.counsellorId));
      const count = Number(row.appointmentCount || 0);
      if (counsellor && Object.prototype.hasOwnProperty.call(counsellor.appointmentCountsByStatus, row.status)) {
        counsellor.appointments += count;
        counsellor.appointmentCountsByStatus[row.status] += count;
        appointmentsByStatus[row.status] += count;
      }
    }

    const sessionsByDateMap = new Map();
    let totalSessions = 0;
    let finishedSessions = 0;
    let durationSecondsTotal = 0;
    let durationSampleCount = 0;
    for (const row of sessionRows) {
      const date = String(row.sessionDate).slice(0, 10);
      const count = Number(row.sessionCount || 0);
      const finished = Number(row.finishedSessions || 0);
      const durationTotal = Number(row.durationSecondsTotal || 0);
      const durationSamples = Number(row.durationSampleCount || 0);
      const counsellor = counsellors.get(Number(row.counsellorId));
      if (!sessionsByDateMap.has(date)) sessionsByDateMap.set(date, { date, count: 0 });
      sessionsByDateMap.get(date).count += count;
      totalSessions += count;
      finishedSessions += finished;
      durationSecondsTotal += durationTotal;
      durationSampleCount += durationSamples;
      if (counsellor) {
        counsellor.sessionsStarted += count;
        counsellor.finishedSessions += finished;
        counsellor.durationSecondsTotal += durationTotal;
        counsellor.durationSampleCount += durationSamples;
      }
    }
    for (const counsellor of counsellors.values()) {
      counsellor.averageDurationSeconds = counsellor.durationSampleCount
        ? counsellor.durationSecondsTotal / counsellor.durationSampleCount
        : 0;
      delete counsellor.durationSecondsTotal;
      delete counsellor.durationSampleCount;
    }
    const sessionsByDate = Array.from({ length: range.dayCount }, (_, index) => {
      const date = new Date(range.startTime + index * 86400000).toISOString().slice(0, 10);
      return sessionsByDateMap.get(date) || { date, count: 0 };
    });

    res.json({
      success: true,
      analytics: {
        startDate,
        endDate,
        totals: {
          appointments: Object.values(appointmentsByStatus).reduce((sum, count) => sum + count, 0),
          sessionsStarted: totalSessions,
          finishedSessions,
          averageDurationSeconds: durationSampleCount ? durationSecondsTotal / durationSampleCount : 0,
        },
        appointmentsByStatus: knownStatuses.map((status) => ({ status, count: appointmentsByStatus[status] })),
        sessionsByDate,
        counsellors: [...counsellors.values()],
      },
    });
  } catch (err) {
    console.error('Get counsellor analytics error:', err);
    sendError(res, 'Could not load counsellor activity analytics');
  }
}

async function getCounsellorActivityDetails(req, res) {
  const { startDate, endDate, counsellorId, status, date, eventType, finishedOnly } = req.query;
  const range = parseDateRange(startDate, endDate);
  if (!range) return sendError(res, 'Provide a valid date range in YYYY-MM-DD format, no longer than 366 days', 400);

  const knownStatuses = ['pending', 'confirmed', 'rescheduled', 'cancelled', 'completed', 'declined'];
  if (status && !knownStatuses.includes(status)) return sendError(res, 'Invalid appointment status', 400);
  if (counsellorId !== undefined && (!/^\d+$/.test(String(counsellorId)) || Number(counsellorId) < 1)) {
    return sendError(res, 'Invalid counsellor account', 400);
  }
  if (eventType && !['appointment', 'session'].includes(eventType)) return sendError(res, 'Invalid activity type', 400);
  if (finishedOnly !== undefined && !['true', 'false'].includes(String(finishedOnly))) {
    return sendError(res, 'Invalid finished-session filter', 400);
  }
  if (finishedOnly === 'true' && eventType !== 'session') {
    return sendError(res, 'Finished-session records require the session activity filter', 400);
  }
  if (date && (!parseDateRange(date, date) || date < startDate || date > endDate)) {
    return sendError(res, 'The selected date must be within the requested date range', 400);
  }

  const filters = [];
  const params = [];
  if (eventType === 'session') {
    filters.push('cs.started_at >= ?', 'cs.started_at < DATE_ADD(?, INTERVAL 1 DAY)');
  } else {
    filters.push('s.start_time >= ?', 's.start_time < DATE_ADD(?, INTERVAL 1 DAY)');
  }
  params.push(`${startDate} 00:00:00`, `${endDate} 00:00:00`);
  if (counsellorId) {
    filters.push('a.counsellor_id = ?');
    params.push(Number(counsellorId));
  }
  if (status) {
    filters.push('a.status = ?');
    params.push(status);
  }
  if (eventType === 'session') filters.push('cs.started_at IS NOT NULL');
  if (finishedOnly === 'true') filters.push('cs.ended_at IS NOT NULL');
  if (date) {
    filters.push(eventType === 'session' ? 'DATE(cs.started_at) = ?' : 'DATE(s.start_time) = ?');
    params.push(date);
  }

  try {
    const [rows] = await pool.query(
      `SELECT a.id AS appointmentId, a.status,
              s.start_time AS scheduledStartTime, s.end_time AS scheduledEndTime,
              a.created_at AS appointmentCreatedAt, a.updated_at AS appointmentUpdatedAt,
              c.id AS counsellorId, cu.id AS counsellorUserId, cu.is_active AS counsellorActive,
              cu.first_name AS counsellorFirstName, cu.last_name AS counsellorLastName,
              cu.email AS counsellorEmail,
              st.student_number AS studentNumber,
              su.first_name AS studentFirstName, su.last_name AS studentLastName,
              su.email AS studentEmail, su.phone AS studentPhone,
              cs.id AS sessionId, cs.started_at AS sessionStartedAt, cs.ended_at AS sessionEndedAt,
              cs.updated_at AS sessionUpdatedAt,
              cs.duration_seconds AS durationSeconds
       FROM appointments a
       JOIN availability_slots s ON s.id = a.slot_id
       JOIN counsellors c ON c.id = a.counsellor_id
       JOIN users cu ON cu.id = c.user_id AND cu.role = 'counsellor'
       JOIN students st ON st.id = a.student_id
       JOIN users su ON su.id = st.user_id
       LEFT JOIN counselling_sessions cs ON cs.appointment_id = a.id
       WHERE ${filters.join(' AND ')}
       ORDER BY s.start_time DESC LIMIT 500`,
      params
    );
    res.json({
      success: true,
      details: rows,
      limit: 500,
      privacy: 'Student name and contact details are included for counsellor operations. Notes, reasons, and counselling content are excluded.',
    });
  } catch (err) {
    console.error('Get counsellor activity details error:', err);
    sendError(res, 'Could not load counsellor activity details');
  }
}

async function getAdminAppointmentDetails(req, res) {
  const { startDate, endDate, status, date, counsellorId } = req.query;
  const range = parseDateRange(startDate, endDate);
  if (!range) return sendError(res, 'Provide a valid date range in YYYY-MM-DD format, no longer than 366 days', 400);
  const knownStatuses = ['pending', 'confirmed', 'rescheduled', 'cancelled', 'completed', 'declined'];
  if (status && !knownStatuses.includes(status)) return sendError(res, 'Invalid appointment status', 400);
  if (date && (!parseDateRange(date, date) || date < startDate || date > endDate)) {
    return sendError(res, 'The selected date must be within the requested date range', 400);
  }
  if (counsellorId !== undefined && (!/^\d+$/.test(String(counsellorId)) || Number(counsellorId) < 1)) {
    return sendError(res, 'Invalid counsellor account', 400);
  }
  if (!req.user || req.user.role !== 'admin'
    || (req.user.adminDepartment != null && !['it', 'counselling'].includes(req.user.adminDepartment))) {
    return sendError(res, 'Admin access required', 403);
  }

  const managerView = req.user.adminDepartment === 'counselling';
  const studentFields = managerView
    ? `,
              st.student_number AS studentNumber,
              su.first_name AS studentFirstName, su.last_name AS studentLastName,
              su.email AS studentEmail, su.phone AS studentPhone`
    : '';
  const studentJoins = managerView
    ? `JOIN students st ON st.id = a.student_id
       JOIN users su ON su.id = st.user_id`
    : '';
  const filters = ['s.start_time >= ?', 's.start_time < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [`${startDate} 00:00:00`, `${endDate} 00:00:00`];
  if (status) {
    filters.push('a.status = ?');
    params.push(status);
  }
  if (date) {
    filters.push('DATE(s.start_time) = ?');
    params.push(date);
  }
  if (counsellorId) {
    filters.push('a.counsellor_id = ?');
    params.push(Number(counsellorId));
  }

  try {
    const [rows] = await pool.query(
      `SELECT a.id AS appointmentId, a.status,
              a.created_at AS appointmentCreatedAt, a.updated_at AS appointmentUpdatedAt,
              s.start_time AS scheduledStartTime, s.end_time AS scheduledEndTime,
              c.id AS counsellorId, cu.id AS counsellorUserId,
              cu.first_name AS counsellorFirstName, cu.last_name AS counsellorLastName,
              cu.email AS counsellorEmail, cu.is_active AS counsellorActive${studentFields},
              cs.id AS sessionId, cs.started_at AS sessionStartedAt,
              cs.ended_at AS sessionEndedAt, cs.updated_at AS sessionUpdatedAt,
              cs.duration_seconds AS durationSeconds
       FROM appointments a
       JOIN availability_slots s ON s.id = a.slot_id
       JOIN counsellors c ON c.id = a.counsellor_id
       JOIN users cu ON cu.id = c.user_id AND cu.role = 'counsellor'
       ${studentJoins}
       LEFT JOIN counselling_sessions cs ON cs.appointment_id = a.id
       WHERE ${filters.join(' AND ')}
       ORDER BY s.start_time DESC, a.id DESC LIMIT 500`,
      params
    );
    res.json({
      success: true,
      appointments: rows,
      limit: 500,
      studentIdentityIncluded: managerView,
    });
  } catch (err) {
    console.error('Get admin appointment details error:', err);
    sendError(res, 'Could not load appointment source records');
  }
}

async function getAuditLogs(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT a.id, a.action, a.entity_type AS entityType, a.entity_id AS entityId,
              a.details, a.ip_address AS sourceIp, u.email AS actorEmail,
              a.created_at AS createdAt
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC LIMIT 200`
    );
    res.json({ success: true, auditLogs: rows });
  } catch (err) {
    console.error('Get audit logs error:', err);
    sendError(res, 'Could not load audit activity');
  }
}

async function getUsers(req, res) {
  try {
    const userFilter = req.user.adminDepartment === 'counselling' ? "WHERE role = 'counsellor'" : '';
    const [rows] = await pool.query(
      `SELECT id, email, role, first_name AS firstName, last_name AS lastName,
              admin_department AS adminDepartment, is_active AS isActive,
              last_login AS lastLogin, created_at AS createdAt
       FROM users ${userFilter} ORDER BY created_at DESC LIMIT 250`
    );
    res.json({ success: true, users: rows });
  } catch (err) {
    console.error('Get users error:', err);
    sendError(res, 'Could not load user accounts');
  }
}

async function createAdminUser(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendError(res, errors.array().map((error) => error.msg).join('. '), 400);
  const firstName = String(req.body.firstName || '').trim();
  const lastName = String(req.body.lastName || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password;
  const adminDepartment = req.body.adminDepartment;
  if (!req.user || req.user.role !== 'admin'
    || (req.user.adminDepartment != null && req.user.adminDepartment !== 'it')) {
    return sendError(res, 'Only an IT System Admin can create admin accounts', 403);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !firstName || firstName.length > 100
    || !lastName || lastName.length > 100
    || typeof password !== 'string' || password.length < 8
    || !['it', 'counselling'].includes(adminDepartment)) {
    return sendError(res, 'Provide a valid name, email, password, and admin department', 400);
  }

  let conn;
  try {
    const passwordHash = await hashPassword(password);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [existingUsers] = await conn.query('SELECT id FROM users WHERE email = ? FOR UPDATE', [email]);
    if (existingUsers.length) {
      await conn.rollback();
      return sendError(res, 'This email already has an account. Use account management to change its role.', 409);
    }

    const [result] = await conn.query(
      `INSERT INTO users
         (email, password_hash, role, admin_department, first_name, last_name, is_active, is_verified)
       VALUES (?, ?, 'admin', ?, ?, ?, 1, 1)`,
      [email, passwordHash, adminDepartment, firstName, lastName]
    );
    await conn.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
       VALUES (?, 'user.created', 'user', ?, ?, ?)`,
      [
        req.user.id,
        result.insertId,
        JSON.stringify({ email, role: 'admin', adminDepartment }),
        req.ip || null,
      ]
    );
    await conn.commit();
    res.status(201).json({
      success: true,
      message: 'Admin account created. The new administrator can now sign in.',
      user: {
        id: result.insertId,
        email,
        role: 'admin',
        adminDepartment,
        firstName,
        lastName,
        isActive: true,
        isVerified: true,
      },
    });
  } catch (err) {
    if (conn) await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return sendError(res, 'This email already has an account. Use account management to change its role.', 409);
    }
    console.error('Create admin account error:', err);
    sendError(res, 'Could not create the admin account');
  } finally {
    if (conn) conn.release();
  }
}

async function getCounsellorApplications(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT id, email, first_name AS firstName, last_name AS lastName,
              department, specialisations, created_at AS createdAt
       FROM counsellor_applications
       WHERE status = 'pending'
       ORDER BY created_at ASC`
    );
    res.json({
      success: true,
      applications: rows.map((row) => ({
        ...row,
        specialisations: parseSpecialisations(row.specialisations),
      })),
    });
  } catch (err) {
    console.error('Get counsellor applications error:', err);
    sendError(res, 'Could not load counsellor account requests');
  }
}

async function getCounsellorProfiles(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT c.id, u.email, u.first_name AS firstName, u.last_name AS lastName,
              u.is_active AS accountActive, c.title, c.department,
              c.office_location AS officeLocation, c.bio, c.specialisations,
              c.years_experience AS yearsExperience,
              c.is_accepting_appointments AS isAcceptingAppointments
       FROM counsellors c
       JOIN users u ON u.id = c.user_id
       WHERE u.role = 'counsellor'
       ORDER BY u.first_name, u.last_name`
    );
    res.json({
      success: true,
      counsellors: rows.map((row) => ({
        ...row,
        accountActive: Boolean(row.accountActive),
        isAcceptingAppointments: Boolean(row.isAcceptingAppointments),
        specialisations: parseSpecialisations(row.specialisations),
      })),
    });
  } catch (err) {
    console.error('Get managed counsellor profiles error:', err);
    sendError(res, 'Could not load counsellor profiles');
  }
}

async function getCounsellorSchedule(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT s.id, s.start_time AS startTime, s.end_time AS endTime, s.status,
              u.first_name AS counsellorFirstName, u.last_name AS counsellorLastName
       FROM availability_slots s
       JOIN counsellors c ON c.id = s.counsellor_id
       JOIN users u ON u.id = c.user_id
       WHERE u.role = 'counsellor' AND s.end_time > UTC_TIMESTAMP()
       ORDER BY s.start_time ASC LIMIT 500`
    );
    res.json({ success: true, schedule: rows });
  } catch (err) {
    console.error('Get counsellor schedule error:', err);
    sendError(res, 'Could not load counsellor schedules');
  }
}

async function reviewCounsellorApplication(req, res) {
  const applicationId = Number(req.params.id);
  const { action } = req.body;
  if (!Number.isInteger(applicationId) || applicationId < 1) return sendError(res, 'Invalid request', 400);
  if (!['approve', 'reject'].includes(action)) return sendError(res, 'Choose approve or reject', 400);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[application]] = await conn.query(
      `SELECT id, email, password_hash, first_name, last_name, department,
              specialisations, status
       FROM counsellor_applications WHERE id = ? FOR UPDATE`,
      [applicationId]
    );
    if (!application) {
      await conn.rollback();
      return sendError(res, 'Counsellor request not found', 404);
    }
    if (application.status !== 'pending') {
      await conn.rollback();
      return sendError(res, 'This counsellor request has already been reviewed', 409);
    }

    let userId = null;
    if (action === 'approve') {
      if (!application.password_hash) {
        await conn.rollback();
        return sendError(res, 'This request is missing its password and cannot be approved', 409);
      }

      const [[existingUser]] = await conn.query('SELECT id FROM users WHERE email = ? FOR UPDATE', [application.email]);
      if (existingUser) {
        await conn.rollback();
        return sendError(res, 'An account already uses this email; reject this request and review the existing account', 409);
      }

      const specialisations = parseSpecialisations(application.specialisations);
      if (!specialisations.length) {
        await conn.rollback();
        return sendError(res, 'This request has no valid job specialisation', 409);
      }
      const [userResult] = await conn.query(
        `INSERT INTO users (email, password_hash, role, first_name, last_name, is_active, is_verified)
         VALUES (?, ?, 'counsellor', ?, ?, 1, 1)`,
        [application.email, application.password_hash, application.first_name, application.last_name]
      );
      userId = userResult.insertId;
      await conn.query(
        `INSERT INTO counsellors (user_id, department, specialisations)
         VALUES (?, ?, ?)`,
        [userId, application.department, JSON.stringify(specialisations)]
      );
    }

    await conn.query(
      `UPDATE counsellor_applications
       SET status = ?, password_hash = NULL, reviewed_by_user_id = ?, user_id = ?, reviewed_at = NOW()
       WHERE id = ?`,
      [action === 'approve' ? 'approved' : 'rejected', req.user.id, userId, applicationId]
    );
    await addAudit(conn, req.user.id, `counsellor.application.${action === 'approve' ? 'approved' : 'rejected'}`, 'counsellor_application', applicationId, {
      email: application.email,
      userId,
    }, req.ip);
    await conn.commit();
    return res.json({
      success: true,
      message: action === 'approve'
        ? 'Counsellor request approved. The account can now sign in.'
        : 'Counsellor request rejected.',
    });
  } catch (err) {
    await conn.rollback();
    console.error('Review counsellor application error:', err);
    return sendError(res, 'Could not review this counsellor request');
  } finally {
    conn.release();
  }
}

async function updateUser(req, res) {
  const { role, isActive } = req.body;
  if (!['student', 'counsellor', 'admin'].includes(role) || typeof isActive !== 'boolean') {
    return sendError(res, 'Provide a valid role and account status', 400);
  }
  const isCounsellorManager = req.user.adminDepartment === 'counselling';
  const requestedDepartment = role === 'admin' ? req.body.adminDepartment || null : null;
  if (role === 'admin' && requestedDepartment !== null && !['it', 'counselling'].includes(requestedDepartment)) {
    return sendError(res, 'Choose IT or Counselling for the admin department', 400);
  }
  if (isCounsellorManager && role !== 'counsellor') {
    return sendError(res, 'Counsellor Managers can only manage counsellor accounts', 403);
  }
  if (Number(req.params.id) === req.user.id && (!isActive || role !== 'admin')) {
    return sendError(res, 'You cannot deactivate or remove your own administrator access', 400);
  }
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId < 1) return sendError(res, 'Invalid user', 400);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[user]] = await conn.query(
      'SELECT id, role, admin_department AS adminDepartment, is_verified AS isVerified FROM users WHERE id = ? FOR UPDATE',
      [userId]
    );
    if (!user) {
      await conn.rollback();
      return sendError(res, 'User not found', 404);
    }
    if (role === 'admin' && !Number(user.isVerified)) {
      await conn.rollback();
      return sendError(res, 'The account must verify its email before receiving admin access', 409);
    }
    if (isCounsellorManager && user.role !== 'counsellor') {
      await conn.rollback();
      return sendError(res, 'Counsellor Managers can only manage counsellor accounts', 403);
    }
    if (role === 'admin' && !requestedDepartment
      && (user.role !== 'admin' || user.adminDepartment !== null)) {
      await conn.rollback();
      return sendError(res, 'Assign an admin department before granting admin access', 400);
    }
    const isLeavingSystemAdmin = user.role === 'admin'
      && (user.adminDepartment === 'it' || user.adminDepartment == null)
      && (role !== 'admin' || requestedDepartment !== 'it' || !isActive);
    if (isLeavingSystemAdmin) {
      const [[remainingSystemAdmins]] = await conn.query(
        `SELECT COUNT(*) AS total FROM users
         WHERE id <> ? AND role = 'admin' AND is_active = 1
           AND (admin_department = 'it' OR admin_department IS NULL)`,
        [userId]
      );
      if (Number(remainingSystemAdmins.total) === 0) {
        await conn.rollback();
        return sendError(res, 'At least one active IT System Admin or unassigned admin must remain', 409);
      }
    }
    if (role === 'student') {
      const [[studentProfile]] = await conn.query('SELECT id FROM students WHERE user_id = ?', [userId]);
      if (!studentProfile) {
        await conn.rollback();
        return sendError(res, 'A student number is required before assigning the student role', 409);
      }
    }
    let counsellorProfile = null;
    if (role === 'counsellor') {
      [[counsellorProfile]] = await conn.query('SELECT id FROM counsellors WHERE user_id = ? LIMIT 1', [userId]);
      if (!counsellorProfile) {
        await conn.query('INSERT INTO counsellors (user_id) VALUES (?)', [userId]);
        [[counsellorProfile]] = await conn.query('SELECT id FROM counsellors WHERE user_id = ? LIMIT 1', [userId]);
      }
    }

    await conn.query(
      'UPDATE users SET role = ?, admin_department = ?, is_active = ? WHERE id = ?',
      [role, requestedDepartment, isActive ? 1 : 0, userId]
    );
    await addAudit(conn, req.user.id, 'user.updated', 'user', userId, {
      role,
      adminDepartment: requestedDepartment,
      isActive,
    }, req.ip);
    await conn.commit();
    res.json({ success: true, message: 'Account updated' });
  } catch (err) {
    await conn.rollback();
    console.error('Update user error:', err);
    sendError(res, 'Could not update account');
  } finally {
    conn.release();
  }
}

module.exports = {
  getCounsellors,
  getCounsellorProfile,
  updateCounsellorProfile,
  getAvailableSlots,
  getAppointments,
  createAppointment,
  getAvailability,
  createAvailability,
  updateAvailability,
  updateAppointment,
  requestReschedule,
  reviewReschedule,
  createSession,
  endSession,
  getNotifications,
  markNotificationRead,
  getAdminSummary,
  getAdminAnalytics,
  getAdminSystemHealth,
  getAdminAppointmentDetails,
  getAdminLoginAttempts,
  getAdminSecurityAnalytics,
  getCounsellorAnalytics,
  getCounsellorActivityDetails,
  getAuditLogs,
  getUsers,
  createAdminUser,
  getCounsellorApplications,
  getCounsellorProfiles,
  getCounsellorSchedule,
  reviewCounsellorApplication,
  updateUser,
};