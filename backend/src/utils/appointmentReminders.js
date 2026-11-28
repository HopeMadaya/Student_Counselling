const pool = require('../database/connection');
const { sendAppointmentStatusEmails } = require('./appointmentEmail');

const reminderWindows = [
  { event: 'reminder_30_minutes', startSeconds: 29 * 60 + 30, endSeconds: 30 * 60 + 30 },
  { event: 'reminder_10_minutes', startSeconds: 9 * 60 + 30, endSeconds: 10 * 60 + 30 },
];

let remindersInProgress = false;

async function sendAppointmentReminders() {
  if (remindersInProgress) return;
  remindersInProgress = true;
  try {
    for (const reminder of reminderWindows) {
      try {
        const template = `appointment_${reminder.event}`;
        const [appointments] = await pool.query(
          `SELECT a.id AS appointmentId,
                  su.email AS studentEmail, su.first_name AS studentFirstName,
                  cu.email AS counsellorEmail, cu.first_name AS counsellorFirstName,
                  s.start_time AS scheduledStartTime, s.end_time AS scheduledEndTime
           FROM appointments a
           JOIN students st ON st.id = a.student_id
           JOIN users su ON su.id = st.user_id
           JOIN counsellors c ON c.id = a.counsellor_id
           JOIN users cu ON cu.id = c.user_id
           JOIN availability_slots s ON s.id = a.slot_id
           WHERE a.status IN ('confirmed', 'rescheduled')
             AND s.start_time >= DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND)
             AND s.start_time <= DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND)
             AND (
               NOT EXISTS (
                 SELECT 1 FROM email_logs l
                 WHERE l.related_type = 'appointment'
                   AND l.related_id = a.id
                   AND l.template = ?
                   AND l.status = 'sent'
                   AND LOWER(l.recipient_email) = LOWER(su.email)
               )
               OR NOT EXISTS (
                 SELECT 1 FROM email_logs l
                 WHERE l.related_type = 'appointment'
                   AND l.related_id = a.id
                   AND l.template = ?
                   AND l.status = 'sent'
                   AND LOWER(l.recipient_email) = LOWER(cu.email)
               )
             )`,
          [reminder.startSeconds, reminder.endSeconds, template, template]
        );

        for (const appointment of appointments) {
          await sendAppointmentStatusEmails({
            appointmentId: appointment.appointmentId,
            event: reminder.event,
            student: { email: appointment.studentEmail, firstName: appointment.studentFirstName },
            counsellor: { email: appointment.counsellorEmail, firstName: appointment.counsellorFirstName },
            scheduledStartTime: appointment.scheduledStartTime,
            scheduledEndTime: appointment.scheduledEndTime,
            skipSentRecipients: true,
          });
        }
      } catch (error) {
        console.error(`Appointment reminder (${reminder.event}) error:`, error);
      }
    }
  } finally {
    remindersInProgress = false;
  }
}

function startAppointmentReminderScheduler() {
  void sendAppointmentReminders();
  const timer = setInterval(() => {
    void sendAppointmentReminders();
  }, 30 * 1000);
  timer.unref();
  return timer;
}

module.exports = { sendAppointmentReminders, startAppointmentReminderScheduler };
