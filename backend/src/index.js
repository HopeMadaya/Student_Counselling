const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');
const { verifyToken } = require('./utils/jwt');
const pool = require('./database/connection');
const { setRealtimeServer } = require('./sockets/realtime');
const config = require('./config');
const authRoutes = require('./routes/authRoutes');
const workspaceRoutes = require('./routes/workspaceRoutes');
const { startAppointmentReminderScheduler } = require('./utils/appointmentReminders');

async function pruneExpiredLoginAttempts() {
  try {
    await pool.query('DELETE FROM login_attempts WHERE created_at < DATE_SUB(NOW(), INTERVAL 180 DAY)');
  } catch (err) {
    console.error('Prune expired login attempts error:', err);
  }
}

const loginAttemptRetentionTimer = setInterval(() => {
  void pruneExpiredLoginAttempts();
}, 24 * 60 * 60 * 1000);
loginAttemptRetentionTimer.unref();
const appointmentReminderTimer = startAppointmentReminderScheduler();

const app = express();
const server = http.createServer(app);
const allowedClientOrigins = new Set([config.clientUrl]);
if (config.env === 'development') {
  [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5174',
  ].forEach((origin) => allowedClientOrigins.add(origin));
}
const corsOrigin = (origin, callback) => {
  if (!origin || allowedClientOrigins.has(origin)) {
    return callback(null, true);
  }
  return callback(new Error('Origin is not allowed by CORS'));
};

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    credentials: true,
  },
});
setRealtimeServer(io);

io.use(async (socket, next) => {
  try {
    const cookieHeader = socket.handshake.headers.cookie || '';
    const tokenCookie = cookieHeader.split(';').map((part) => part.trim()).find((part) => part.startsWith('token='));
    const token = tokenCookie ? decodeURIComponent(tokenCookie.slice('token='.length)) : socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    const decoded = verifyToken(token);
    const [rows] = await pool.query('SELECT id, role, is_active FROM users WHERE id = ?', [decoded.id]);
    if (!rows.length || !rows[0].is_active) return next(new Error('Account is unavailable'));
    socket.data.user = { id: rows[0].id, role: rows[0].role };
    next();
  } catch {
    next(new Error('Invalid or expired session'));
  }
});

// Middleware
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(morgan(config.env === 'development' ? 'dev' : 'combined'));
app.use(cors({
  origin: corsOrigin,
  credentials: true,
}));
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Health check
app.get('/api/health', (req, res) => {
  res.json({ success: true, message: 'UCU Tele-Counselling API is running', timestamp: new Date().toISOString() });
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/workspace', workspaceRoutes);

// Placeholder for other routes (Phase 3+)
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: 'API endpoint not found' });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    success: false,
    message: config.env === 'development' ? err.message : 'Internal server error',
  });
});

io.on('connection', (socket) => {
  socket.join(`user:${socket.data.user.id}`);
  socket.on('session:join', async ({ appointmentId, callMode } = {}, acknowledge = () => {}) => {
    try {
      if (!['audio', 'video'].includes(callMode)) {
        return acknowledge({ success: false, message: 'Choose a voice or video call' });
      }
      const [rows] = await pool.query(
        `SELECT cs.room_id
         FROM counselling_sessions cs
         JOIN appointments a ON a.id = cs.appointment_id
         JOIN students st ON st.id = a.student_id
         JOIN counsellors c ON c.id = a.counsellor_id
         JOIN availability_slots s ON s.id = a.slot_id
         WHERE a.id = ? AND a.status IN ('confirmed', 'rescheduled')
           AND (st.user_id = ? OR c.user_id = ?)
           AND UTC_TIMESTAMP() >= DATE_SUB(s.start_time, INTERVAL 10 MINUTE)
           AND UTC_TIMESTAMP() < s.end_time
           AND cs.ended_at IS NULL`,
        [appointmentId, socket.data.user.id, socket.data.user.id]
      );
      if (!rows.length) return acknowledge({ success: false, message: 'You are not authorized for this active session' });
      const room = `counselling:${rows[0].room_id}`;
      const peers = await io.in(room).fetchSockets();
      if (peers.length >= 2) {
        return acknowledge({ success: false, message: 'This private session already has both participants' });
      }
      if (socket.data.sessionRoom) socket.leave(socket.data.sessionRoom);
      socket.data.sessionRoom = room;
      socket.data.callMode = peers.length ? peers[0].data.callMode : callMode;
      await socket.join(room);
      acknowledge({ success: true, hasPeer: peers.length > 0, callMode: socket.data.callMode });
      if (peers.length) socket.to(room).emit('session:peer-joined');
    } catch (err) {
      console.error('Socket join error:', err);
      acknowledge({ success: false, message: 'Could not join this session' });
    }
  });

  for (const event of ['session:offer', 'session:answer', 'session:ice-candidate', 'session:mode', 'session:ended']) {
    socket.on(event, (payload) => {
      if (!socket.data.sessionRoom) return;
      if (event === 'session:mode') {
        if (!['audio', 'video'].includes(payload?.callMode)) return;
        socket.data.callMode = payload.callMode;
      }
      socket.to(socket.data.sessionRoom).emit(event, payload);
    });
  }

  socket.on('session:leave', () => {
    if (!socket.data.sessionRoom) return;
    socket.to(socket.data.sessionRoom).emit('session:peer-left');
    socket.leave(socket.data.sessionRoom);
    socket.data.sessionRoom = null;
    socket.data.callMode = null;
  });

  socket.on('disconnect', () => {
    if (socket.data.sessionRoom) socket.to(socket.data.sessionRoom).emit('session:peer-left');
  });
});

server.listen(config.port, config.host, () => {
  void pruneExpiredLoginAttempts();
  console.log(`🚀 Server running on port ${config.port} [${config.env}]`);
  console.log(`   Client URL: ${config.clientUrl}`);
});

module.exports = { app, server, io };
