import { io } from 'socket.io-client';
import { apiOrigin } from './api';

export function connectRealtime() {
  return io(apiOrigin, { withCredentials: true, transports: ['websocket', 'polling'] });
}