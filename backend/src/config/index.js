require('dotenv').config();

const env = process.env.NODE_ENV || 'development';
const cloudflareTurnCredentialTtlSeconds = process.env.CLOUDFLARE_TURN_CREDENTIAL_TTL_SECONDS
  ? parseInt(process.env.CLOUDFLARE_TURN_CREDENTIAL_TTL_SECONDS, 10)
  : 4 * 60 * 60;

module.exports = {
  env,
  host: process.env.HOST || (env === 'production' ? '0.0.0.0' : '127.0.0.1'),
  port: parseInt(process.env.PORT, 10) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'ucu_tele_counselling',
    sslCa: process.env.DB_SSL_CA || '',
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'dev_secret_change_in_production_32chars',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },
  cookie: {
    secure: process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true',
    sameSite: process.env.COOKIE_SAME_SITE || (process.env.NODE_ENV === 'production' ? 'none' : 'lax'),
  },
  email: {
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.EMAIL_FROM || process.env.SMTP_USER || 'UCU Counselling <noreply@ucu.ac.ug>',
  },
  webrtc: {
    stunUrl: process.env.STUN_URL || 'stun:stun.l.google.com:19302',
    turnUrl: process.env.TURN_URL || '',
    turnUsername: process.env.TURN_USERNAME || '',
    turnCredential: process.env.TURN_CREDENTIAL || '',
    cloudflareTurnKeyId: process.env.CLOUDFLARE_TURN_KEY_ID || '',
    cloudflareTurnApiToken: process.env.CLOUDFLARE_TURN_API_TOKEN || '',
    cloudflareTurnCredentialTtlSeconds,
    meteredTurnDomain: process.env.METERED_TURN_DOMAIN || '',
    meteredTurnApiKey: process.env.METERED_TURN_API_KEY || '',
  },
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000,
    max: parseInt(process.env.RATE_LIMIT_MAX, 10) || 100,
  },
};
