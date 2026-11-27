import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  formatDateTime,
  workspaceService,
} from '../services/workspaceService';
import type {
  AdminAnalytics,
  AdminAppointmentDetail,
  AdminSecurityAnalytics,
  AdminSystemHealth,
  Appointment,
  CounsellorActivityDetail,
  CounsellorAnalytics,
  LoginAttempt,
  ManagedUser,
} from '../services/workspaceService';

function errorMessage(error: unknown, fallback: string) {
  const response = (error as { response?: { data?: { message?: string } } })?.response;
  return response?.data?.message || fallback;
}

function healthFromError(error: unknown) {
  const response = (error as { response?: { data?: { health?: AdminSystemHealth } } })?.response;
  return response?.data?.health || null;
}

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function initialRange() {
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

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function LoginTrendChart({
  days,
  selectedDate,
  onSelectDate,
}: {
  days: AdminSecurityAnalytics['loginAttemptsByDate'];
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
}) {
  const width = 760;
  const height = 250;
  const left = 44;
  const right = 18;
  const top = 18;
  const bottom = 202;
  const maximum = Math.max(1, ...days.map((day) => Math.max(day.successes, day.failures)));
  const dateStep = Math.max(1, Math.ceil(days.length / 6));
  const pointFor = (value: number, index: number) => ({
    x: days.length < 2
      ? (left + width - right) / 2
      : left + (index * (width - left - right)) / (days.length - 1),
    y: bottom - (value / maximum) * (bottom - top),
  });
  const successPoints = days.map((day, index) => ({ ...day, ...pointFor(day.successes, index) }));
  const failurePoints = days.map((day, index) => ({ ...day, ...pointFor(day.failures, index) }));

  return (
    <svg className="analytics-chart" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Daily successful and failed login attempts">
      <title>Successful and failed login attempts per day. Select a point to inspect attempts.</title>
      {[0, 0.5, 1].map((fraction) => {
        const y = bottom - fraction * (bottom - top);
        return <g key={fraction}><line className="chart-gridline" x1={left} x2={width - right} y1={y} y2={y} /><text className="chart-axis-label" x={left - 8} y={y + 4} textAnchor="end">{Math.round(maximum * fraction)}</text></g>;
      })}
      {successPoints.length > 1 && <polyline className="login-success-line" points={successPoints.map((point) => `${point.x},${point.y}`).join(' ')} />}
      {failurePoints.length > 1 && <polyline className="login-failure-line" points={failurePoints.map((point) => `${point.x},${point.y}`).join(' ')} />}
      {days.map((day, index) => {
        const successPoint = successPoints[index];
        const failurePoint = failurePoints[index];
        return (
          <g
            key={day.date}
            className={selectedDate === day.date ? 'login-trend-day selected' : 'login-trend-day'}
            role="button"
            tabIndex={0}
            aria-pressed={selectedDate === day.date}
            aria-label={`${day.date}: ${day.successes} successful and ${day.failures} failed login attempts across all account types. View records.`}
            onClick={() => onSelectDate(day.date)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelectDate(day.date);
              }
            }}
          >
            <circle className="login-success-point" cx={successPoint.x} cy={successPoint.y} r="4"><title>{day.date}: {day.successes} successful logins across students, counsellors, and admins</title></circle>
            <circle className="login-failure-point" cx={failurePoint.x} cy={failurePoint.y} r="4"><title>{day.date}: {day.failures} failed logins across all account types</title></circle>
            <title>{day.date}: {day.successes} successful, {day.failures} failed, {day.successes + day.failures} total across all account types</title>
            {(index % dateStep === 0 || index === days.length - 1) && <text className="chart-axis-label" x={successPoint.x} y={bottom + 24} textAnchor="middle">{day.date.slice(5)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function AdminAppointmentRecords({
  appointments,
  loading,
  error,
  status,
  limit,
  onClear,
}: {
  appointments: AdminAppointmentDetail[];
  loading: boolean;
  error: string;
  status: Appointment['status'] | null;
  limit: number;
  onClear: () => void;
}) {
  return (
    <section className="workspace-section" id="admin-appointment-records">
      <div className="section-heading">
        <div><p className="workspace-eyebrow">Appointment source records</p><h3>{status ? `${status} appointments` : 'Appointments across all statuses'}</h3></div>
        <div><span className="section-count">{loading ? 'Loading…' : `${appointments.length} records`}</span><button type="button" className="text-button" onClick={onClear}>Clear list</button></div>
      </div>
      <p className="privacy-note">These records are selected from appointments scheduled in the applied date range. IT view includes appointment and counsellor operations only; student identity, reasons, notes, and counselling content are excluded.</p>
      {error && <p className="workspace-alert error" role="alert">{error}</p>}
      {loading ? <p className="empty-state">Loading appointment records…</p> : appointments.length === 0 ? <p className="empty-state">No appointments match this date range and status.</p> : (
        <>
          <div className="analytics-table-scroll">
            <table className="analytics-table">
              <caption className="sr-only">IT appointment source records without student-identifying information</caption>
              <thead><tr><th scope="col">Appointment</th><th scope="col">Counsellor account</th><th scope="col">Scheduled time</th><th scope="col">Appointment timestamps</th><th scope="col">Session timestamps</th></tr></thead>
              <tbody>{appointments.map((appointment) => (
                <tr key={appointment.appointmentId}>
                  <td><strong>#{appointment.appointmentId}</strong><small className="table-subtext"><span className={`status-label status-${appointment.status}`}>{appointment.status}</span></small></td>
                  <td>{appointment.counsellorFirstName} {appointment.counsellorLastName}<small className="table-subtext">{appointment.counsellorEmail}</small><small className="table-subtext">Counsellor #{appointment.counsellorId} · account #{appointment.counsellorUserId} · {appointment.counsellorActive ? 'active' : 'inactive'}</small></td>
                  <td>{formatDateTime(appointment.scheduledStartTime)}<small className="table-subtext">Ends {formatDateTime(appointment.scheduledEndTime)}</small></td>
                  <td>Created {formatDateTime(appointment.appointmentCreatedAt)}<small className="table-subtext">Last updated {formatDateTime(appointment.appointmentUpdatedAt)}</small></td>
                  <td>{appointment.sessionId ? <><strong>Session #{appointment.sessionId}</strong><small className="table-subtext">{appointment.sessionStartedAt ? `Started ${formatDateTime(appointment.sessionStartedAt)}` : 'Not started'}</small><small className="table-subtext">{appointment.sessionEndedAt ? `Ended ${formatDateTime(appointment.sessionEndedAt)}` : appointment.sessionStartedAt ? 'Not ended' : 'No session recorded'}</small>{appointment.sessionUpdatedAt && <small className="table-subtext">Last updated {formatDateTime(appointment.sessionUpdatedAt)}</small>}<small className="table-subtext">{appointment.durationSeconds == null ? 'Duration unavailable' : formatDuration(appointment.durationSeconds)}</small></> : 'No session recorded'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {appointments.length >= limit && <p className="field-hint">Showing up to {limit} records. Narrow the date range or select a status to inspect more precisely.</p>}
        </>
      )}
    </section>
  );
}

export function SystemAdminOperationsDashboard({ users }: { users: ManagedUser[] }) {
  const [dateRange, setDateRange] = useState(initialRange);
  const initialDateRange = useRef(dateRange);
  const [security, setSecurity] = useState<AdminSecurityAnalytics | null>(null);
  const [health, setHealth] = useState<AdminSystemHealth | null>(null);
  const [appointmentAnalytics, setAppointmentAnalytics] = useState<AdminAnalytics | null>(null);
  const [appointmentRecords, setAppointmentRecords] = useState<AdminAppointmentDetail[]>([]);
  const [attemptRecords, setAttemptRecords] = useState<LoginAttempt[]>([]);
  const [selectedOutcome, setSelectedOutcome] = useState<'success' | 'failure' | null>(null);
  const [selectedRole, setSelectedRole] = useState<ManagedUser['role'] | 'unknown' | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const [selectedIp, setSelectedIp] = useState<string | null>(null);
  const [accountFilter, setAccountFilter] = useState<{ role?: ManagedUser['role']; isActive: boolean } | null>(null);
  const [selectedAppointmentStatus, setSelectedAppointmentStatus] = useState<Appointment['status'] | null>(null);
  const [showAppointmentRecords, setShowAppointmentRecords] = useState(false);
  const [appointmentRequestVersion, setAppointmentRequestVersion] = useState(0);
  const [error, setError] = useState('');
  const [healthError, setHealthError] = useState('');
  const [appointmentError, setAppointmentError] = useState('');
  const [appointmentRecordsError, setAppointmentRecordsError] = useState('');
  const [loading, setLoading] = useState(false);
  const [attemptLoading, setAttemptLoading] = useState(false);
  const [appointmentRecordsLoading, setAppointmentRecordsLoading] = useState(false);
  const [appointmentRecordLimit, setAppointmentRecordLimit] = useState(500);
  const appointmentDetailsRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async (range: { startDate: string; endDate: string }) => {
    setLoading(true);
    setAttemptLoading(false);
    setError('');
    setHealthError('');
    setAppointmentError('');
    setAppointmentRecordsError('');
    setSecurity(null);
    setAttemptRecords([]);
    setHealth(null);
    setAppointmentAnalytics(null);
    setAppointmentRecords([]);
    setSelectedOutcome(null);
    setSelectedRole(null);
    setSelectedDate(null);
    setSelectedEmail(null);
    setSelectedIp(null);
    setAccountFilter(null);
    setSelectedAppointmentStatus(null);
    setShowAppointmentRecords(false);
    const requests = [
      workspaceService.adminSecurityAnalytics(range.startDate, range.endDate)
        .then((analytics) => {
          setAttemptLoading(true);
          setSecurity(analytics);
        })
        .catch((loadError: unknown) => setError(errorMessage(loadError, 'Could not load login security analytics.'))),
      workspaceService.adminSystemHealth()
        .then(setHealth)
        .catch((loadError: unknown) => {
          setHealth(healthFromError(loadError));
          setHealthError(errorMessage(loadError, 'Could not load system health.'));
        }),
      workspaceService.adminAnalytics(range.startDate, range.endDate)
        .then(setAppointmentAnalytics)
        .catch((loadError: unknown) => setAppointmentError(errorMessage(loadError, 'Could not load appointment analytics.'))),
    ];
    await Promise.all(requests);
    setLoading(false);
  }, []);

  useEffect(() => { void load(initialDateRange.current); }, [load]);

  useEffect(() => {
    if (!security) return undefined;
    if (accountFilter) return undefined;

    let active = true;
    workspaceService.adminLoginAttempts({
      startDate: security.startDate,
      endDate: security.endDate,
      ...(selectedOutcome ? { outcome: selectedOutcome } : {}),
      ...(selectedRole ? { role: selectedRole } : {}),
      ...(selectedDate ? { date: selectedDate } : {}),
      ...(selectedEmail ? { email: selectedEmail } : {}),
      ...(selectedIp ? { sourceIp: selectedIp } : {}),
    }).then(({ attempts: rows }) => {
      if (active) setAttemptRecords(rows);
    }).catch((loadError: unknown) => {
      if (active) setError(errorMessage(loadError, 'Could not load matching login attempt records.'));
    }).finally(() => {
      if (active) setAttemptLoading(false);
    });
    return () => { active = false; };
  }, [security, selectedOutcome, selectedRole, selectedDate, selectedEmail, selectedIp, accountFilter]);

  useEffect(() => {
    if (!showAppointmentRecords || !appointmentAnalytics) return undefined;
    let active = true;
    workspaceService.adminAppointmentDetails({
      startDate: appointmentAnalytics.startDate,
      endDate: appointmentAnalytics.endDate,
      ...(selectedAppointmentStatus ? { status: selectedAppointmentStatus } : {}),
    }).then(({ appointments: rows, limit }) => {
      if (active) {
        setAppointmentRecords(rows);
        setAppointmentRecordLimit(limit);
      }
    }).catch((loadError: unknown) => {
      if (active) setAppointmentRecordsError(errorMessage(loadError, 'Could not load appointment source records.'));
    }).finally(() => {
      if (active) setAppointmentRecordsLoading(false);
    });
    return () => { active = false; };
  }, [showAppointmentRecords, appointmentAnalytics, selectedAppointmentStatus, appointmentRequestVersion]);

  const applyDateRange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void load(dateRange);
  };
  const activeAccounts = security?.accountsByRoleAndStatus
    .filter((account) => account.isActive)
    .reduce((total, account) => total + account.count, 0) || 0;
  const inactiveAccounts = security?.accountsByRoleAndStatus
    .filter((account) => !account.isActive)
    .reduce((total, account) => total + account.count, 0) || 0;
  const attempts = attemptRecords;
  const accounts = accountFilter
    ? users.filter((user) => Boolean(user.isActive) === accountFilter.isActive
      && (!accountFilter.role || user.role === accountFilter.role))
    : [];
  const memory = health?.memoryBytes;

  const selectOutcome = (outcome: 'success' | 'failure' | null) => {
    setAttemptLoading(true);
    setError('');
    setSelectedOutcome(outcome);
    setSelectedRole(null);
    setSelectedDate(null);
    setSelectedEmail(null);
    setSelectedIp(null);
    setAccountFilter(null);
  };
  const selectAccountFilter = (filter: { role?: ManagedUser['role']; isActive: boolean }) => {
    setAttemptLoading(false);
    setAccountFilter(filter);
    setSelectedOutcome(null);
    setSelectedRole(null);
    setSelectedDate(null);
    setSelectedEmail(null);
    setSelectedIp(null);
  };
  const selectPattern = (email: string | null, ip: string | null) => {
    setAttemptLoading(true);
    setError('');
    setSelectedOutcome('failure');
    setSelectedRole(null);
    setSelectedDate(null);
    setSelectedEmail(email);
    setSelectedIp(ip);
    setAccountFilter(null);
  };
  const selectRole = (role: ManagedUser['role'] | 'unknown') => {
    setAttemptLoading(true);
    setError('');
    setSelectedRole(role);
    setSelectedOutcome(null);
    setSelectedDate(null);
    setSelectedEmail(null);
    setSelectedIp(null);
    setAccountFilter(null);
  };
  const selectAppointmentStatus = (status: Appointment['status'] | null) => {
    setAppointmentRecords([]);
    setAppointmentRecordsError('');
    setAppointmentRecordsLoading(true);
    setSelectedAppointmentStatus(status);
    setShowAppointmentRecords(true);
    setAppointmentRequestVersion((version) => version + 1);
  };
  const clearAppointmentRecords = () => {
    setAppointmentRecords([]);
    setAppointmentRecordsError('');
    setAppointmentRecordsLoading(false);
    setShowAppointmentRecords(false);
  };
  useEffect(() => {
    if (showAppointmentRecords) {
      appointmentDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [showAppointmentRecords, selectedAppointmentStatus]);

  return (
    <section className="analytics-section admin-operations" aria-labelledby="system-operations-heading">
      <div className="workspace-section">
        <div className="section-heading">
          <div><p className="workspace-eyebrow">IT operations</p><h2 id="system-operations-heading">System health and sign-in security</h2></div>
          <span className="section-count">{health?.database === 'healthy' ? 'Services healthy' : health ? 'Service degraded' : 'Health check'}</span>
        </div>
        <div className="system-health-grid">
          <article><span>API</span><strong>{health?.api || 'Unknown'}</strong></article>
          <article><span>Database</span><strong>{health?.database || (healthError ? 'Unavailable' : 'Checking…')}</strong></article>
          <article><span>Database response</span><strong>{health ? `${health.databaseResponseMs} ms` : '—'}</strong></article>
          <article><span>Process uptime</span><strong>{health ? `${Math.floor(health.uptimeSeconds / 3600)} hr ${Math.floor((health.uptimeSeconds % 3600) / 60)} min` : '—'}</strong></article>
          <article><span>Memory</span><strong>{memory ? `${formatBytes(memory.heapUsed)} / ${formatBytes(memory.heapTotal)}` : '—'}</strong></article>
          <article><span>Last checked</span><strong>{health ? new Date(health.checkedAt).toLocaleString() : '—'}</strong></article>
        </div>
        {healthError && <p className="workspace-alert error">{healthError}</p>}
        <p className="field-hint">Runtime and database indicators are visible only to IT administrators. Memory figures are process diagnostics, not a capacity guarantee.</p>
      </div>

      <div className="workspace-section analytics-filters">
        <div className="section-heading"><div><p className="workspace-eyebrow">Authentication audit</p><h3>Login outcomes and suspicious patterns</h3></div></div>
        <form className="analytics-filter-form" onSubmit={applyDateRange}>
          <label>From <input type="date" required value={dateRange.startDate} max={dateRange.endDate} onChange={(event) => setDateRange((range) => ({ ...range, startDate: event.target.value }))} /></label>
          <label>To <input type="date" required value={dateRange.endDate} min={dateRange.startDate} onChange={(event) => setDateRange((range) => ({ ...range, endDate: event.target.value }))} /></label>
          <button className="btn btn-primary" type="submit" disabled={loading}>{loading ? 'Updating…' : 'Apply dates'}</button>
        </form>
        <p className="field-hint">Date ranges are limited to 366 days. Login records are retained for 180 days. Suspicious patterns are review flags only: 5 failures for one account/IP pair or 10 failures across at least 3 accounts from one IP within 15 minutes.</p>
        {error && <p className="workspace-alert error">{error}</p>}
        <div className="metric-strip analytics-metrics">
          <button type="button" className="analytics-metric-card" onClick={() => selectOutcome('success')} aria-pressed={selectedOutcome === 'success'}>
            <span>Successful logins</span><strong>{security?.totals.successes ?? 0}</strong><small>Across all account types · click for records</small>
          </button>
          <button type="button" className="analytics-metric-card" onClick={() => selectOutcome('failure')} aria-pressed={selectedOutcome === 'failure'}>
            <span>Failed logins</span><strong>{security?.totals.failures ?? 0}</strong><small>Across all account types · click for records</small>
          </button>
          <button type="button" className="analytics-metric-card" onClick={() => { selectOutcome('failure'); document.getElementById('suspicious-patterns')?.scrollIntoView({ behavior: 'smooth' }); }}>
            <span>Flagged patterns</span><strong>{security?.totals.suspiciousPatterns ?? 0}</strong><small>Click for review flags</small>
          </button>
          <button type="button" className="analytics-metric-card" onClick={() => selectAccountFilter({ isActive: true })}>
            <span>Active accounts</span><strong>{activeAccounts}</strong><small>Click to inspect accounts</small>
          </button>
          <button type="button" className="analytics-metric-card" onClick={() => selectAccountFilter({ isActive: false })}>
            <span>Inactive accounts</span><strong>{inactiveAccounts}</strong><small>Click to inspect accounts</small>
          </button>
        </div>
      </div>

      <section className="workspace-section">
        <div className="section-heading">
          <div><p className="workspace-eyebrow">Login classification</p><h3>Outcomes by account type</h3></div>
          <span className="section-count">Students · counsellors · admins</span>
        </div>
        <p className="field-hint">Successful and failed attempts are grouped by the account’s current role. Unknown includes emails not linked to an account. Select a role to filter the attempt records below.</p>
        {!security ? <p className="empty-state">Loading login outcomes by account type…</p> : (
          <div className="analytics-table-scroll">
            <table className="analytics-table">
              <caption className="sr-only">Login outcomes across all account types</caption>
              <thead><tr><th scope="col">Account type</th><th scope="col">Successful</th><th scope="col">Failed</th><th scope="col">Total</th></tr></thead>
              <tbody>{security.loginAttemptsByRole.map((entry) => (
                <tr key={entry.role}>
                  <td><button type="button" className="text-button" aria-pressed={selectedRole === entry.role} onClick={() => selectRole(entry.role)}>{entry.role === 'unknown' ? 'Unknown / unlinked' : entry.role}</button></td>
                  <td>{entry.successes}</td>
                  <td>{entry.failures}</td>
                  <td>{entry.successes + entry.failures}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="workspace-section admin-appointment-analytics">
        <div className="section-heading">
          <div><p className="workspace-eyebrow">Appointment source analysis</p><h3>Appointments and outcomes</h3></div>
          <span className="section-count">{appointmentAnalytics ? `${appointmentAnalytics.startDate} – ${appointmentAnalytics.endDate}` : 'Selected date range'}</span>
        </div>
        <p className="field-hint">Counts are sourced from appointment records by scheduled date and status. Click the total for all records or a status to see its source appointments. Student identity, reasons, notes, and counselling content are excluded from the IT view.</p>
        {appointmentError && <p className="workspace-alert error" role="alert">{appointmentError}</p>}
        <button
          type="button"
          className="analytics-metric-card appointment-total-card"
          disabled={!appointmentAnalytics || loading}
          aria-pressed={showAppointmentRecords && selectedAppointmentStatus === null}
          onClick={() => selectAppointmentStatus(null)}
        >
          <span>Appointments in this range</span>
          <strong>{appointmentAnalytics?.appointmentCountsByStatus.reduce((total, item) => total + item.count, 0) ?? 0}</strong>
          <small>Click to inspect all appointment records</small>
        </button>
        {!appointmentAnalytics ? <p className="empty-state">{loading ? 'Loading appointment outcomes…' : 'Appointment analytics are unavailable.'}</p> : (
          <AppointmentStatusBars
            counts={appointmentAnalytics.appointmentCountsByStatus}
            selectedStatus={selectedAppointmentStatus}
            onSelectStatus={selectAppointmentStatus}
          />
        )}
      </section>
      {showAppointmentRecords && <div ref={appointmentDetailsRef}>
        <AdminAppointmentRecords
          appointments={appointmentRecords}
          loading={appointmentRecordsLoading}
          error={appointmentRecordsError}
          status={selectedAppointmentStatus}
          limit={appointmentRecordLimit}
          onClear={clearAppointmentRecords}
        />
      </div>}

      <div className="analytics-charts">
        <section className="workspace-section">
          <div className="section-heading"><div><p className="workspace-eyebrow">Daily activity</p><h3>Login attempts over time</h3></div></div>
          {security && security.loginAttemptsByDate.some((day) => day.successes || day.failures)
            ? <LoginTrendChart days={security.loginAttemptsByDate} selectedDate={selectedDate} onSelectDate={(date) => { setAttemptLoading(true); setError(''); setSelectedDate(date); setSelectedOutcome(null); setSelectedRole(null); setSelectedEmail(null); setSelectedIp(null); setAccountFilter(null); }} />
            : <p className="empty-state">No login attempts in this date range.</p>}
          <div className="chart-legend"><span className="legend-success">Successful</span><span className="legend-failure">Failed</span></div>
        </section>
        <section className="workspace-section" id="suspicious-patterns">
          <div className="section-heading"><div><p className="workspace-eyebrow">Review queue</p><h3>Suspicious activity patterns</h3></div><span className="section-count">{security?.suspiciousActivities.length || 0} flags</span></div>
          {security?.suspiciousPatternsTruncated && <p className="field-hint">The report is capped at 100 results per pattern category. Narrow the date range to inspect fewer records.</p>}
          {!security?.suspiciousActivities.length ? <p className="empty-state">No patterns met the configured thresholds in this date range.</p> : (
            <div className="user-list">{security.suspiciousActivities.map((pattern, index) => (
              <button
                type="button"
                className="user-row security-pattern"
                key={`${pattern.type}-${pattern.bucketStart}-${pattern.email || pattern.sourceIp}-${index}`}
                onClick={() => selectPattern(pattern.email, pattern.sourceIp)}
              >
                <span className="user-identity">
                  <strong>{pattern.type === 'repeated_account_failures' ? 'Repeated failures for account' : 'Failures across multiple accounts'}</strong>
                  <span>{pattern.email || 'Multiple accounts'} · {pattern.sourceIp || 'Unknown IP'}</span>
                  <small>{pattern.failures} failures · {pattern.distinctAccounts} account(s) · {formatDateTime(pattern.bucketStart)}</small>
                </span>
                <span className={`status-label status-${pattern.severity}`}>{pattern.severity}</span>
              </button>
            ))}</div>
          )}
        </section>
      </div>

      <section className="workspace-section">
        <div className="section-heading">
          <div><p className="workspace-eyebrow">Root-cause records</p><h3>{accountFilter ? 'Matching accounts' : selectedRole ? `${selectedRole} login attempts` : 'Login attempt details'}</h3></div>
          <button type="button" className="text-button" onClick={() => { setAttemptLoading(true); setError(''); setSelectedOutcome(null); setSelectedRole(null); setSelectedDate(null); setSelectedEmail(null); setSelectedIp(null); setAccountFilter(null); }}>Clear filters</button>
        </div>
        {accountFilter ? (
          accounts.length === 0 ? <p className="empty-state">No matching accounts are in the currently loaded account list.</p> : (
            <>
              <p className="field-hint">Showing up to 250 account records, filtered by {accountFilter.role || 'all roles'} and {accountFilter.isActive ? 'active' : 'inactive'} status.</p>
              <div className="user-list">{accounts.map((user) => (
                <article className="user-row" key={user.id}>
                  <div className="user-identity"><strong>{user.firstName} {user.lastName}</strong><span>{user.email}</span><small>{user.role} · {user.isActive ? 'Active' : 'Inactive'} · account #{user.id}</small></div>
                </article>
              ))}</div>
            </>
          )
        ) : attempts.length === 0 ? <p className="empty-state">{loading || attemptLoading ? 'Loading login attempts…' : 'No login attempts match these filters.'}</p> : (
          <div className="analytics-table-scroll">
            <table className="analytics-table">
              <caption className="sr-only">Login attempt records for the selected date range</caption>
              <thead><tr><th scope="col">Account</th><th scope="col">Outcome</th><th scope="col">Failure category</th><th scope="col">Source IP</th><th scope="col">Time</th></tr></thead>
              <tbody>{attempts.map((attempt) => (
                <tr key={attempt.id}>
                  <td>{attempt.firstName || attempt.lastName ? `${attempt.firstName || ''} ${attempt.lastName || ''}`.trim() : attempt.email || 'Unknown account'}<small className="table-subtext">{attempt.email || 'No email supplied'}{attempt.role ? ` · ${attempt.role}` : ''}</small></td>
                  <td><span className={`status-label status-${attempt.outcome}`}>{attempt.outcome}</span></td>
                  <td>{attempt.failureReason ? attempt.failureReason.replaceAll('_', ' ') : '—'}</td>
                  <td>{attempt.sourceIp || '—'}</td>
                  <td title={attempt.userAgent || undefined}>{formatDateTime(attempt.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table>
              <p className="field-hint">Showing at most 500 matching records. User-agent metadata is available on each timestamp as a tooltip.</p>
          </div>
        )}
      </section>

      <section className="workspace-section">
        <div className="section-heading"><div><p className="workspace-eyebrow">Account inventory</p><h3>Accounts by role and status</h3></div></div>
        {!security?.accountsByRoleAndStatus.length ? <p className="empty-state">Account status counts are unavailable.</p> : (
          <div className="account-status-grid">{security.accountsByRoleAndStatus.map((account) => (
            <button type="button" key={`${account.role}-${account.isActive}`} onClick={() => selectAccountFilter({ role: account.role, isActive: account.isActive })}>
              <span>{account.role} · {account.isActive ? 'Active' : 'Inactive'}</span><strong>{account.count}</strong>
            </button>
          ))}</div>
        )}
      </section>
    </section>
  );
}

function SessionTrendChart({
  days,
  selectedDate,
  onSelectDate,
}: {
  days: CounsellorAnalytics['sessionsByDate'];
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
}) {
  const width = 760;
  const height = 250;
  const left = 42;
  const right = 18;
  const top = 18;
  const bottom = 202;
  const maximum = Math.max(1, ...days.map((day) => day.count));
  const dateStep = Math.max(1, Math.ceil(days.length / 6));
  const points = days.map((day, index) => ({
    ...day,
    x: days.length < 2 ? (left + width - right) / 2 : left + (index * (width - left - right)) / (days.length - 1),
    y: bottom - (day.count / maximum) * (bottom - top),
  }));
  return (
    <svg className="analytics-chart" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Counselling sessions started per day. Select a point to view sessions.">
      <title>Sessions by start date. Select a point to view records.</title>
      {[0, 0.5, 1].map((fraction) => {
        const y = bottom - fraction * (bottom - top);
        return <g key={fraction}><line className="chart-gridline" x1={left} x2={width - right} y1={y} y2={y} /><text className="chart-axis-label" x={left - 8} y={y + 4} textAnchor="end">{Math.round(maximum * fraction)}</text></g>;
      })}
      {points.length > 1 && <polyline className="sessions-line" points={points.map((point) => `${point.x},${point.y}`).join(' ')} />}
      {points.map((point, index) => (
        <g
          key={point.date}
          className={selectedDate === point.date ? 'login-trend-day selected' : 'login-trend-day'}
          role="button"
          tabIndex={0}
          aria-pressed={selectedDate === point.date}
          aria-label={`${point.date}: ${point.count} sessions. View records.`}
          onClick={() => onSelectDate(point.date)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onSelectDate(point.date);
            }
          }}
        >
          <circle className="sessions-point" cx={point.x} cy={point.y} r="4"><title>{point.date}: {point.count} sessions started</title></circle>
          {(index % dateStep === 0 || index === points.length - 1) && <text className="chart-axis-label" x={point.x} y={bottom + 24} textAnchor="middle">{point.date.slice(5)}</text>}
        </g>
      ))}
    </svg>
  );
}

function AppointmentStatusBars({
  counts,
  selectedStatus,
  onSelectStatus,
}: {
  counts: CounsellorAnalytics['appointmentsByStatus'];
  selectedStatus: Appointment['status'] | null;
  onSelectStatus: (status: Appointment['status']) => void;
}) {
  const maximum = Math.max(1, ...counts.map((item) => item.count));
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  return (
    <div className="activity-outcome-chart">
      {counts.map((item) => {
        const share = total ? (item.count / total) * 100 : 0;
        return (
          <button
            type="button"
            key={item.status}
            className={selectedStatus === item.status ? 'activity-outcome-row selected' : 'activity-outcome-row'}
            onClick={() => onSelectStatus(item.status)}
            aria-pressed={selectedStatus === item.status}
            aria-label={`${item.status}: ${item.count} appointments, ${share.toFixed(1)} percent. View records.`}
            title={`${item.status}: ${item.count} appointments (${share.toFixed(1)}% of ${total})`}
          >
            <span>{item.status}</span>
            <span className={`activity-outcome-track outcome-track-${item.status}`}><span style={{ width: `${(item.count / maximum) * 100}%` }} /></span>
            <strong>{item.count}<small>{share.toFixed(1)}%</small></strong>
          </button>
        );
      })}
    </div>
  );
}

type ActivityFilters = {
  counsellorId: number | null;
  status: Appointment['status'] | null;
  date: string | null;
  eventType: 'appointment' | 'session' | null;
  finishedOnly: boolean;
};

function ManagerActivityDetails({
  records,
  filters,
  loading,
  onClear,
}: {
  records: CounsellorActivityDetail[];
  filters: ActivityFilters;
  loading: boolean;
  onClear: () => void;
}) {
  const activityLabel = filters.eventType === 'session' ? 'session records' : 'appointment records';
  return (
    <section className="workspace-section">
      <div className="section-heading">
        <div><p className="workspace-eyebrow">Operational drill-down</p><h3>Underlying {activityLabel}</h3></div>
        <div><span className="section-count">{loading ? 'Loading…' : `${records.length} records`}</span><button type="button" className="text-button" onClick={onClear}>Clear filters</button></div>
      </div>
      <p className="privacy-note">This manager-only detail includes student names and contact details for operations. Appointment reasons, notes, and counselling content are not returned.</p>
      {filters.counsellorId && <p className="field-hint">Filtered to counsellor account #{filters.counsellorId}{filters.status ? ` · ${filters.status}` : ''}{filters.date ? ` · ${filters.date}` : ''}.</p>}
      {loading ? <p className="empty-state">Loading activity records…</p> : records.length === 0 ? <p className="empty-state">No activity records match the selected date range and filters.</p> : (
        <>
          <div className="analytics-table-scroll">
            <table className="analytics-table">
              <caption className="sr-only">Counsellor activity with operational student contact details</caption>
              <thead><tr><th scope="col">Student</th><th scope="col">Counsellor</th><th scope="col">Appointment</th><th scope="col">Appointment timestamps</th><th scope="col">Session timestamps</th></tr></thead>
              <tbody>{records.map((record) => (
                <tr key={record.appointmentId}>
                  <td>{record.studentFirstName} {record.studentLastName}<small className="table-subtext">Student #{record.studentNumber || 'not recorded'}</small><small className="table-subtext">{record.studentEmail}<br />{record.studentPhone || 'Phone not provided'}</small></td>
                  <td>{record.counsellorFirstName} {record.counsellorLastName}<small className="table-subtext">{record.counsellorEmail}</small><small className="table-subtext">Counsellor #{record.counsellorId} · account #{record.counsellorUserId} · {record.counsellorActive ? 'active' : 'inactive'}</small></td>
                  <td><span className={`status-label status-${record.status}`}>{record.status}</span><small className="table-subtext">{formatDateTime(record.scheduledStartTime)} – {formatDateTime(record.scheduledEndTime)}</small><small className="table-subtext">Appointment #{record.appointmentId}</small></td>
                  <td>Created {formatDateTime(record.appointmentCreatedAt)}<small className="table-subtext">Last updated {formatDateTime(record.appointmentUpdatedAt)}</small></td>
                  <td>{record.sessionId ? <><strong>Session #{record.sessionId} · {record.sessionStartedAt ? record.sessionEndedAt ? 'Finished' : 'In progress' : 'Not started'}</strong><small className="table-subtext">{record.sessionStartedAt ? `Started ${formatDateTime(record.sessionStartedAt)}` : 'No start timestamp'}</small><small className="table-subtext">{record.sessionEndedAt ? `Ended ${formatDateTime(record.sessionEndedAt)}` : record.sessionStartedAt ? 'No end timestamp' : 'No session recorded'}</small>{record.sessionUpdatedAt && <small className="table-subtext">Last updated {formatDateTime(record.sessionUpdatedAt)}</small>}<small className="table-subtext">{record.durationSeconds == null ? 'Duration unavailable' : formatDuration(record.durationSeconds)}</small></> : 'No session recorded'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {records.length === 500 && <p className="field-hint">Showing the first 500 matching records. Narrow the date range or select a counsellor to inspect more precisely.</p>}
        </>
      )}
    </section>
  );
}

export function CounsellorManagerAnalyticsDashboard() {
  const [dateRange, setDateRange] = useState(initialRange);
  const initialDateRange = useRef(dateRange);
  const [analytics, setAnalytics] = useState<CounsellorAnalytics | null>(null);
  const [analyticsError, setAnalyticsError] = useState('');
  const [loading, setLoading] = useState(false);
  const [detailRecords, setDetailRecords] = useState<CounsellorActivityDetail[]>([]);
  const [detailError, setDetailError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const detailSectionRef = useRef<HTMLDivElement | null>(null);
  const [filters, setFilters] = useState<ActivityFilters>({
    counsellorId: null,
    status: null,
    date: null,
    eventType: null,
    finishedOnly: false,
  });

  const loadAnalytics = useCallback(async (range: { startDate: string; endDate: string }) => {
    setLoading(true);
    setDetailLoading(false);
    setDetailError('');
    setAnalyticsError('');
    setAnalytics(null);
    setDetailRecords([]);
    setShowDetails(false);
    try {
      setAnalytics(await workspaceService.counsellorAnalytics(range.startDate, range.endDate));
      setFilters({ counsellorId: null, status: null, date: null, eventType: null, finishedOnly: false });
    } catch (loadError) {
      setAnalyticsError(errorMessage(loadError, 'Could not load counsellor activity analytics.'));
      setDetailLoading(false);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void loadAnalytics(initialDateRange.current); }, [loadAnalytics]);

  useEffect(() => {
    if (!analytics || !showDetails) return undefined;
    let active = true;
    workspaceService.counsellorActivityDetails({
      startDate: analytics.startDate,
      endDate: analytics.endDate,
      ...(filters.counsellorId ? { counsellorId: filters.counsellorId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.date ? { date: filters.date } : {}),
      ...(filters.eventType ? { eventType: filters.eventType } : {}),
      ...(filters.finishedOnly ? { finishedOnly: true } : {}),
    }).then((records) => {
      if (active) setDetailRecords(records);
    }).catch((loadError: unknown) => {
      if (active) setDetailError(errorMessage(loadError, 'Could not load counsellor activity details.'));
    }).finally(() => {
      if (active) setDetailLoading(false);
    });
    return () => { active = false; };
  }, [analytics, filters, showDetails]);
  useEffect(() => {
    if (showDetails) detailSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [showDetails, filters]);

  const applyDateRange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void loadAnalytics(dateRange);
  };
  const totalByStatus = analytics?.appointmentsByStatus.reduce((total, item) => total + item.count, 0) || 0;
  const updateFilters = (nextFilters: ActivityFilters) => {
    setDetailLoading(true);
    setDetailError('');
    setShowDetails(true);
    setFilters(nextFilters);
  };
  const selectStatus = (status: Appointment['status']) => updateFilters({
    counsellorId: null,
    status,
    date: null,
    eventType: 'appointment',
    finishedOnly: false,
  });
  const clearFilters = () => {
    setShowDetails(false);
    setDetailLoading(false);
    setDetailRecords([]);
    setFilters({ counsellorId: null, status: null, date: null, eventType: null, finishedOnly: false });
  };

  return (
    <section className="analytics-section counsellor-analytics" aria-labelledby="counsellor-analytics-heading">
      <div className="workspace-section analytics-filters">
        <div className="section-heading"><div><p className="workspace-eyebrow">Counsellor operations</p><h2 id="counsellor-analytics-heading">Activity analytics and drill-downs</h2></div></div>
        <form className="analytics-filter-form" onSubmit={applyDateRange}>
          <label>From <input type="date" required value={dateRange.startDate} max={dateRange.endDate} onChange={(event) => setDateRange((range) => ({ ...range, startDate: event.target.value }))} /></label>
          <label>To <input type="date" required value={dateRange.endDate} min={dateRange.startDate} onChange={(event) => setDateRange((range) => ({ ...range, endDate: event.target.value }))} /></label>
          <button className="btn btn-primary" type="submit" disabled={loading}>{loading ? 'Updating…' : 'Apply dates'}</button>
        </form>
        <p className="field-hint">Appointments are grouped by scheduled date and sessions by start date. Selecting a chart, status, or counsellor opens the underlying operational records.</p>
        {analyticsError && <p className="workspace-alert error">{analyticsError}</p>}
        {detailError && <p className="workspace-alert error">{detailError}</p>}
        <div className="metric-strip analytics-metrics">
          <button type="button" className="analytics-metric-card" disabled={!analytics} onClick={() => updateFilters({ counsellorId: null, status: null, date: null, eventType: 'appointment', finishedOnly: false })}>
            <span>Appointments</span><strong>{analytics?.totals.appointments ?? 0}</strong><small>Click for appointment records</small>
          </button>
          <button type="button" className="analytics-metric-card" disabled={!analytics} onClick={() => updateFilters({ counsellorId: null, status: null, date: null, eventType: 'session', finishedOnly: false })}>
            <span>Sessions started</span><strong>{analytics?.totals.sessionsStarted ?? 0}</strong><small>Click for session records</small>
          </button>
          <button type="button" className="analytics-metric-card" disabled={!analytics} onClick={() => updateFilters({ counsellorId: null, status: null, date: null, eventType: 'session', finishedOnly: true })}>
            <span>Finished sessions</span><strong>{analytics?.totals.finishedSessions ?? 0}</strong><small>Click for finished-session records</small>
          </button>
          <button type="button" className="analytics-metric-card" disabled={!analytics} onClick={() => updateFilters({ counsellorId: null, status: null, date: null, eventType: 'session', finishedOnly: true })}>
            <span>Average session duration</span><strong>{formatDuration(analytics?.totals.averageDurationSeconds ?? 0)}</strong><small>Click for measured sessions</small>
          </button>
        </div>
      </div>

      <div className="analytics-charts">
        <section className="workspace-section">
          <div className="section-heading"><div><p className="workspace-eyebrow">Daily activity</p><h3>Sessions over time</h3></div></div>
          {loading ? <p className="empty-state">Loading session activity…</p> : analytics?.totals.sessionsStarted
            ? <SessionTrendChart days={analytics.sessionsByDate} selectedDate={filters.date} onSelectDate={(date) => updateFilters({ counsellorId: null, status: null, date, eventType: 'session', finishedOnly: false })} />
            : <p className="empty-state">No session activity in this date range.</p>}
        </section>
        <section className="workspace-section">
          <div className="section-heading"><div><p className="workspace-eyebrow">Appointment outcomes</p><h3>Appointments by status</h3></div></div>
          {analytics && totalByStatus > 0
            ? <AppointmentStatusBars counts={analytics.appointmentsByStatus} selectedStatus={filters.status} onSelectStatus={selectStatus} />
            : <p className="empty-state">No appointment activity in this date range.</p>}
        </section>
      </div>

      <section className="workspace-section">
        <div className="section-heading"><div><p className="workspace-eyebrow">Counsellor accounts</p><h3>Activity by counsellor</h3></div><span className="section-count">{analytics?.counsellors.length || 0} accounts</span></div>
        {!analytics?.counsellors.length ? <p className="empty-state">No counsellor accounts are available.</p> : (
          <div className="analytics-table-scroll">
            <table className="analytics-table">
              <caption className="sr-only">Counsellor accounts, status, appointment outcomes, and session activity</caption>
              <thead><tr><th scope="col">Counsellor account</th><th scope="col">Account status</th><th scope="col">Appointments</th><th scope="col">Sessions</th><th scope="col">Finished</th><th scope="col">Average duration</th></tr></thead>
              <tbody>{analytics.counsellors.map((counsellor) => (
                <tr key={counsellor.counsellorId}>
                  <td><button type="button" className="text-button" onClick={() => updateFilters({ counsellorId: counsellor.counsellorId, status: null, date: null, eventType: null, finishedOnly: false })}>{counsellor.firstName} {counsellor.lastName}</button><small className="table-subtext">{counsellor.email} · account #{counsellor.userId}</small><small className="table-subtext">{counsellor.title || 'Counsellor'} · {counsellor.department || 'Department not set'}</small></td>
                  <td>{counsellor.accountActive ? 'Active' : 'Inactive'}</td>
                  <td>{counsellor.appointments}<small className="table-subtext">{Object.entries(counsellor.appointmentCountsByStatus).filter(([, count]) => count > 0).map(([status, count]) => `${status}: ${count}`).join(' · ') || 'No appointments'}</small></td>
                  <td>{counsellor.sessionsStarted}</td>
                  <td>{counsellor.finishedSessions}</td>
                  <td>{formatDuration(counsellor.averageDurationSeconds)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {showDetails && analytics && <div ref={detailSectionRef}><ManagerActivityDetails records={detailRecords} filters={filters} loading={detailLoading} onClear={clearFilters} /></div>}
    </section>
  );
}
