const pool = require('../database/connection');
const config = require('../config');
const { createEmailTransporter } = require('./emailTransporter');

const emailEvents = {
  requested: {
    subject: 'Appointment request received',
    message: 'A counselling appointment request has been submitted and is waiting for the counsellor to review it.',
  },
  approved: {
    subject: 'Appointment request approved',
    message: 'The counselling appointment request has been approved.',
  },
  declined: {
    subject: 'Appointment request declined',
    message: 'The counselling appointment request was declined. Please sign in to the system to review the update.',
  },
  cancelled: {
    subject: 'Appointment cancelled',
    message: 'The counselling appointment has been cancelled and its time is available again.',
  },
  completed: {
    subject: 'Appointment completed',
    message: 'The counselling appointment has been marked complete.',
  },
  reschedule_requested: {
    subject: 'Appointment time change requested',
    message: 'A new time has been proposed for this counselling appointment and is waiting for the counsellor to review it.',
  },
  reschedule_approved: {
    subject: 'Appointment time change approved',
    message: 'The counselling appointment has been moved to the newly approved time.',
  },
  reschedule_declined: {
    subject: 'Appointment time change declined',
    message: 'The proposed time change was declined. The appointment remains at its original time.',
  },
  reminder_30_minutes: {
    subject: 'Appointment reminder: 30 minutes',
    message: 'Your counselling appointment starts in approximately 30 minutes.',
  },
  reminder_10_minutes: {
    subject: 'Appointment reminder: 10 minutes',
    message: 'Your counselling appointment starts in approximately 10 minutes. The voice or video call can now be joined.',
  },
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatAppointmentTime(value) {
  const date = value instanceof Date ? value : new Date(`${String(value).replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-UG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Kampala',
  }).format(date);
}

function logEmailResult(email, subject, event, status, errorMessage, appointmentId) {
  return pool.query(
    `INSERT INTO email_logs (recipient_email, subject, template, status, error_message, related_type, related_id)
     VALUES (?, ?, ?, ?, ?, 'appointment', ?)`,
    [email, subject, `appointment_${event}`, status, errorMessage, appointmentId]
  );
}

async function sendAppointmentStatusEmails({
  appointmentId,
  event,
  student,
  counsellor,
  scheduledStartTime,
  scheduledEndTime,
  proposedStartTime,
  proposedEndTime,
  skipSentRecipients = false,
}) {
  const eventDetails = emailEvents[event];
  if (!eventDetails) throw new Error(`Unsupported appointment email event: ${event}`);

  const useProposedTime = ['reschedule_requested', 'reschedule_approved'].includes(event)
    && proposedStartTime && proposedEndTime;
  const startTime = useProposedTime ? proposedStartTime : scheduledStartTime;
  const endTime = useProposedTime ? proposedEndTime : scheduledEndTime;
  const schedule = `Scheduled time: ${formatAppointmentTime(startTime)} – ${formatAppointmentTime(endTime)} (East Africa Time)`;
  const recipients = [
    { email: student.email, firstName: student.firstName },
    { email: counsellor.email, firstName: counsellor.firstName },
  ];
  const sentRecipients = new Set();
  if (skipSentRecipients) {
    const [sentRows] = await pool.query(
      `SELECT recipient_email
       FROM email_logs
       WHERE related_type = 'appointment'
         AND related_id = ?
         AND template = ?
         AND status = 'sent'
         AND LOWER(recipient_email) IN (?, ?)`,
      [
        appointmentId,
        `appointment_${event}`,
        recipients[0].email.toLowerCase(),
        recipients[1].email.toLowerCase(),
      ]
    );
    for (const row of sentRows) sentRecipients.add(String(row.recipient_email).toLowerCase());
  }

  let transporter;
  let transportError = null;
  try {
    transporter = createEmailTransporter(config.email);
  } catch (error) {
    transportError = error;
  }

  let sentCount = 0;
  let failedCount = 0;
  try {
    for (const recipient of recipients) {
      if (sentRecipients.has(recipient.email.toLowerCase())) {
        sentCount += 1;
        continue;
      }
      const subject = `UCU Tele-Counselling: ${eventDetails.subject}`;
      let status = 'failed';
      let errorMessage = transportError ? transportError.message : null;

      if (transporter) {
        try {
          const result = await transporter.sendMail({
            from: config.email.from,
            to: recipient.email,
            subject,
            text: `Hello ${recipient.firstName},\n\n${eventDetails.message}\n${schedule}\n\nSign in to UCU Tele-Counselling to view the appointment details. This email does not include confidential counselling information.`,
            html: `<p>Hello ${escapeHtml(recipient.firstName)},</p><p>${escapeHtml(eventDetails.message)}</p><p>${escapeHtml(schedule)}</p><p>Sign in to UCU Tele-Counselling to view the appointment details. This email does not include confidential counselling information.</p>`,
          });
          const accepted = Array.isArray(result.accepted)
            && result.accepted.some((address) => String(address).toLowerCase() === recipient.email.toLowerCase());
          if (!accepted) throw new Error('SMTP provider did not accept the appointment notification recipient');
          status = 'sent';
          sentCount += 1;
        } catch (error) {
          errorMessage = error.message;
          failedCount += 1;
        }
      } else {
        failedCount += 1;
      }

      try {
        await logEmailResult(recipient.email, subject, event, status, errorMessage, appointmentId);
      } catch (error) {
        console.error('Appointment email log error:', error);
      }
    }
  } finally {
    if (transporter) {
      try {
        transporter.close();
      } catch (error) {
        console.error('Appointment email transport close error:', error);
      }
    }
  }

  if (transportError) console.error('Appointment email transport error:', transportError);
  return {
    status: failedCount === 0 ? 'sent' : sentCount === 0 ? 'failed' : 'partial',
    sentCount,
    failedCount,
  };
}

module.exports = { sendAppointmentStatusEmails };
