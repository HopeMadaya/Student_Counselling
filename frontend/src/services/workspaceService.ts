import api from './api';

export interface Counsellor {
  id: number;
  firstName: string;
  lastName: string;
  title: string | null;
  department: string | null;
  officeLocation: string | null;
  bio: string | null;
  specialisations: string[];
  yearsExperience: number | null;
}

export interface CounsellorProfile {
  title: string;
  department: string;
  officeLocation: string;
  bio: string;
  specialisations: string[];
  isAcceptingAppointments: boolean;
}

export interface AvailabilitySlot {
  id: number;
  startTime: string;
  endTime: string;
  status: 'available' | 'booked' | 'blocked';
  notes?: string | null;
}

export interface Appointment {
  id: number;
  status: 'pending' | 'confirmed' | 'rescheduled' | 'cancelled' | 'completed' | 'declined';
  reasonCategory: string | null;
  studentNotes: string | null;
  startTime: string;
  endTime: string;
  isUpcoming: 0 | 1;
  counsellorId: number;
  changeRequestId: number | null;
  proposedSlotId: number | null;
  proposedStartTime: string | null;
  proposedEndTime: string | null;
  studentFirstName: string;
  studentLastName: string;
  studentEmail: string | null;
  counsellorFirstName: string;
  counsellorLastName: string;
  counsellorEmail: string | null;
}

export interface WorkspaceNotification {
  id: number;
  title: string;
  message: string;
  type: string;
  readAt: string | null;
  createdAt: string;
}

export interface EmailNotificationSummary {
  status: 'sent' | 'partial' | 'failed';
  sentCount: number;
  failedCount: number;
}

interface AppointmentMutationResult {
  success: boolean;
  message: string;
  emailNotifications?: EmailNotificationSummary | null;
}

export interface AuditEvent {
  id: number;
  action: string;
  entityType: string | null;
  entityId: number | null;
  details: Record<string, unknown> | string | null;
  sourceIp: string | null;
  actorEmail: string | null;
  createdAt: string;
}

export type AdminDepartment = 'it' | 'counselling';

export interface ManagedUser {
  id: number;
  email: string;
  role: 'student' | 'counsellor' | 'admin';
  adminDepartment: AdminDepartment | null;
  firstName: string;
  lastName: string;
  isActive: number | boolean;
  lastLogin: string | null;
  createdAt: string;
}

export interface CounsellorApplication {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  department: string;
  specialisations: string[];
  createdAt: string;
}

export interface ManagedCounsellorProfile {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  accountActive: boolean;
  title: string | null;
  department: string | null;
  officeLocation: string | null;
  bio: string | null;
  specialisations: string[];
  yearsExperience: number | null;
  isAcceptingAppointments: boolean;
}

export interface CounsellorScheduleItem {
  id: number;
  startTime: string;
  endTime: string;
  status: AvailabilitySlot['status'];
  counsellorFirstName: string;
  counsellorLastName: string;
}

export interface AdminAnalytics {
  startDate: string;
  endDate: string;
  totalSessions: number;
  finishedSessions: number;
  averageDurationSeconds: number;
  sessionsByDate: { date: string; count: number }[];
  appointmentCountsByStatus: {
    status: Appointment['status'];
    count: number;
  }[];
  monthlyBreakdown: {
    month: string;
    totalSessions: number;
    finishedSessions: number;
    averageDurationSeconds: number;
    appointmentCountsByStatus: {
      status: Appointment['status'];
      count: number;
    }[];
  }[];
}

export interface AdminSystemHealth {
  api: 'healthy';
  database: 'healthy' | 'unavailable';
  databaseResponseMs: number;
  uptimeSeconds: number;
  memoryBytes?: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
  };
  nodeVersion?: string;
  checkedAt: string;
}

export interface LoginAttempt {
  id: number;
  userId: number | null;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: ManagedUser['role'] | null;
  sourceIp: string | null;
  userAgent: string | null;
  outcome: 'success' | 'failure';
  failureReason: string | null;
  createdAt: string;
}

export interface SuspiciousLoginPattern {
  type: 'repeated_account_failures' | 'multiple_accounts_from_ip';
  severity: 'medium' | 'high';
  email: string | null;
  sourceIp: string | null;
  failures: number;
  distinctAccounts: number;
  bucketStart: string;
}

export interface AdminSecurityAnalytics {
  startDate: string;
  endDate: string;
  totals: {
    attempts: number;
    successes: number;
    failures: number;
    suspiciousPatterns: number;
  };
  accountsByRoleAndStatus: { role: ManagedUser['role']; isActive: boolean; count: number }[];
  loginAttemptsByRole: {
    role: ManagedUser['role'] | 'unknown';
    successes: number;
    failures: number;
  }[];
  loginAttemptsByDate: { date: string; successes: number; failures: number }[];
  suspiciousActivities: SuspiciousLoginPattern[];
  suspiciousPatternsTruncated: boolean;
  suspiciousThresholds: {
    accountFailuresIn15Minutes: number;
    ipFailuresIn15Minutes: number;
    distinctAccountsForIpPattern: number;
    retentionDays: number;
    note: string;
  };
}

export interface CounsellorAnalytics {
  startDate: string;
  endDate: string;
  totals: {
    appointments: number;
    sessionsStarted: number;
    finishedSessions: number;
    averageDurationSeconds: number;
  };
  appointmentsByStatus: { status: Appointment['status']; count: number }[];
  sessionsByDate: { date: string; count: number }[];
  counsellors: {
    counsellorId: number;
    userId: number;
    firstName: string;
    lastName: string;
    email: string;
    accountActive: boolean;
    department: string | null;
    title: string | null;
    appointments: number;
    appointmentCountsByStatus: Record<Appointment['status'], number>;
    sessionsStarted: number;
    finishedSessions: number;
    averageDurationSeconds: number;
  }[];
}

export interface CounsellorActivityDetail {
  appointmentId: number;
  status: Appointment['status'];
  appointmentCreatedAt: string;
  appointmentUpdatedAt: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  counsellorId: number;
  counsellorUserId: number;
  counsellorActive: boolean | number;
  counsellorFirstName: string;
  counsellorLastName: string;
  counsellorEmail: string;
  studentNumber: string | null;
  studentFirstName: string;
  studentLastName: string;
  studentEmail: string;
  studentPhone: string | null;
  sessionStartedAt: string | null;
  sessionEndedAt: string | null;
  sessionId: number | null;
  sessionUpdatedAt: string | null;
  durationSeconds: number | null;
}

export interface AdminAppointmentDetail {
  appointmentId: number;
  status: Appointment['status'];
  appointmentCreatedAt: string;
  appointmentUpdatedAt: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  counsellorId: number;
  counsellorUserId: number;
  counsellorFirstName: string;
  counsellorLastName: string;
  counsellorEmail: string;
  counsellorActive: boolean | number;
  studentNumber?: string | null;
  studentFirstName?: string;
  studentLastName?: string;
  studentEmail?: string;
  studentPhone?: string | null;
  sessionId: number | null;
  sessionStartedAt: string | null;
  sessionEndedAt: string | null;
  sessionUpdatedAt: string | null;
  durationSeconds: number | null;
}

export const workspaceService = {
  async counsellors() {
    const { data } = await api.get('/workspace/counsellors');
    return data.counsellors as Counsellor[];
  },
  async slots(counsellorId: number) {
    const { data } = await api.get('/workspace/slots', { params: { counsellorId } });
    return data.slots as AvailabilitySlot[];
  },
  async appointments() {
    const { data } = await api.get('/workspace/appointments');
    return data.appointments as Appointment[];
  },
  async requestAppointment(payload: { slotId: number; startTime: string; reasonCategory: string; studentNotes: string }) {
    const { data } = await api.post('/workspace/appointments', payload);
    return data as AppointmentMutationResult & { appointmentId: number };
  },
  async updateAppointment(id: number, action: 'approve' | 'decline' | 'cancel' | 'complete') {
    const { data } = await api.patch(`/workspace/appointments/${id}`, { action });
    return data as AppointmentMutationResult;
  },
  async requestReschedule(id: number, slotId: number, reason: string) {
    const { data } = await api.post(`/workspace/appointments/${id}/reschedule`, { slotId, reason });
    return data as AppointmentMutationResult;
  },
  async reviewReschedule(id: number, changeId: number, action: 'approve' | 'decline') {
    const { data } = await api.patch(`/workspace/appointments/${id}/reschedule/${changeId}`, { action });
    return data as AppointmentMutationResult;
  },
  async createSession(appointmentId: number) {
    const { data } = await api.post(`/workspace/appointments/${appointmentId}/session`);
    return data as { sessionId: number; roomId: string; iceServers: RTCIceServer[] };
  },
  async endSession(sessionId: number) {
    return api.patch(`/workspace/sessions/${sessionId}/end`);
  },
  async availability() {
    const { data } = await api.get('/workspace/availability');
    return data.slots as AvailabilitySlot[];
  },
  async counsellorProfile() {
    const { data } = await api.get('/workspace/profile');
    return data.profile as CounsellorProfile;
  },
  async updateCounsellorProfile(profile: CounsellorProfile) {
    return api.patch('/workspace/profile', profile);
  },
  async addAvailability(payload: { startTime: string; endTime: string; notes: string }) {
    return api.post('/workspace/availability', payload);
  },
  async blockAvailability(id: number, blocked: boolean) {
    return api.patch(`/workspace/availability/${id}`, { blocked });
  },
  async notifications() {
    const { data } = await api.get('/workspace/notifications');
    return data.notifications as WorkspaceNotification[];
  },
  async markNotificationRead(id: number) {
    return api.patch(`/workspace/notifications/${id}/read`);
  },
  async adminSummary() {
    const { data } = await api.get('/workspace/admin/summary');
    return data.summary as { users: number; pendingAppointments: number; appointments: number; openSlots: number; auditEvents: number };
  },
  async adminAnalytics(startDate: string, endDate: string) {
    const { data } = await api.get('/workspace/admin/analytics', { params: { startDate, endDate } });
    return data.analytics as AdminAnalytics;
  },
  async adminSystemHealth() {
    const { data } = await api.get('/workspace/admin/system-health');
    return data.health as AdminSystemHealth;
  },
  async adminSecurityAnalytics(startDate: string, endDate: string) {
    const { data } = await api.get('/workspace/admin/security-analytics', { params: { startDate, endDate } });
    return data.analytics as AdminSecurityAnalytics;
  },
  async adminLoginAttempts(filters: {
    startDate: string;
    endDate: string;
    outcome?: 'success' | 'failure';
    role?: ManagedUser['role'] | 'unknown';
    date?: string;
    email?: string;
    sourceIp?: string;
  }) {
    const { data } = await api.get('/workspace/admin/login-attempts', { params: filters });
    return { attempts: data.attempts as LoginAttempt[], limit: data.limit as number };
  },
  async adminAppointmentDetails(filters: {
    startDate: string;
    endDate: string;
    status?: Appointment['status'];
    date?: string;
    counsellorId?: number;
  }) {
    const { data } = await api.get('/workspace/admin/appointment-details', { params: filters });
    return { appointments: data.appointments as AdminAppointmentDetail[], limit: data.limit as number };
  },
  async counsellorAnalytics(startDate: string, endDate: string) {
    const { data } = await api.get('/workspace/admin/counsellor-analytics', { params: { startDate, endDate } });
    return data.analytics as CounsellorAnalytics;
  },
  async counsellorActivityDetails(filters: {
    startDate: string;
    endDate: string;
    counsellorId?: number;
    status?: Appointment['status'];
    date?: string;
    eventType?: 'appointment' | 'session';
    finishedOnly?: boolean;
  }) {
    const { data } = await api.get('/workspace/admin/counsellor-activity', { params: filters });
    return data.details as CounsellorActivityDetail[];
  },
  async auditLogs() {
    const { data } = await api.get('/workspace/admin/audit');
    return data.auditLogs as AuditEvent[];
  },
  async users() {
    const { data } = await api.get('/workspace/admin/users');
    return data.users as ManagedUser[];
  },
  async createAdminAccount(payload: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    adminDepartment: AdminDepartment;
  }): Promise<void> {
    await api.post('/workspace/admin/users', payload);
  },
  async counsellorApplications() {
    const { data } = await api.get('/workspace/admin/counsellor-applications');
    return data.applications as CounsellorApplication[];
  },
  async managedCounsellors() {
    const { data } = await api.get('/workspace/admin/counsellors');
    return data.counsellors as ManagedCounsellorProfile[];
  },
  async counsellorSchedule() {
    const { data } = await api.get('/workspace/admin/counsellor-schedule');
    return data.schedule as CounsellorScheduleItem[];
  },
  async reviewCounsellorApplication(id: number, action: 'approve' | 'reject') {
    return api.patch(`/workspace/admin/counsellor-applications/${id}`, { action });
  },
  async updateUser(id: number, role: ManagedUser['role'], isActive: boolean, adminDepartment: AdminDepartment | null) {
    return api.patch(`/workspace/admin/users/${id}`, { role, isActive, adminDepartment });
  },
};

export function formatDateTime(value: string) {
  const dateValue = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(dateValue);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function localDateTimeInput(offsetHours = 1) {
  const date = new Date(Date.now() + offsetHours * 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}