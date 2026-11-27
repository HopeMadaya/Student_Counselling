const express = require('express');
const { body } = require('express-validator');
const rateLimit = require('express-rate-limit');
const authController = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: async (req, res) => {
    try {
      await authController.recordRateLimitedLoginAttempt(req);
    } catch (err) {
      console.error('Record rate-limited login attempt error:', err);
      return res.status(503).json({ success: false, message: 'Could not record this login attempt. Try again later.' });
    }
    return res.status(429).json({ success: false, message: 'Too many login attempts. Please try again later.' });
  },
});

const registrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { success: false, message: 'Too many registration attempts. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const verificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, message: 'Too many verification attempts. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

router.post(
  '/register',
  registrationLimiter,
  [
    body('role').equals('student').withMessage('Only student self-registration is available'),
    body('email')
      .isEmail().withMessage('Valid email required')
      .bail()
      .normalizeEmail(),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('firstName').trim().notEmpty().withMessage('First name required'),
    body('lastName').trim().notEmpty().withMessage('Last name required'),
  ],
  authController.register
);

router.post(
  '/counsellor-applications',
  registrationLimiter,
  [
    body('email').isEmail().withMessage('Valid email required').bail().normalizeEmail(),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('firstName').trim().notEmpty().withMessage('First name required').isLength({ max: 100 }),
    body('lastName').trim().notEmpty().withMessage('Last name required').isLength({ max: 100 }),
    body('department').trim().notEmpty().withMessage('Department required').isLength({ max: 150 }),
    body('jobSpecialisation').trim().notEmpty().withMessage('Job specialisation required').isLength({ max: 80 }),
  ],
  authController.registerCounsellorApplication
);

router.post(
  '/verify-email',
  verificationLimiter,
  [
    body('token').matches(/^[a-f0-9]{64}$/i).withMessage('Invalid verification link'),
  ],
  authController.verifyEmail
);

router.post(
  '/verification/resend',
  verificationLimiter,
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  authController.resendVerification
);

router.post(
  '/login',
  loginLimiter,
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  authController.login
);

router.post('/logout', authController.logout);
router.get('/me', authenticate, authController.me);

module.exports = router;
