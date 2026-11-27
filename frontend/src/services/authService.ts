import api from './api';

export interface User {
  id: number;
  email: string;
  role: 'student' | 'counsellor' | 'admin';
  adminDepartment?: 'it' | 'counselling' | null;
  firstName: string;
  lastName: string;
  isVerified?: boolean;
  phone?: string;
  student?: {
    studentNumber: string | null;
    faculty?: string;
    programme?: string;
    yearOfStudy?: number;
  };
  counsellor?: {
    title?: string;
    bio?: string;
    specialisations?: string[];
    yearsExperience?: number;
    isAcceptingAppointments?: boolean;
  };
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  role: 'student';
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}

export interface CounsellorApplicationPayload {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  department: string;
  jobSpecialisation: string;
}

export const authService = {
  async login(data: LoginPayload) {
    const res = await api.post('/auth/login', data);
    return res.data;
  },

  async register(data: RegisterPayload) {
    const res = await api.post('/auth/register', data);
    return res.data;
  },

  async requestCounsellorAccount(data: CounsellorApplicationPayload) {
    const res = await api.post('/auth/counsellor-applications', data);
    return res.data as { message: string };
  },

  async verifyEmail(token: string) {
    const { data } = await api.post('/auth/verify-email', { token });
    return data as { user: User };
  },

  async resendVerification(email: string, password: string) {
    const { data } = await api.post('/auth/verification/resend', { email, password });
    return data as { message: string };
  },

  async logout() {
    const res = await api.post('/auth/logout');
    return res.data;
  },

  async me() {
    const res = await api.get('/auth/me');
    return res.data;
  },
};
