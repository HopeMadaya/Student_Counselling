import axios from 'axios';

const defaultApiUrl = import.meta.env.DEV
  ? `${window.location.origin}/api`
  : `${window.location.protocol}//${window.location.hostname}:5000/api`;
const apiUrl = import.meta.env.VITE_API_URL || defaultApiUrl;
export const apiOrigin = new URL(apiUrl).origin;

const api = axios.create({
  baseURL: apiUrl,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Response interceptor for consistent error handling
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Optional: redirect to login on unauthorized
      // window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export default api;
