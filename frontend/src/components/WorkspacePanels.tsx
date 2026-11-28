import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import CallSession from './CallSession';
import { CounsellorManagerAnalyticsDashboard, SystemAdminOperationsDashboard } from './AdminAnalyticsPanels';
import { useAuth } from '../context/AuthContext';
import { connectRealtime } from '../services/realtime';
import {
  formatDateTime,
  localDateTimeInput,
  workspaceService,
} from '../services/workspaceService';
import type {
  AdminAnalytics,
  AdminDepartment,
  Appointment,
  AuditEvent,
  AvailabilitySlot,
  Counsellor,
  CounsellorApplication,
  CounsellorScheduleItem,
  CounsellorProfile,
  ManagedUser,
  ManagedCounsellorProfile,
  WorkspaceNotification,
} from '../services/workspaceService';

function errorMessage(error: unknown, fallback: string) {
  return (error as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;
}

function appointmentEmailMessage(
  message: string,
  emailNotifications?: { sentCount: number; failedCount: number } | null,
) {
  if (!emailNotifications) return message;
  if (emailNotifications.failedCount) {
    return `${message} Email could not be delivered to ${emailNotifications.failedCount} participant account(s); check the server email configuration and logs.`;
  }
  return `${message} Email sent to both participant accounts.`;
}

function auditDetailText(details: AuditEvent['details']) {
  if (!details) return '';
  if (typeof details === 'string') return details;
  return Object.entries(details).map(([key, value]) => `${key}: ${String(value)}`).join(' · ');
}

function PageHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return (
    <div className="workspace-heading">
      <p className="workspace-eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
  );
}

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function slotTimestamp(value: string) {
  return new Date(`${value.replace(' ', 'T')}Z`).getTime();
}

const bookingStages = [
  { number: 1, label: 'Choose time' },
  { number: 2, label: 'Meet counsellors' },
  { number: 3, label: 'Support area' },
  { number: 4, label: 'Review' },
] as const;

const appointmentDurationMs = 60 * 60 * 1000;

function initialAnalyticsRange() {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  return { startDate: dateInputValue(start), endDate: dateInputValue(end) };
}

function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours} hr ${remainingMinutes} min` : `${hours} hr`;
}

function SessionsOverTimeChart({ sessions }: { sessions: AdminAnalytics['sessionsByDate'] }) {
  const width = 760;
  const height = 250;
  const left = 42;
  const right = 18;
  const top = 18;
  const bottom = 202;
  const maximum = Math.max(1, ...sessions.map((item) => item.count));
  const points = sessions.map((item, index) => {
    const x = sessions.length < 2
      ? (left + width - right) / 2
      : left + (index * (width - left - right)) / (sessions.length - 1);
    const y = bottom - (item.count / maximum) * (bottom - top);
    return { ...item, x, y };
  });
  const dateStep = Math.max(1, Math.ceil(sessions.length / 6));

  return (
    <svg className="analytics-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Sessions started per day">
      <title>Sessions started per day</title>
      {[0, 0.5, 1].map((fraction) => {
        const y = bottom - fraction * (bottom - top);
        return <g key={fraction}><line className="chart-gridline" x1={left} x2={width - right} y1={y} y2={y} /><text className="chart-axis-label" x={left - 8} y={y + 4} textAnchor="end">{Math.round(maximum * fraction)}</text></g>;
      })}
      {points.length > 1 && <polyline className="sessions-line" points={points.map((point) => `${point.x},${point.y}`).join(' ')} />}
      {points.map((point, index) => (
        <g key={point.date}>
          <circle className="sessions-point" cx={point.x} cy={point.y} r="3.5"><title>{point.date}: {point.count} sessions</title></circle>
          {(index % dateStep === 0 || index === points.length - 1) && <text className="chart-axis-label" x={point.x} y={bottom + 24} textAnchor="middle">{point.date.slice(5)}</text>}
        </g>
      ))}
    </svg>
  );
}

function AppointmentOutcomesChart({ counts }: { counts: AdminAnalytics['appointmentCountsByStatus'] }) {
  const width = 760;
  const height = 250;
  const left = 24;
  const right = 24;
  const top = 26;
  const bottom = 196;
  const maximum = Math.max(1, ...counts.map((item) => item.count));
  const groupWidth = (width - left - right) / Math.max(counts.length, 1);

  return (
    <svg className="analytics-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Appointments by status">
      <title>Appointments by status</title>
      {counts.map((item, index) => {
        const barWidth = Math.min(54, groupWidth * 0.58);
        const barHeight = (item.count / maximum) * (bottom - top);
        const x = left + index * groupWidth + (groupWidth - barWidth) / 2;
        const y = bottom - barHeight;
        return (
          <g key={item.status}>
            <rect className="appointment-bar" x={x} y={y} width={barWidth} height={barHeight} rx="3"><title>{item.status}: {item.count} appointments</title></rect>
            <text className="chart-value-label" x={x + barWidth / 2} y={Math.max(top - 6, y - 7)} textAnchor="middle">{item.count}</text>
            <text className="chart-axis-label" x={left + index * groupWidth + groupWidth / 2} y={bottom + 22} textAnchor="middle">{item.status}</text>
          </g>
        );
      })}
    </svg>
  );
}

type AnalyticsMetric = 'sessions' | 'finished' | 'duration' | 'appointments';

function AnalyticsMonthlyBreakdown({ analytics }: { analytics: AdminAnalytics }) {
  const statuses = analytics.appointmentCountsByStatus;

  return (
    <section className="workspace-section analytics-breakdown" id="analytics-breakdown" aria-labelledby="analytics-breakdown-heading">
      <div className="section-heading">
        <div>
          <p className="workspace-eyebrow">Monthly drill-down</p>
          <h3 id="analytics-breakdown-heading">Where the selected-range totals come from</h3>
        </div>
      </div>
      <p className="field-hint">Each row is an aggregate calendar-month breakdown. No individual appointments, names, notes, or counselling content are included.</p>
      <div className="analytics-table-scroll">
        <table className="analytics-table">
          <caption className="sr-only">Monthly sessions, duration, and appointment status counts</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Sessions started</th>
              <th scope="col">Finished sessions</th>
              <th scope="col">Average duration</th>
              {statuses.map((item) => <th scope="col" key={item.status}>{item.status}</th>)}
            </tr>
          </thead>
          <tbody>
            {analytics.monthlyBreakdown.map((month) => (
              <tr key={month.month}>
                <th scope="row">{new Date(`${month.month}-01T00:00:00`).toLocaleDateString([], { month: 'long', year: 'numeric' })}</th>
                <td>{month.totalSessions}</td>
                <td>{month.finishedSessions}</td>
                <td>{formatDuration(month.averageDurationSeconds)}</td>
                {statuses.map((status) => (
                  <td key={status.status}>{month.appointmentCountsByStatus.find((item) => item.status === status.status)?.count || 0}</td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Selected range total</th>
              <td>{analytics.totalSessions}</td>
              <td>{analytics.finishedSessions}</td>
              <td>{formatDuration(analytics.averageDurationSeconds)}</td>
              {statuses.map((status) => <td key={status.status}>{status.count}</td>)}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function StatusLabel({ status }: { status: Appointment['status'] }) {
  return <span className={`status-label status-${status}`}>{status}</span>;
}

function sessionWindowOpen(appointment: Appointment) {
  const start = new Date(`${appointment.startTime.replace(' ', 'T')}Z`).getTime();
  const end = new Date(`${appointment.endTime.replace(' ', 'T')}Z`).getTime();
  const now = Date.now();
  return now >= start - 10 * 60 * 1000 && now < end;
}

function NotificationFeed() {
  const [items, setItems] = useState<WorkspaceNotification[]>([]);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      setItems(await workspaceService.notifications());
    } catch {
      setError('Notifications are temporarily unavailable.');
    }
  };

  useEffect(() => {
    void load();
    const socket = connectRealtime();
    socket.on('notification:new', (notification: WorkspaceNotification) => {
      setItems((current) => [notification, ...current.filter((item) => item.id !== notification.id)].slice(0, 30));
    });
    return () => { socket.disconnect(); };
  }, []);

  const markRead = async (id: number) => {
    try {
      await workspaceService.markNotificationRead(id);
      setItems((current) => current.map((item) => item.id === id ? { ...item, readAt: new Date().toISOString() } : item));
    } catch {
      setError('Could not update this notification.');
    }
  };

  return (
    <section className="workspace-section">
      <div className="section-heading">
        <div><p className="workspace-eyebrow">Updates</p><h2>Notifications</h2></div>
        <span className="section-count">{items.filter((item) => !item.readAt).length} unread</span>
      </div>
      {error && <p className="workspace-alert error">{error}</p>}
      {items.length === 0 ? <p className="empty-state">You’re up to date.</p> : (
        <ul className="notification-list">
          {items.slice(0, 5).map((item) => (
            <li className={item.readAt ? '' : 'notification-unread'} key={item.id}>
              <div><strong>{item.title}</strong><p>{item.message}</p><time>{formatDateTime(item.createdAt)}</time></div>
              {!item.readAt && <button className="text-button" onClick={() => void markRead(item.id)}>Mark read</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AppointmentCard({
  appointment,
  role,
  onAction,
  onReschedule,
  onChangeRequest,
  onJoinSession,
}: {
  appointment: Appointment;
  role: 'student' | 'counsellor' | 'admin';
  onAction: (id: number, action: 'approve' | 'decline' | 'cancel' | 'complete') => void;
  onReschedule?: (id: number) => void;
  onChangeRequest?: (id: number, changeId: number, action: 'approve' | 'decline') => void;
  onJoinSession?: (id: number, callMode: 'audio' | 'video') => void;
}) {
  return (
    <article className="appointment-row">
      <div className="appointment-main">
        <div className="appointment-titleline">
          <h3>{role === 'student' ? `With ${appointment.counsellorFirstName} ${appointment.counsellorLastName}` : `For ${appointment.studentFirstName} ${appointment.studentLastName}`}</h3>
          <StatusLabel status={appointment.status} />
        </div>
        <p>{formatDateTime(appointment.startTime)} – {formatDateTime(appointment.endTime)}</p>
        {role !== 'admin' && appointment.reasonCategory && <p className="appointment-reason">{appointment.reasonCategory}</p>}
        {role === 'counsellor' && appointment.studentNotes && (
          <p className="private-note"><strong>Student note, counsellor only:</strong> {appointment.studentNotes}</p>
        )}
      </div>
      <div className="appointment-actions">
        {role === 'counsellor' && appointment.status === 'pending' && <>
          <button className="btn btn-primary" onClick={() => onAction(appointment.id, 'approve')}>Approve</button>
          <button className="btn btn-outline" onClick={() => onAction(appointment.id, 'decline')}>Decline</button>
        </>}
        {role === 'counsellor' && ['confirmed', 'rescheduled'].includes(appointment.status) && <button className="btn btn-primary" onClick={() => onAction(appointment.id, 'complete')}>Mark complete</button>}
        {['student', 'counsellor'].includes(role) && ['confirmed', 'rescheduled'].includes(appointment.status) && onJoinSession && (
          sessionWindowOpen(appointment)
            ? <>
              <button className="btn btn-gold" onClick={() => onJoinSession(appointment.id, 'video')}>Video call</button>
              <button className="btn btn-outline" onClick={() => onJoinSession(appointment.id, 'audio')}>Voice call</button>
            </>
            : <span className="session-window-hint">Opens 10 minutes before the appointment</span>
        )}
        {role === 'student' && ['confirmed', 'rescheduled'].includes(appointment.status) && onReschedule && <button className="btn btn-outline" onClick={() => onReschedule(appointment.id)}>Request new time</button>}
        {role === 'counsellor' && ['confirmed', 'rescheduled'].includes(appointment.status) && onReschedule && <button className="btn btn-outline" onClick={() => onReschedule(appointment.id)}>Reschedule</button>}
        {role === 'student' && ['pending', 'confirmed', 'rescheduled'].includes(appointment.status) && <button className="btn btn-outline" onClick={() => onAction(appointment.id, 'cancel')}>Cancel request</button>}
        {role === 'counsellor' && appointment.changeRequestId && onChangeRequest && <>
          <p className="change-proposal">Proposed: {formatDateTime(appointment.proposedStartTime || '')} – {formatDateTime(appointment.proposedEndTime || '')}</p>
          <button className="btn btn-primary" onClick={() => onChangeRequest(appointment.id, appointment.changeRequestId!, 'approve')}>Approve change</button>
          <button className="btn btn-outline" onClick={() => onChangeRequest(appointment.id, appointment.changeRequestId!, 'decline')}>Decline change</button>
        </>}
      </div>
    </article>
  );
}

export function StudentWorkspace() {
  const [counsellors, setCounsellors] = useState<Counsellor[]>([]);
  const [timeResults, setTimeResults] = useState<{
    counsellor: Counsellor;
    slot: AvailabilitySlot;
    appointmentStartTime: string;
    appointmentEndTime: string;
  }[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [counsellorSearch, setCounsellorSearch] = useState('');
  const [selectedSpecialisation, setSelectedSpecialisation] = useState('');
  const [searchDateTime, setSearchDateTime] = useState('');
  const [selectedSlot, setSelectedSlot] = useState('');
  const [reasonCategory, setReasonCategory] = useState('Academic stress');
  const [studentNotes, setStudentNotes] = useState('');
  const [bookingStep, setBookingStep] = useState<1 | 2 | 3 | 4>(1);
  const [rescheduleAppointmentId, setRescheduleAppointmentId] = useState<number | null>(null);
  const [rescheduleSlots, setRescheduleSlots] = useState<AvailabilitySlot[]>([]);
  const [rescheduleSlotId, setRescheduleSlotId] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchingTime, setSearchingTime] = useState(false);
  const [hasSearchedTime, setHasSearchedTime] = useState(false);
  const [bookingConfirmation, setBookingConfirmation] = useState(false);
  const [minimumAppointmentTime] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [activeSession, setActiveSession] = useState<{ appointmentId: number; callMode: 'audio' | 'video' } | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [people, requests] = await Promise.all([workspaceService.counsellors(), workspaceService.appointments()]);
      setCounsellors(people);
      setAppointments(requests);
    } catch (loadError) {
      setError(errorMessage(loadError, 'Could not load counselling options.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const target = appointments.find((appointment) => appointment.id === rescheduleAppointmentId);
    if (!target) {
      setRescheduleSlots([]);
      return;
    }
    void workspaceService.slots(target.counsellorId)
      .then(setRescheduleSlots)
      .catch(() => setError('Could not load available times.'));
    setRescheduleSlotId('');
  }, [rescheduleAppointmentId, appointments]);
  useEffect(() => {
    const socket = connectRealtime();
    socket.on('availability:changed', () => {
      setTimeResults([]);
      setSelectedSlot('');
      setHasSearchedTime(false);
      setBookingStep(1);
    });
    socket.on('notification:new', (notification: WorkspaceNotification) => {
      if (notification.type === 'appointment') void load();
    });
    return () => { socket.disconnect(); };
  }, [load]);
  useEffect(() => {
    const target = appointments.find((appointment) => appointment.id === rescheduleAppointmentId);
    if (target) {
      void workspaceService.slots(target.counsellorId)
        .then(setRescheduleSlots)
        .catch(() => setError('Could not load times for this counsellor.'));
      setRescheduleSlotId('');
    } else {
      setRescheduleSlots([]);
    }
  }, [rescheduleAppointmentId, appointments]);

  const searchAvailableTimes = async () => {
    const requestedTime = new Date(searchDateTime).getTime();
    if (!searchDateTime || Number.isNaN(requestedTime) || requestedTime <= Date.now()) {
      setError('Choose a future date and time to search.');
      return;
    }
    const appointmentEndTime = requestedTime + appointmentDurationMs;
    const appointmentStartIso = new Date(requestedTime).toISOString();
    const appointmentEndIso = new Date(appointmentEndTime).toISOString();

    setSearchingTime(true);
    setError('');
    setMessage('');
    setBookingConfirmation(false);
    setTimeResults([]);
    setHasSearchedTime(false);
    setSelectedSlot('');
    try {
      const results = (await Promise.all(counsellors.map(async (counsellor) => {
        const availableSlots = await workspaceService.slots(counsellor.id);
        return availableSlots
          .filter((slot) => slotTimestamp(slot.startTime) <= requestedTime && slotTimestamp(slot.endTime) >= appointmentEndTime)
          .map((slot) => ({
            counsellor,
            slot,
            appointmentStartTime: appointmentStartIso,
            appointmentEndTime: appointmentEndIso,
          }));
      }))).flat().sort((first, second) => first.counsellor.firstName.localeCompare(second.counsellor.firstName));
      setTimeResults(results);
      setHasSearchedTime(true);
      setBookingStep(results.length > 0 ? 2 : 1);
    } catch (searchError) {
      setError(errorMessage(searchError, 'Could not search counsellor availability.'));
      setBookingStep(1);
    } finally {
      setSearchingTime(false);
    }
  };

  const submitRequest = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedSlot) {
      setError('Search for a time and choose an available counsellor before requesting an appointment.');
      return;
    }
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const selectedAppointment = timeResults.find(({ slot }) => String(slot.id) === selectedSlot);
      if (!selectedAppointment) {
        setError('Choose an available counsellor and time before requesting an appointment.');
        return;
      }
      const result = await workspaceService.requestAppointment({
        slotId: Number(selectedSlot),
        startTime: selectedAppointment.appointmentStartTime,
        reasonCategory,
        studentNotes,
      });
      setMessage(appointmentEmailMessage('Request sent. It will appear as pending until your counsellor reviews it.', result.emailNotifications));
      setSelectedSlot('');
      setStudentNotes('');
      setSearchDateTime('');
      setTimeResults([]);
      setHasSearchedTime(false);
      setBookingStep(1);
      setBookingConfirmation(true);
      await load();
    } catch (requestError) {
      setError(errorMessage(requestError, 'Could not send this appointment request.'));
      setBookingConfirmation(false);
      setTimeResults([]);
      setSelectedSlot('');
      setCounsellorSearch('');
      setSelectedSpecialisation('');
      setHasSearchedTime(false);
      setBookingStep(1);
    } finally {
      setSaving(false);
    }
  };

  const updateAppointment = async (id: number, action: 'approve' | 'decline' | 'cancel' | 'complete') => {
    setError('');
    try {
      const result = await workspaceService.updateAppointment(id, action);
      setMessage(appointmentEmailMessage(action === 'cancel' ? 'Appointment cancelled.' : 'Appointment updated.', result.emailNotifications));
      await load();
    } catch (actionError) {
      setError(errorMessage(actionError, 'Could not update appointment.'));
    }
  };

  const submitReschedule = async (event: FormEvent) => {
    event.preventDefault();
    if (!rescheduleAppointmentId || !rescheduleSlotId) return;
    try {
      const result = await workspaceService.requestReschedule(rescheduleAppointmentId, Number(rescheduleSlotId), rescheduleReason);
      setMessage(appointmentEmailMessage('Time-change request sent for counsellor approval. Your original time remains booked.', result.emailNotifications));
      setRescheduleAppointmentId(null);
      setRescheduleReason('');
      await load();
    } catch (requestError) {
      setError(errorMessage(requestError, 'Could not request a new time.'));
    }
  };

  const visibleCounsellors = counsellors.filter((counsellor) => {
    const search = counsellorSearch.trim().toLowerCase();
    const matchesSearch = !search || `${counsellor.firstName} ${counsellor.lastName} ${counsellor.department || ''} ${counsellor.bio || ''}`.toLowerCase().includes(search);
    const matchesSpecialisation = !selectedSpecialisation || counsellor.specialisations.includes(selectedSpecialisation);
    return matchesSearch && matchesSpecialisation;
  });
  const visibleTimeResults = timeResults.filter(({ counsellor }) => visibleCounsellors.some((item) => item.id === counsellor.id));
  const selectedResult = timeResults.find(({ slot }) => String(slot.id) === selectedSlot);
  const selected = selectedResult?.counsellor;
  const isUpcomingAppointment = (appointment: Appointment) =>
    ['pending', 'confirmed', 'rescheduled'].includes(appointment.status)
    && appointment.isUpcoming === 1;
  const upcoming = appointments.filter(isUpcomingAppointment);
  const nextAppointment = upcoming.slice().sort((first, second) => slotTimestamp(first.startTime) - slotTimestamp(second.startTime))[0];
  const appointmentHistory = appointments.filter((appointment) => !isUpcomingAppointment(appointment));

  return (
    <>
      <section className="student-welcome" aria-labelledby="student-welcome-heading">
        <div className="student-welcome-copy">
          <p className="student-welcome-eyebrow">UCU student support · Mukono</p>
          <h1 id="student-welcome-heading">Take a moment for yourself.</h1>
          <p>Connect with a counsellor, find a time that works, and take your next step in a welcoming space.</p>
          <a className="btn btn-gold" href="#booking-request">Find support <span aria-hidden="true">→</span></a>
        </div>
        <div className="next-appointment-card">
          <p className="next-appointment-label">{nextAppointment ? 'Coming up' : 'Your next step'}</p>
          {nextAppointment ? (
            <>
              <strong className="next-appointment-date">{formatDateTime(nextAppointment.startTime)}</strong>
              <span>With {nextAppointment.counsellorFirstName} {nextAppointment.counsellorLastName}</span>
              <StatusLabel status={nextAppointment.status} />
              <a href="#student-appointments">View appointment details <span aria-hidden="true">→</span></a>
            </>
          ) : (
            <>
              <strong>No upcoming appointments</strong>
              <span>Whenever you’re ready, you can start by finding a time that suits you.</span>
              <a href="#booking-request">Explore available times <span aria-hidden="true">→</span></a>
            </>
          )}
        </div>
      </section>
      {error && <p className="workspace-alert error">{error}</p>}
      {message && !bookingConfirmation && <p className="workspace-alert success">{message}</p>}
      <section className="student-support-grid" aria-label="Helpful information">
        <article className="student-support-card">
          <span className="student-support-number">01</span>
          <div><h2>What happens next?</h2><p>Your request appears as pending until your counsellor reviews it. We’ll show updates in your dashboard.</p></div>
        </article>
        <article className="student-support-card">
          <span className="student-support-number student-support-number-pink">02</span>
          <div><h2>Your privacy matters</h2><p>Only share what feels useful. Your optional note is visible to your assigned counsellor, not administrators.</p></div>
        </article>
        <article className="student-support-card">
          <span className="student-support-number student-support-number-green">03</span>
          <div><h2>Need immediate help?</h2><p>For urgent support, contact local emergency services or the UCU Counselling Centre directly.</p></div>
        </article>
      </section>
      <div className="workspace-grid student-grid">
        <section className="workspace-section booking-section" id="booking-request">
          <div className="section-heading"><div><p className="workspace-eyebrow">Appointment request</p><h2>Book a counselling session</h2></div></div>
          {loading ? <p className="empty-state">Loading counsellors…</p> : counsellors.length === 0 ? <p className="empty-state">No counsellors are accepting requests right now.</p> : (
            <form onSubmit={submitRequest} className="workspace-form">
              {bookingConfirmation ? (
                <div className="booking-success" role="status">
                  <span className="booking-success-icon" aria-hidden="true">✓</span>
                  <p className="workspace-eyebrow">Appointment request</p>
                  <h3>Request received</h3>
                  <div className="appointment-titleline">
                    <span>Current status</span>
                    <StatusLabel status="pending" />
                  </div>
                  <p>{message}</p>
                  <p>Your dashboard will update when the counsellor reviews your request.</p>
                  <button className="btn btn-outline" type="button" onClick={() => {
                    setBookingConfirmation(false);
                    setMessage('');
                    setSearchDateTime('');
                    setBookingStep(1);
                  }}>Find another time</button>
                </div>
              ) : <>
              <ol className="booking-progress" aria-label="Booking progress">
                {bookingStages.map((stage) => (
                  <li className={bookingStep === stage.number ? 'is-active' : bookingStep > stage.number ? 'is-complete' : ''} aria-current={bookingStep === stage.number ? 'step' : undefined} key={stage.number}>
                    <span>{bookingStep > stage.number ? '✓' : stage.number}</span>
                    <small>{stage.label}</small>
                  </li>
                ))}
              </ol>
              {bookingStep === 1 && <>
                <div className="booking-step-heading"><p className="workspace-eyebrow">Step 1 of 4</p><h3>When would you like to meet?</h3><p>Choose a time and we’ll find counsellors with an opening then.</p></div>
                <label className="field-label" htmlFor="appointment-search-time">Date and time</label>
                <input
                  id="appointment-search-time"
                  type="datetime-local"
                  min={minimumAppointmentTime}
                  value={searchDateTime}
                  onChange={(event) => {
                    setSearchDateTime(event.target.value);
                    setTimeResults([]);
                    setSelectedSlot('');
                    setCounsellorSearch('');
                    setSelectedSpecialisation('');
                    setHasSearchedTime(false);
                  }}
                  required
                />
                <button className="btn btn-primary" type="button" onClick={() => void searchAvailableTimes()} disabled={searchingTime || !searchDateTime}>
                  {searchingTime ? 'Searching availability…' : 'Find available counsellors'}
                </button>
                {hasSearchedTime && timeResults.length === 0 && <p className="booking-no-results" role="status">No counsellors have an opening at that time. Try a nearby time.</p>}
              </>}
              {bookingStep === 2 && <>
                <div className="booking-step-heading"><p className="workspace-eyebrow">Step 2 of 4</p><h3>Meet your available counsellors</h3><p>Compare their introductions and areas of support, then choose who feels right for you.</p></div>
                <div className="booking-filter-row">
                  <label className="sr-only" htmlFor="counsellor-search">Search counsellors</label>
                  <input id="counsellor-search" value={counsellorSearch} onChange={(event) => setCounsellorSearch(event.target.value)} placeholder="Search by name or department" />
                  <label className="sr-only" htmlFor="counsellor-specialisation">Filter by support area</label>
                  <select id="counsellor-specialisation" value={selectedSpecialisation} onChange={(event) => setSelectedSpecialisation(event.target.value)}>
                    <option value="">All support areas</option>
                    {Array.from(new Set(counsellors.flatMap((counsellor) => counsellor.specialisations))).sort().map((specialisation) => <option key={specialisation}>{specialisation}</option>)}
                  </select>
                </div>
                <div className="counsellor-card-list">
                  {visibleTimeResults.map(({ counsellor, slot, appointmentStartTime, appointmentEndTime }) => (
                    <article className="counsellor-choice-card" key={slot.id}>
                      <div className="counsellor-choice-heading">
                        <div className="counsellor-avatar" aria-hidden="true">{counsellor.firstName.slice(0, 1)}{counsellor.lastName.slice(0, 1)}</div>
                        <div><h4>{counsellor.title ? `${counsellor.title} ` : ''}{counsellor.firstName} {counsellor.lastName}</h4><p>{counsellor.department || 'UCU Counselling Centre'}</p></div>
                      </div>
                      <p className="counsellor-introduction">{counsellor.bio || 'Here to listen and help you explore practical next steps.'}</p>
                      <div className="tag-list">{counsellor.specialisations.map((item) => <span className="specialty-tag" key={item}>{item}</span>)}</div>
                      <div className="counsellor-available-time"><span aria-hidden="true">◷</span><div><small>60-minute appointment at your selected time</small><strong>{formatDateTime(appointmentStartTime)} – {formatDateTime(appointmentEndTime)}</strong></div></div>
                      <button className="btn btn-outline" type="button" onClick={() => {
                        setSelectedSlot(String(slot.id));
                        setBookingStep(3);
                      }}>Choose this counsellor</button>
                    </article>
                  ))}
                  {visibleTimeResults.length === 0 && <p className="empty-state">No available counsellors match those filters.</p>}
                </div>
                <button className="text-button booking-back-button" type="button" onClick={() => {
                  setBookingStep(1);
                  setTimeResults([]);
                  setSelectedSlot('');
                  setHasSearchedTime(false);
                }}>← Change appointment time</button>
              </>}
              {bookingStep === 3 && selected && selectedResult && <>
                <div className="booking-step-heading"><p className="workspace-eyebrow">Step 3 of 4</p><h3>What would you like support with?</h3><p>Select the area that feels closest. You can add a private note or leave it blank.</p></div>
                <div className="selected-counsellor-summary">
                  <span className="counsellor-avatar" aria-hidden="true">{selected.firstName.slice(0, 1)}{selected.lastName.slice(0, 1)}</span>
                  <div><strong>{selected.title ? `${selected.title} ` : ''}{selected.firstName} {selected.lastName}</strong><span>{formatDateTime(selectedResult.appointmentStartTime)} – {formatDateTime(selectedResult.appointmentEndTime)}</span></div>
                  <button type="button" className="text-button" onClick={() => setBookingStep(2)}>Change</button>
                </div>
                <label className="field-label" htmlFor="reason">Support area</label>
                <select id="reason" value={reasonCategory} onChange={(event) => setReasonCategory(event.target.value)}>
                  {['Academic stress', 'Exam anxiety', 'Relationships', 'Personal wellbeing', 'Career guidance', 'Other'].map((reason) => <option key={reason}>{reason}</option>)}
                </select>
                <label className="field-label" htmlFor="student-notes">Optional note for your counsellor</label>
                <textarea id="student-notes" rows={3} maxLength={500} value={studentNotes} onChange={(event) => setStudentNotes(event.target.value)} placeholder="Share only what would help prepare for your appointment." />
                <p className="privacy-note">Your note is shared with your assigned counsellor and is not shown in administrator appointment views.</p>
                <div className="booking-step-actions">
                  <button className="btn btn-outline" type="button" onClick={() => setBookingStep(2)}>Back</button>
                  <button className="btn btn-primary" type="button" onClick={() => setBookingStep(4)}>Review request</button>
                </div>
              </>}
              {bookingStep === 4 && selected && selectedResult && <>
                <div className="booking-step-heading"><p className="workspace-eyebrow">Step 4 of 4</p><h3>Review your request</h3><p>Check these details before sending your appointment request.</p></div>
                <dl className="booking-review">
                  <div><dt>Counsellor</dt><dd>{selected.title ? `${selected.title} ` : ''}{selected.firstName} {selected.lastName}</dd></div>
                  <div><dt>Date and time</dt><dd>{formatDateTime(selectedResult.appointmentStartTime)} – {formatDateTime(selectedResult.appointmentEndTime)}</dd></div>
                  <div><dt>Support area</dt><dd>{reasonCategory}</dd></div>
                  <div><dt>Private note</dt><dd>{studentNotes.trim() || 'No note added.'}</dd></div>
                </dl>
                <p className="booking-confirmation-note">Your request will be pending until your counsellor reviews it. You’ll see updates in your dashboard.</p>
                <div className="booking-step-actions">
                  <button className="btn btn-outline" type="button" onClick={() => setBookingStep(3)}>Edit details</button>
                  <button className="btn btn-gold" type="submit" disabled={saving}>{saving ? 'Sending request…' : 'Request appointment'}</button>
                </div>
              </>}
              </>}
            </form>
          )}
        </section>
        <div className="workspace-stack">
          <section className="workspace-section" id="student-appointments">
            <div className="section-heading"><div><p className="workspace-eyebrow">Your schedule</p><h2>Appointments</h2></div><span className="section-count">{upcoming.length} upcoming</span></div>
            {loading ? <p className="empty-state">Loading your appointments…</p> : upcoming.length === 0 ? <p className="empty-state">Your appointment requests will appear here.</p> : (
              <div className="appointment-list">{upcoming.map((appointment) => <AppointmentCard key={appointment.id} appointment={appointment} role="student" onAction={(id, action) => void updateAppointment(id, action)} onReschedule={setRescheduleAppointmentId} onJoinSession={(appointmentId, callMode) => setActiveSession({ appointmentId, callMode })} />)}</div>
            )}
            {appointmentHistory.length > 0 && <details className="appointment-history">
              <summary>Past and cancelled appointments ({appointmentHistory.length})</summary>
              <div className="appointment-list">{appointmentHistory.map((appointment) => <AppointmentCard key={appointment.id} appointment={appointment} role="student" onAction={(id, action) => void updateAppointment(id, action)} onJoinSession={(appointmentId, callMode) => setActiveSession({ appointmentId, callMode })} />)}</div>
            </details>}
            {rescheduleAppointmentId && <form className="reschedule-form" onSubmit={submitReschedule}>
              <div className="section-heading"><div><p className="workspace-eyebrow">Propose a change</p><h2>Request a new time</h2></div><button type="button" className="text-button" onClick={() => setRescheduleAppointmentId(null)}>Close</button></div>
              <label className="field-label" htmlFor="reschedule-slot">Available time with the same counsellor</label>
              <select id="reschedule-slot" value={rescheduleSlotId} onChange={(event) => setRescheduleSlotId(event.target.value)} required>
                <option value="">Select a new time</option>
                {rescheduleSlots.map((slot) => <option key={slot.id} value={slot.id}>{formatDateTime(slot.startTime)} – {formatDateTime(slot.endTime)}</option>)}
              </select>
              <label className="field-label" htmlFor="reschedule-reason">Note (optional)</label>
              <input id="reschedule-reason" value={rescheduleReason} onChange={(event) => setRescheduleReason(event.target.value)} maxLength={500} />
              <p className="privacy-note">The original appointment stays confirmed unless the counsellor approves this change.</p>
              <button className="btn btn-gold" type="submit" disabled={!rescheduleSlotId}>Send time-change request</button>
            </form>}
          </section>
          <NotificationFeed />
        </div>
      </div>
      {activeSession && <CallSession appointmentId={activeSession.appointmentId} callMode={activeSession.callMode} onClose={() => setActiveSession(null)} />}
    </>
  );
}

export function CounsellorWorkspace() {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [rescheduleAppointmentId, setRescheduleAppointmentId] = useState<number | null>(null);
  const [rescheduleSlots, setRescheduleSlots] = useState<AvailabilitySlot[]>([]);
  const [rescheduleSlotId, setRescheduleSlotId] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [profile, setProfile] = useState<CounsellorProfile>({
    title: '', department: '', officeLocation: '', bio: '', specialisations: [], isAcceptingAppointments: false,
  });
  const [startTime, setStartTime] = useState(localDateTimeInput(1));
  const [endTime, setEndTime] = useState(localDateTimeInput(2));
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [activeSession, setActiveSession] = useState<{ appointmentId: number; callMode: 'audio' | 'video' } | null>(null);

  const load = async () => {
    setError('');
    try {
      const [requests, availability, counsellorProfile] = await Promise.all([
        workspaceService.appointments(), workspaceService.availability(), workspaceService.counsellorProfile(),
      ]);
      setAppointments(requests);
      setSlots(availability);
      setProfile(counsellorProfile);
    } catch (loadError) {
      setError(errorMessage(loadError, 'Could not load your counselling workspace.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);
  useEffect(() => {
    const target = appointments.find((appointment) => appointment.id === rescheduleAppointmentId);
    if (!target) {
      setRescheduleSlots([]);
      return;
    }
    void workspaceService.slots(target.counsellorId)
      .then(setRescheduleSlots)
      .catch(() => setError('Could not load available times.'));
    setRescheduleSlotId('');
  }, [rescheduleAppointmentId, appointments]);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      await workspaceService.updateCounsellorProfile(profile);
      setMessage('Counsellor profile saved.');
      await load();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Could not save your profile.'));
    }
  };

  const publishAvailability = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      await workspaceService.addAvailability({ startTime: new Date(startTime).toISOString(), endTime: new Date(endTime).toISOString(), notes });
      setMessage('Availability published to students.');
      setStartTime(localDateTimeInput(1));
      setEndTime(localDateTimeInput(2));
      setNotes('');
      await load();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Could not publish this time.'));
    }
  };

  const updateAppointment = async (id: number, action: 'approve' | 'decline' | 'cancel' | 'complete') => {
    setError('');
    try {
      const result = await workspaceService.updateAppointment(id, action);
      setMessage(appointmentEmailMessage('Appointment updated and the student has been notified.', result.emailNotifications));
      await load();
    } catch (actionError) {
      setError(errorMessage(actionError, 'Could not update appointment.'));
    }
  };

  const toggleSlot = async (slot: AvailabilitySlot) => {
    setError('');
    try {
      await workspaceService.blockAvailability(slot.id, slot.status !== 'blocked');
      await load();
    } catch (slotError) {
      setError(errorMessage(slotError, 'Could not update availability.'));
    }
  };

  const reviewReschedule = async (appointmentId: number, changeId: number, action: 'approve' | 'decline') => {
    setError('');
    try {
      const result = await workspaceService.reviewReschedule(appointmentId, changeId, action);
      setMessage(appointmentEmailMessage(
        action === 'approve' ? 'New time approved and the student has been notified.' : 'Time change declined; original time remains booked.',
        result.emailNotifications,
      ));
      await load();
    } catch (reviewError) {
      setError(errorMessage(reviewError, 'Could not review the time change.'));
    }
  };

  const submitCounsellorReschedule = async (event: FormEvent) => {
    event.preventDefault();
    if (!rescheduleAppointmentId || !rescheduleSlotId) return;
    setError('');
    setMessage('');
    try {
      const result = await workspaceService.requestReschedule(
        rescheduleAppointmentId,
        Number(rescheduleSlotId),
        rescheduleReason,
      );
      setMessage(appointmentEmailMessage(
        'Appointment rescheduled and both participants have been notified.',
        result.emailNotifications,
      ));
      setRescheduleAppointmentId(null);
      setRescheduleReason('');
      await load();
    } catch (rescheduleError) {
      setError(errorMessage(rescheduleError, 'Could not reschedule appointment.'));
    }
  };

  const pending = appointments.filter((appointment) => appointment.status === 'pending');

  return (
    <>
      <PageHeading eyebrow="Counsellor portal" title="Manage your schedule" description="Publish times, review appointment requests, and keep each student’s information confidential." />
      {error && <p className="workspace-alert error">{error}</p>}
      {message && <p className="workspace-alert success">{message}</p>}
      <div className="metric-strip">
        <div><span>Requests to review</span><strong>{pending.length}</strong></div>
        <div><span>Confirmed appointments</span><strong>{appointments.filter((item) => item.status === 'confirmed').length}</strong></div>
        <div><span>Published times</span><strong>{slots.filter((slot) => slot.status === 'available').length}</strong></div>
      </div>
      <div className="workspace-grid counsellor-grid">
        <div className="workspace-stack">
          <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Counsellor details</p><h2>Profile and visibility</h2></div></div>
            <form className="workspace-form" onSubmit={saveProfile}>
              <label className="field-label" htmlFor="counsellor-title">Professional title</label>
              <input id="counsellor-title" value={profile.title} onChange={(event) => setProfile({ ...profile, title: event.target.value })} maxLength={100} />
              <div className="form-two-column">
                <div><label className="field-label" htmlFor="counsellor-department">Department</label><input id="counsellor-department" value={profile.department} onChange={(event) => setProfile({ ...profile, department: event.target.value })} maxLength={150} /></div>
                <div><label className="field-label" htmlFor="counsellor-office">Office location</label><input id="counsellor-office" value={profile.officeLocation} onChange={(event) => setProfile({ ...profile, officeLocation: event.target.value })} maxLength={180} /></div>
              </div>
              <label className="field-label" htmlFor="counsellor-bio">Profile description</label>
              <textarea id="counsellor-bio" rows={3} value={profile.bio} onChange={(event) => setProfile({ ...profile, bio: event.target.value })} maxLength={2000} />
              <label className="field-label" htmlFor="counsellor-specialisations">Support categories</label>
              <input id="counsellor-specialisations" value={profile.specialisations.join(', ')} onChange={(event) => setProfile({ ...profile, specialisations: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) })} placeholder="Academic stress, Exam anxiety" />
              <label className="toggle-label"><input type="checkbox" checked={profile.isAcceptingAppointments} onChange={(event) => setProfile({ ...profile, isAcceptingAppointments: event.target.checked })} /> Accepting student requests</label>
              <button className="btn btn-gold" type="submit">Save profile</button>
            </form>
          </section>
          <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Schedule publisher</p><h2>Publish an available time</h2></div></div>
            <form className="workspace-form" onSubmit={publishAvailability}>
              <div className="form-two-column">
                <div><label className="field-label" htmlFor="slot-start">Start</label><input id="slot-start" type="datetime-local" min={localDateTimeInput(0)} value={startTime} onChange={(event) => setStartTime(event.target.value)} required /></div>
                <div><label className="field-label" htmlFor="slot-end">End</label><input id="slot-end" type="datetime-local" min={startTime || localDateTimeInput(0)} value={endTime} onChange={(event) => setEndTime(event.target.value)} required /></div>
              </div>
              <label className="field-label" htmlFor="slot-notes">Schedule note (optional)</label>
              <input id="slot-notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={255} placeholder="For your own scheduling reference" />
              <button className="btn btn-gold" type="submit">Publish time</button>
            </form>
          </section>
          <NotificationFeed />
        </div>
        <div className="workspace-stack">
          <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Appointment inbox</p><h2>Requests and sessions</h2></div><span className="section-count">{appointments.length} total</span></div>
            {loading ? <p className="empty-state">Loading your appointments…</p> : appointments.length === 0 ? <p className="empty-state">Student requests will appear here.</p> : (
              <div className="appointment-list">{appointments.map((appointment) => <AppointmentCard key={appointment.id} appointment={appointment} role="counsellor" onAction={(id, action) => void updateAppointment(id, action)} onReschedule={setRescheduleAppointmentId} onChangeRequest={(id, changeId, action) => void reviewReschedule(id, changeId, action)} onJoinSession={(appointmentId, callMode) => setActiveSession({ appointmentId, callMode })} />)}</div>
            )}
            {rescheduleAppointmentId && (
              <form className="reschedule-form" onSubmit={submitCounsellorReschedule}>
                <div className="section-heading">
                  <div><p className="workspace-eyebrow">Reschedule appointment</p><h2>Choose a new time</h2></div>
                  <button type="button" className="text-button" onClick={() => setRescheduleAppointmentId(null)}>Close</button>
                </div>
                <label className="field-label" htmlFor="counsellor-reschedule-slot">Available time</label>
                <select id="counsellor-reschedule-slot" value={rescheduleSlotId} onChange={(event) => setRescheduleSlotId(event.target.value)} required>
                  <option value="">Select a new time</option>
                  {rescheduleSlots.map((slot) => <option key={slot.id} value={slot.id}>{formatDateTime(slot.startTime)} – {formatDateTime(slot.endTime)}</option>)}
                </select>
                <label className="field-label" htmlFor="counsellor-reschedule-reason">Reason (optional)</label>
                <input id="counsellor-reschedule-reason" value={rescheduleReason} onChange={(event) => setRescheduleReason(event.target.value)} maxLength={500} />
                <button className="btn btn-gold" type="submit" disabled={!rescheduleSlotId}>Reschedule appointment</button>
              </form>
            )}
          </section>
          <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Published schedule</p><h2>Upcoming availability</h2></div></div>
            {slots.length === 0 ? <p className="empty-state">No upcoming times published.</p> : <ul className="slot-list">{slots.map((slot) => (
              <li key={slot.id}><div><strong>{formatDateTime(slot.startTime)}</strong><span>to {formatDateTime(slot.endTime)}</span><span className={`status-label status-${slot.status}`}>{slot.status}</span></div>{slot.status !== 'booked' && <button className="text-button" onClick={() => void toggleSlot(slot)}>{slot.status === 'blocked' ? 'Reopen' : 'Block'}</button>}</li>
            ))}</ul>}
          </section>
        </div>
      </div>
      {activeSession && <CallSession appointmentId={activeSession.appointmentId} callMode={activeSession.callMode} onClose={() => setActiveSession(null)} />}
    </>
  );
}

export function AdminWorkspace({ department }: { department: AdminDepartment | null }) {
  const { user: authUser, refreshUser } = useAuth();
  const isCounsellorManager = department === 'counselling';
  const isLegacyAdmin = department === null;
  const [summary, setSummary] = useState({ users: 0, pendingAppointments: 0, appointments: 0, openSlots: 0, auditEvents: 0 });
  const [dateRange, setDateRange] = useState(initialAnalyticsRange);
  const initialDateRange = useRef(dateRange);
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [activeAnalyticsDetail, setActiveAnalyticsDetail] = useState<AnalyticsMetric | null>(null);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [counsellorApplications, setCounsellorApplications] = useState<CounsellorApplication[]>([]);
  const [managedCounsellors, setManagedCounsellors] = useState<ManagedCounsellorProfile[]>([]);
  const [counsellorSchedule, setCounsellorSchedule] = useState<CounsellorScheduleItem[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEvent[]>([]);
  const [edits, setEdits] = useState<Record<number, {
    role: ManagedUser['role'];
    adminDepartment: AdminDepartment | null;
    isActive: boolean;
  }>>({});
  const [error, setError] = useState('');
  const [analyticsError, setAnalyticsError] = useState('');
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [reviewingApplicationId, setReviewingApplicationId] = useState<number | null>(null);
  const [managerCandidateId, setManagerCandidateId] = useState('');
  const [addingManager, setAddingManager] = useState(false);

  const loadAnalytics = useCallback(async (range: { startDate: string; endDate: string }) => {
    setAnalyticsLoading(true);
    setAnalyticsError('');
    try {
      setAnalytics(await workspaceService.adminAnalytics(range.startDate, range.endDate));
    } catch (loadError) {
      setAnalyticsError(errorMessage(loadError, 'Could not load analytics for this date range.'));
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      if (isCounsellorManager) {
        const [nextUsers, nextApplications, nextAppointments, nextCounsellors, nextSchedule] = await Promise.all([
          workspaceService.users(), workspaceService.counsellorApplications(), workspaceService.appointments(),
          workspaceService.managedCounsellors(), workspaceService.counsellorSchedule(),
        ]);
        setUsers(nextUsers);
        setCounsellorApplications(nextApplications);
        setAppointments(nextAppointments);
        setManagedCounsellors(nextCounsellors);
        setCounsellorSchedule(nextSchedule);
        setAuditLogs([]);
      } else if (isLegacyAdmin) {
        const [nextSummary, nextUsers, nextApplications, nextAppointments, nextAuditLogs, nextCounsellors, nextSchedule] = await Promise.all([
          workspaceService.adminSummary(), workspaceService.users(), workspaceService.counsellorApplications(),
          workspaceService.appointments(), workspaceService.auditLogs(),
          workspaceService.managedCounsellors(), workspaceService.counsellorSchedule(),
        ]);
        setSummary(nextSummary);
        setUsers(nextUsers);
        setCounsellorApplications(nextApplications);
        setAppointments(nextAppointments);
        setManagedCounsellors(nextCounsellors);
        setCounsellorSchedule(nextSchedule);
        setAuditLogs(nextAuditLogs);
      } else {
        const [nextSummary, nextUsers, nextAuditLogs] = await Promise.all([
          workspaceService.adminSummary(), workspaceService.users(), workspaceService.auditLogs(),
        ]);
        setSummary(nextSummary);
        setUsers(nextUsers);
        setCounsellorApplications([]);
        setAppointments([]);
        setManagedCounsellors([]);
        setCounsellorSchedule([]);
        setAuditLogs(nextAuditLogs);
      }
    } catch (loadError) {
      setError(errorMessage(loadError, 'Could not load the administration workspace.'));
    } finally {
      setLoading(false);
    }
  }, [isCounsellorManager, isLegacyAdmin]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!isCounsellorManager) void loadAnalytics(initialDateRange.current);
  }, [department, isCounsellorManager, loadAnalytics]);

  const applyAnalyticsDateRange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void loadAnalytics(dateRange);
  };

  const saveUser = async (user: ManagedUser) => {
    const edit = edits[user.id] || {
      role: user.role,
      adminDepartment: user.adminDepartment,
      isActive: Boolean(user.isActive),
    };
    setError('');
    try {
      await workspaceService.updateUser(user.id, edit.role, edit.isActive, edit.adminDepartment);
      if (authUser?.id === user.id) {
        await refreshUser();
        setMessage('Your admin department was updated. The dashboard is refreshing with the new permissions.');
        return;
      }
      setMessage(`Account updated for ${user.email}.`);
      await load();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Could not update this account.'));
    }
  };

  const addCounsellorManager = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const candidate = users.find((user) => String(user.id) === managerCandidateId);
    if (!candidate || !candidate.isActive) {
      setError('Choose an active account to promote.');
      return;
    }

    setError('');
    setMessage('');
    setAddingManager(true);
    try {
      await workspaceService.updateUser(candidate.id, 'admin', true, 'counselling');
      if (authUser?.id === candidate.id) {
        await refreshUser();
        setMessage('Your account is now a Counsellor Manager. The dashboard is refreshing with the new permissions.');
        return;
      }
      setMessage(`${candidate.firstName} ${candidate.lastName} is now a Counsellor Manager.`);
      setManagerCandidateId('');
      await load();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Could not add this Counsellor Manager.'));
    } finally {
      setAddingManager(false);
    }
  };

  const reviewCounsellorApplication = async (application: CounsellorApplication, action: 'approve' | 'reject') => {
    setError('');
    setMessage('');
    setReviewingApplicationId(application.id);
    try {
      await workspaceService.reviewCounsellorApplication(application.id, action);
      setMessage(action === 'approve'
        ? `Counsellor account approved for ${application.email}. They can now sign in.`
        : `Counsellor request from ${application.email} was rejected.`);
      await load();
    } catch (reviewError) {
      setError(errorMessage(reviewError, 'Could not review this counsellor request.'));
    } finally {
      setReviewingApplicationId(null);
    }
  };

  const setEdit = (user: ManagedUser, update: Partial<{
    role: ManagedUser['role'];
    adminDepartment: AdminDepartment | null;
    isActive: boolean;
  }>) => {
    setEdits((current) => ({
      ...current,
      [user.id]: {
        role: current[user.id]?.role || user.role,
        adminDepartment: current[user.id]?.adminDepartment ?? user.adminDepartment,
        isActive: current[user.id]?.isActive ?? Boolean(user.isActive),
        ...update,
      },
    }));
  };

  const appointmentTotal = analytics?.appointmentCountsByStatus.reduce((total, item) => total + item.count, 0) ?? 0;
  const managerCandidates = users.filter((user) => Boolean(user.isActive)
    && !(user.role === 'admin' && user.adminDepartment === 'counselling'));
  const analyticsMetrics: { id: AnalyticsMetric; label: string; value: string | number }[] = [
    { id: 'sessions', label: 'Sessions started', value: analytics?.totalSessions ?? 0 },
    { id: 'finished', label: 'Finished sessions', value: analytics?.finishedSessions ?? 0 },
    { id: 'duration', label: 'Average finished-session duration', value: formatDuration(analytics?.averageDurationSeconds ?? 0) },
    { id: 'appointments', label: 'Appointments in range', value: appointmentTotal },
  ];

  return (
    <>
      <PageHeading
        eyebrow={isCounsellorManager ? 'Counsellor Manager portal' : 'System Admin portal'}
        title={isCounsellorManager ? 'Counsellor operations' : 'System overview'}
        description={isCounsellorManager
          ? 'Review counsellor accounts, schedules, activity, and the student contact details needed for operations. Appointment reasons, notes, and counselling content remain private.'
          : 'Manage system accounts, monitor health and sign-in security, and review aggregate activity. Counselling notes and content are not included.'}
      />
      {!isCounsellorManager && (
        <div className="admin-signup-link">
          <Link className="btn btn-primary" to="/admin-signup">Open Admin Account Signup</Link>
        </div>
      )}
      {error && <p className="workspace-alert error">{error}</p>}
      {message && <p className="workspace-alert success">{message}</p>}
      {!isCounsellorManager && <SystemAdminOperationsDashboard users={users} />}
      {isCounsellorManager && <CounsellorManagerAnalyticsDashboard />}
      {!isCounsellorManager && <details className="workspace-section analytics-legacy-details">
        <summary>Existing aggregate analytics and system totals</summary>
        <section className="analytics-section" aria-labelledby="analytics-heading">
        <div className="workspace-section analytics-filters">
          <div className="section-heading"><div><p className="workspace-eyebrow">Privacy-protected reporting</p><h2 id="analytics-heading">Session and appointment analytics</h2></div></div>
          <form className="analytics-filter-form" onSubmit={applyAnalyticsDateRange}>
            <label>From <input type="date" required value={dateRange.startDate} max={dateRange.endDate} onChange={(event) => setDateRange((range) => ({ ...range, startDate: event.target.value }))} /></label>
            <label>To <input type="date" required value={dateRange.endDate} min={dateRange.startDate} onChange={(event) => setDateRange((range) => ({ ...range, endDate: event.target.value }))} /></label>
            <button className="btn btn-primary" type="submit" disabled={analyticsLoading}>{analyticsLoading ? 'Updating…' : 'Apply dates'}</button>
          </form>
          <p className="field-hint">Sessions are grouped by start date; appointments are grouped by scheduled date. Date ranges are limited to 366 days.</p>
        </div>
        {analyticsError && <p className="workspace-alert error">{analyticsError}</p>}
        <div className="metric-strip analytics-metrics">
          {analyticsMetrics.map((metric) => (
            <button
              type="button"
              key={metric.id}
              className="analytics-metric-card"
              aria-expanded={activeAnalyticsDetail === metric.id}
              aria-controls="analytics-breakdown"
              disabled={!analytics || analyticsLoading}
              onClick={() => setActiveAnalyticsDetail((current) => current === metric.id ? null : metric.id)}
            >
              <span>{metric.label}</span>
              <strong>{metric.value}</strong>
              <small>Click for monthly breakdown</small>
            </button>
          ))}
        </div>
        {activeAnalyticsDetail && analytics && <AnalyticsMonthlyBreakdown analytics={analytics} />}
        <div className="analytics-charts">
          <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Daily activity</p><h3>Sessions over time</h3></div></div>
            {analyticsLoading ? <p className="empty-state">Loading session activity…</p> : analytics?.totalSessions ? <SessionsOverTimeChart sessions={analytics.sessionsByDate} /> : <p className="empty-state">No session activity in this date range.</p>}
          </section>
          <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Appointment outcomes</p><h3>Appointments by status</h3></div></div>
            {analyticsLoading ? <p className="empty-state">Loading appointment outcomes…</p> : analytics && analytics.appointmentCountsByStatus.some((item) => item.count > 0) ? <AppointmentOutcomesChart counts={analytics.appointmentCountsByStatus} /> : <p className="empty-state">No appointments in this date range.</p>}
          </section>
        </div>
        </section>
      <div className="metric-strip admin-metrics">
        <div><span>Accounts</span><strong>{summary.users}</strong></div>
        <div><span>Appointment requests</span><strong>{summary.pendingAppointments}</strong></div>
        <div><span>Appointments overall</span><strong>{summary.appointments}</strong></div>
        <div><span>Open times</span><strong>{summary.openSlots}</strong></div>
        <div><span>Audit events</span><strong>{summary.auditEvents}</strong></div>
      </div>
      </details>}
      {(isCounsellorManager || isLegacyAdmin) && <div className="workspace-grid admin-grid" style={{ marginBottom: '1.25rem' }}>
        <section className="workspace-section">
          <div className="section-heading">
            <div><p className="workspace-eyebrow">Professional directory</p><h2>Counsellor profiles</h2></div>
            <span className="section-count">{managedCounsellors.length} counsellors</span>
          </div>
          {managedCounsellors.length === 0 ? <p className="empty-state">Counsellor profiles will appear here.</p> : (
            <div className="user-list">{managedCounsellors.map((counsellor) => (
              <article className="user-row" key={counsellor.id}>
                <div className="user-identity">
                  <strong>{counsellor.firstName} {counsellor.lastName}</strong>
                  <span>{counsellor.email}</span>
                  <small>{counsellor.title || 'Counsellor'} · {counsellor.department || 'Department not set'}</small>
                  <small>{counsellor.specialisations.join(', ') || 'Specialisations not set'}</small>
                  <small>Account {counsellor.accountActive ? 'active' : 'inactive'} · {counsellor.isAcceptingAppointments ? 'accepting requests' : 'not accepting requests'}</small>
                </div>
              </article>
            ))}</div>
          )}
        </section>
        <section className="workspace-section">
          <div className="section-heading">
            <div><p className="workspace-eyebrow">Schedule overview</p><h2>Upcoming counsellor availability</h2></div>
            <span className="section-count">{counsellorSchedule.length} times</span>
          </div>
          {counsellorSchedule.length === 0 ? <p className="empty-state">Upcoming availability will appear here.</p> : (
            <ul className="slot-list">{counsellorSchedule.map((slot) => (
              <li key={slot.id}>
                <div>
                  <strong>{slot.counsellorFirstName} {slot.counsellorLastName}</strong>
                  <span>{formatDateTime(slot.startTime)} to {formatDateTime(slot.endTime)}</span>
                  <span className={`status-label status-${slot.status}`}>{slot.status}</span>
                </div>
              </li>
            ))}</ul>
          )}
          <p className="privacy-note">This view contains staff profile and scheduling information only; student notes and counselling content are excluded.</p>
        </section>
      </div>}
      {(isCounsellorManager || isLegacyAdmin) && <section className="workspace-section" style={{ marginBottom: '1.25rem' }}>
        <div className="section-heading">
          <div><p className="workspace-eyebrow">Access review</p><h2>Counsellor account requests</h2></div>
          <span className="section-count">{counsellorApplications.length} pending</span>
        </div>
        {loading ? <p className="empty-state">Loading counsellor requests…</p> : counsellorApplications.length === 0 ? (
          <p className="empty-state">No counsellor account requests are waiting for review.</p>
        ) : (
          <div className="user-list">{counsellorApplications.map((application) => (
            <article className="user-row" key={application.id}>
              <div className="user-identity">
                <strong>{application.firstName} {application.lastName}</strong>
                <span>{application.email}</span>
                <small>{application.department} · {application.specialisations.join(', ')}</small>
              </div>
              <div className="user-controls">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={reviewingApplicationId === application.id}
                  onClick={() => void reviewCounsellorApplication(application, 'approve')}
                >
                  {reviewingApplicationId === application.id ? 'Reviewing…' : 'Approve'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={reviewingApplicationId === application.id}
                  onClick={() => void reviewCounsellorApplication(application, 'reject')}
                >
                  Reject
                </button>
              </div>
            </article>
          ))}</div>
        )}
      </section>}
      {!isCounsellorManager && <section className="workspace-section admin-manager-setup">
        <div className="section-heading">
          <div><p className="workspace-eyebrow">Existing account access</p><h2>Promote an account to Counsellor Manager</h2></div>
        </div>
        <p className="field-hint">This promotes an existing active, verified account; it does not create a new account. To create a separate admin account, use <Link to="/admin-signup">Admin Account Signup</Link>. Only an IT administrator can grant this access.</p>
        {managerCandidates.length === 0 ? <p className="empty-state">No active account is available to promote. Register a regular account, verify its email, then return here.</p> : (
          <form className="admin-manager-form" onSubmit={(event) => void addCounsellorManager(event)}>
            <label>
              Active account
              <select required value={managerCandidateId} onChange={(event) => setManagerCandidateId(event.target.value)}>
                <option value="">Select an account…</option>
                {managerCandidates.map((candidate) => (
                  <option value={candidate.id} key={candidate.id}>
                    {candidate.firstName} {candidate.lastName} — {candidate.email} ({candidate.role})
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn btn-primary" disabled={addingManager || !managerCandidateId}>
              {addingManager ? 'Adding…' : 'Add Counsellor Manager'}
            </button>
          </form>
        )}
      </section>}
      <div className="workspace-grid admin-grid">
        <section className="workspace-section">
          <div className="section-heading">
            <div><p className="workspace-eyebrow">{isCounsellorManager ? 'Counsellor access' : 'Account access'}</p><h2>{isCounsellorManager ? 'Counsellor accounts' : 'Users'}</h2></div>
            <span className="section-count">{users.length} accounts</span>
          </div>
          {isLegacyAdmin && <p className="field-hint">Unassigned admins temporarily retain full access. Assign at least one active admin to IT before assigning others to Counselling.</p>}
          {loading ? <p className="empty-state">Loading accounts…</p> : <div className="user-list">{users.map((user) => {
            const edit = edits[user.id] || {
              role: user.role,
              adminDepartment: user.adminDepartment,
              isActive: Boolean(user.isActive),
            };
            return <article className="user-row admin-user-row" id={`admin-user-${user.id}`} key={user.id}>
              <div className="user-identity"><strong>{user.firstName} {user.lastName}</strong><span>{user.email}</span><small>{edit.isActive ? 'Active' : 'Inactive'} · Last sign-in: {user.lastLogin ? formatDateTime(user.lastLogin) : 'Never'}</small></div>
              <div className="user-controls">
                {!isCounsellorManager && <>
                  <select aria-label={`Role for ${user.email}`} value={edit.role} onChange={(event) => setEdit(user, { role: event.target.value as ManagedUser['role'] })}>
                    <option value="student">Student</option><option value="counsellor">Counsellor</option><option value="admin">Admin</option>
                  </select>
                  {edit.role === 'admin' && (
                    <label className="field-label">
                      Admin Department
                      <select
                        aria-label={`Admin department for ${user.email}`}
                        value={edit.adminDepartment || ''}
                        onChange={(event) => setEdit(user, { adminDepartment: (event.target.value || null) as AdminDepartment | null })}
                      >
                        <option value="">Unassigned — temporary full access</option>
                        <option value="it">IT — System Admin</option>
                        <option value="counselling">Counselling — Counsellor Manager</option>
                      </select>
                    </label>
                  )}
                </>}
                <label className="toggle-label"><input type="checkbox" checked={edit.isActive} onChange={(event) => setEdit(user, { isActive: event.target.checked })} /> Active</label>
                <button className="btn btn-outline" onClick={() => void saveUser(user)}>Save</button>
              </div>
            </article>;
          })}</div>}
        </section>
        <div className="workspace-stack">
          <NotificationFeed />
          {!isCounsellorManager && <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Security and operations</p><h2>Recent audit activity</h2></div></div>
            {auditLogs.length === 0 ? <p className="empty-state">Administrative actions will be recorded here.</p> : <ul className="audit-list">{auditLogs.slice(0, 50).map((entry) => (
              <li key={entry.id}>
                <div>
                  <strong>{entry.action.replaceAll('.', ' ')}</strong>
                  <span>{entry.actorEmail || 'System'} · {entry.entityType || 'record'} #{entry.entityId ?? '—'}{entry.sourceIp ? ` · IP ${entry.sourceIp}` : ''}</span>
                  {auditDetailText(entry.details) && <small>{auditDetailText(entry.details)}</small>}
                  {entry.entityType === 'user' && entry.entityId && <button type="button" className="text-button" onClick={() => document.getElementById(`admin-user-${entry.entityId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>Open account record</button>}
                </div>
                <time>{formatDateTime(entry.createdAt)}</time>
              </li>
            ))}</ul>}
          </section>}
          {(isCounsellorManager || isLegacyAdmin) && <section className="workspace-section">
            <div className="section-heading"><div><p className="workspace-eyebrow">Operational records</p><h2>Recent appointments</h2></div></div>
            {appointments.length === 0 ? <p className="empty-state">Appointment activity will appear here.</p> : <div className="appointment-list">{appointments.slice(0, 12).map((appointment) => <AppointmentCard key={appointment.id} appointment={appointment} role="admin" onAction={() => undefined} />)}</div>}
            <p className="privacy-note">Administrator appointment views exclude student notes and counselling content.</p>
          </section>}
        </div>
      </div>
    </>
  );
}