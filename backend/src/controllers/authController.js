const pool = require('../database/connection');
const { randomBytes, createHmac } = require('crypto');
const { hashPassword, comparePassword } = require('../utils/password');
const { signToken } = require('../utils/jwt');
const config = require('../config');
const { validationResult } = require('express-validator');
const { createEmailTransporter } = require('../utils/emailTransporter');

function hashVerificationToken(token) {
  return createHmac('sha256', config.jwt.secret).update(token).digest('hex');
}

async function recordLoginAttempt(req, { email, userId = null, outcome, failureReason = null }) {
  const attemptedEmail = typeof email === 'string'
    ? email.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || null
    : null;
  const userAgentValue = req.get ? req.get('user-agent') : req.headers && req.headers['user-agent'];
  const userAgent = typeof userAgentValue === 'string'
    ? userAgentValue.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || null
    : null;
  const sourceIp = req.ip || (req.socket && req.socket.remoteAddress) || null;

  await pool.query(
    `INSERT INTO login_attempts (user_id, email, source_ip, user_agent, outcome, failure_reason)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, attemptedEmail, sourceIp, userAgent, outcome, failureReason]
  );
}

async function sendVerificationEmail(userEmail, firstName, token) {
  const verificationUrl = new URL('/verify-email', config.clientUrl);
  verificationUrl.searchParams.set('token', token);
  const link = verificationUrl.toString();
  const transporter = createEmailTransporter(config.email);
  try {
    const result = await transporter.sendMail({
      from: config.email.from,
      to: userEmail,
      subject: 'Confirm your UCU Tele-Counselling registration',
      text: `Hello ${firstName}, confirm your email address by opening this link: ${link} The link expires in 24 hours. If you did not create this account, ignore this email.`,
      html: `<p>Hello ${firstName},</p><p>Confirm your email address to finish registering:</p><p><a href="${link}">Confirm email address</a></p><p>This link expires in 24 hours. If you did not create this account, ignore this email.</p>`,
    });
    const accepted = Array.isArray(result.accepted)
      && result.accepted.some((recipient) => String(recipient).toLowerCase() === userEmail.toLowerCase());
    if (!accepted) {
      throw new Error('SMTP provider did not accept the verification recipient');
    }
  } finally {
    transporter.close();
  }
}

/**
 * Student self-registration
 */
async function register(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }

  const { role, email, password, firstName, lastName } = req.body;
  if (role !== 'student') {
    return res.status(403).json({ success: false, message: 'Only student self-registration is available' });
  }

  const conn = await pool.getConnection();
  const verificationToken = randomBytes(32).toString('hex');
  let userId;
  const userEmail = String(email).trim();
  try {
    await conn.beginTransaction();

    const userPasswordHash = await hashPassword(password);

    const [existing] = await conn.query(
      `SELECT id FROM users WHERE email = ?`,
      [userEmail]
    );
    if (existing.length) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Email already registered' });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail)) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'A valid email is required' });
    }

    const [userResult] = await conn.query(
      `INSERT INTO users (email, password_hash, role, first_name, last_name, phone, is_active, is_verified)
       VALUES (?, ?, 'student', ?, ?, NULL, 1, 0)`,
      [userEmail, userPasswordHash, firstName, lastName]
    );
    userId = userResult.insertId;

    await conn.query(
      'INSERT INTO students (user_id) VALUES (?)',
      [userId]
    );
    await conn.query(
      `INSERT INTO email_verification_codes (user_id, code_hash, expires_at, attempts, requested_at)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 24 HOUR), 0, NOW())`,
      [userId, hashVerificationToken(verificationToken)]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    console.error('Register error:', err);
    return res.status(500).json({ success: false, message: 'Registration failed' });
  } finally {
    conn.release();
  }

  try {
    await sendVerificationEmail(userEmail, firstName, verificationToken);
    res.status(201).json({
      success: true,
      verificationRequired: true,
      email: userEmail,
      message: 'A verification link has been sent to your email address.',
    });
  } catch (err) {
    console.error('Send verification email error:', {
      code: err.code,
      responseCode: err.responseCode,
      command: err.command,
    });
    res.status(503).json({
      success: false,
      verificationPending: true,
      email: userEmail,
      message: 'Your account was created, but the verification email could not be sent. Check the email service configuration or request a new code.',
    });
  }
}

async function registerCounsellorApplication(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }

  const email = String(req.body.email).trim().toLowerCase();
  const { password, firstName, lastName, department, jobSpecialisation } = req.body;
  let conn;
  try {
    const passwordHash = await hashPassword(password);
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [existingUsers] = await conn.query('SELECT id FROM users WHERE email = ? FOR UPDATE', [email]);
    if (existingUsers.length) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Email already belongs to an account' });
    }

    const [pendingApplications] = await conn.query(
      `SELECT id FROM counsellor_applications WHERE email = ? AND status = 'pending' FOR UPDATE`,
      [email]
    );
    if (pendingApplications.length) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'A counsellor request for this email is already pending' });
    }

    await conn.query(
      `INSERT INTO counsellor_applications
         (email, password_hash, first_name, last_name, department, specialisations)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [email, passwordHash, firstName.trim(), lastName.trim(), department.trim(), JSON.stringify([jobSpecialisation.trim()])]
    );
    await conn.commit();
    return res.status(201).json({
      success: true,
      message: 'Your counsellor account request was submitted for UCU staff review.',
    });
  } catch (err) {
    if (conn) await conn.rollback();
    console.error('Counsellor application error:', err);
    return res.status(500).json({ success: false, message: 'Could not submit the counsellor account request' });
  } finally {
    if (conn) conn.release();
  }
}

async function verifyEmail(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }

  const verificationToken = String(req.body.token);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT u.id, u.email, u.role, u.first_name, u.last_name, u.is_verified,
              v.expires_at > NOW() AS token_is_valid
       FROM users u
       JOIN email_verification_codes v ON v.user_id = u.id
       WHERE v.code_hash = ? AND u.role = 'student'
       FOR UPDATE`,
      [hashVerificationToken(verificationToken)]
    );
    const verification = rows[0];
    if (!verification || verification.is_verified || !verification.token_is_valid) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'This verification link is invalid or expired. Request a new link.' });
    }

    await conn.query('UPDATE users SET is_verified = 1 WHERE id = ?', [verification.id]);
    await conn.query('DELETE FROM email_verification_codes WHERE user_id = ?', [verification.id]);
    await conn.commit();

    const token = signToken({ id: verification.id, role: verification.role });
    res.cookie('token', token, {
      httpOnly: true,
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json({
      success: true,
      message: 'Email verified successfully.',
      user: {
        id: verification.id,
        email: verification.email,
        role: verification.role,
        firstName: verification.first_name,
        lastName: verification.last_name,
        isVerified: true,
      },
    });
  } catch (err) {
    await conn.rollback();
    console.error('Verify email error:', err);
    res.status(500).json({ success: false, message: 'Could not verify this email address' });
  } finally {
    conn.release();
  }
}

async function resendVerification(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }

  let conn;
  let user;
  let verificationToken;
  try {
    const email = String(req.body.email).trim();
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT id, email, password_hash, role, first_name, is_verified
       FROM users WHERE email = ? FOR UPDATE`,
      [email]
    );
    user = rows[0];
    if (!user || user.role !== 'student' || user.is_verified || !(await comparePassword(req.body.password, user.password_hash))) {
      await conn.rollback();
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const [verificationRows] = await conn.query(
      `SELECT requested_at > DATE_SUB(NOW(), INTERVAL 60 SECOND) AS isCoolingDown
       FROM email_verification_codes WHERE user_id = ? FOR UPDATE`,
      [user.id]
    );
    const recentCode = verificationRows[0];
    if (!recentCode) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'No pending verification was found. Register again or contact support.' });
    }
    if (Number(recentCode.isCoolingDown)) {
      await conn.rollback();
      return res.status(429).json({ success: false, message: 'Wait 60 seconds before requesting another code.' });
    }

    verificationToken = randomBytes(32).toString('hex');
    await conn.query(
      `UPDATE email_verification_codes
       SET code_hash = ?, expires_at = DATE_ADD(NOW(), INTERVAL 24 HOUR), attempts = 0, requested_at = NOW()
       WHERE user_id = ?`,
      [hashVerificationToken(verificationToken), user.id]
    );
    await conn.commit();
  } catch (err) {
    if (conn) await conn.rollback();
    console.error('Prepare verification email error:', err);
    return res.status(500).json({ success: false, message: 'Could not prepare a verification link. Try again later.' });
  } finally {
    if (conn) conn.release();
  }

  try {
    await sendVerificationEmail(user.email, user.first_name, verificationToken);
    return res.json({ success: true, message: 'A new verification link has been sent.' });
  } catch (err) {
    console.error('Resend verification email error:', {
      code: err.code,
      responseCode: err.responseCode,
      command: err.command,
    });
    res.status(503).json({ success: false, message: 'Could not send a verification link. Check the email service configuration and try again later.' });
  }
}

/**
 * Login for all roles
 */
async function login(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }

  const { email, password } = req.body;

  try {
    const [rows] = await pool.query(
      `SELECT id, email, password_hash, role, admin_department, first_name, last_name, is_active, is_verified
       FROM users WHERE email = ?`,
      [email]
    );

    if (!rows.length) {
      await recordLoginAttempt(req, { email, outcome: 'failure', failureReason: 'account_not_found' });
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const user = rows[0];
    if (!user.is_active) {
      await recordLoginAttempt(req, { email: user.email, userId: user.id, outcome: 'failure', failureReason: 'inactive_account' });
      return res.status(403).json({ success: false, message: 'Account is deactivated. Contact administrator.' });
    }

    const match = await comparePassword(password, user.password_hash);
    if (!match) {
      await recordLoginAttempt(req, { email: user.email, userId: user.id, outcome: 'failure', failureReason: 'invalid_password' });
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }
    if (!user.is_verified) {
      await recordLoginAttempt(req, { email: user.email, userId: user.id, outcome: 'failure', failureReason: 'unverified_account' });
      if (user.role === 'student') {
        return res.status(403).json({
          success: false,
          verificationRequired: true,
          message: 'Verify your email address before signing in.',
        });
      }
      return res.status(403).json({ success: false, message: 'This account has not been verified. Contact the account administrator.' });
    }

    await pool.query(`UPDATE users SET last_login = NOW() WHERE id = ?`, [user.id]);
    await recordLoginAttempt(req, { email: user.email, userId: user.id, outcome: 'success' });

    const token = signToken({ id: user.id, role: user.role });
    res.cookie('token', token, {
      httpOnly: true,
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.json({
      success: true,
      message: 'Login successful',
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        adminDepartment: user.admin_department,
        firstName: user.first_name,
        lastName: user.last_name,
        isVerified: !!user.is_verified,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: 'Login failed' });
  }
}

async function recordRateLimitedLoginAttempt(req) {
  await recordLoginAttempt(req, {
    email: req.body && req.body.email,
    outcome: 'failure',
    failureReason: 'rate_limited',
  });
}

function logout(req, res) {
  res.clearCookie('token', {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
  });
  res.json({ success: true, message: 'Logged out successfully' });
}

/**
 * Get current authenticated user
 */
async function me(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.email, u.role, u.admin_department, u.first_name, u.last_name, u.phone, u.is_verified, u.created_at,
              s.student_number, s.faculty, s.programme, s.year_of_study,
              c.title AS counsellor_title, c.department AS counsellor_department,
              c.office_location AS counsellor_office_location, c.bio, c.specialisations,
              c.years_experience, c.is_accepting_appointments
       FROM users u
       LEFT JOIN students s ON s.user_id = u.id
       LEFT JOIN counsellors c ON c.user_id = u.id
       WHERE u.id = ?`,
      [req.user.id]
    );

    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const u = rows[0];
    const profile = {
      id: u.id,
      email: u.email,
      role: u.role,
      adminDepartment: u.admin_department,
      firstName: u.first_name,
      lastName: u.last_name,
      phone: u.phone,
      isVerified: !!u.is_verified,
      createdAt: u.created_at,
    };

    if (u.role === 'student') {
      profile.student = {
        studentNumber: u.student_number,
        faculty: u.faculty,
        programme: u.programme,
        yearOfStudy: u.year_of_study,
      };
    } else if (u.role === 'counsellor') {
      profile.counsellor = {
        title: u.counsellor_title,
        department: u.counsellor_department,
        officeLocation: u.counsellor_office_location,
        bio: u.bio,
        specialisations: u.specialisations ? JSON.parse(u.specialisations) : [],
        yearsExperience: u.years_experience,
        isAcceptingAppointments: !!u.is_accepting_appointments,
      };
    }

    res.json({ success: true, user: profile });
  } catch (err) {
    console.error('Me error:', err);
    res.status(500).json({ success: false, message: 'Failed to fetch profile' });
  }
}

module.exports = {
  register,
  registerCounsellorApplication,
  verifyEmail,
  resendVerification,
  login,
  recordRateLimitedLoginAttempt,
  logout,
  me,
};
