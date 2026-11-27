const express = require('express');
const { body } = require('express-validator');
const { authenticate, authorize, authorizeAdminDepartment } = require('../middleware/auth');
const controller = require('../controllers/workspaceController');

const router = express.Router();

router.use(authenticate);
router.get('/counsellors', authorize('student', 'admin'), controller.getCounsellors);
router.get('/slots', authorize('student', 'counsellor', 'admin'), controller.getAvailableSlots);
router.get('/appointments', controller.getAppointments);
router.post('/appointments', authorize('student'), controller.createAppointment);
router.patch('/appointments/:id', controller.updateAppointment);
router.post('/appointments/:id/reschedule', authorize('student', 'counsellor'), controller.requestReschedule);
router.patch('/appointments/:id/reschedule/:changeId', controller.reviewReschedule);
router.post('/appointments/:id/session', authorize('student', 'counsellor'), controller.createSession);
router.patch('/sessions/:sessionId/end', authorize('student', 'counsellor'), controller.endSession);
router.get('/profile', authorize('counsellor'), controller.getCounsellorProfile);
router.patch('/profile', authorize('counsellor'), controller.updateCounsellorProfile);
router.get('/availability', authorize('counsellor'), controller.getAvailability);
router.post('/availability', authorize('counsellor'), controller.createAvailability);
router.patch('/availability/:id', authorize('counsellor'), controller.updateAvailability);
router.get('/notifications', controller.getNotifications);
router.patch('/notifications/:id/read', controller.markNotificationRead);
router.get('/admin/summary', authorize('admin'), authorizeAdminDepartment('it'), controller.getAdminSummary);
router.get('/admin/system-health', authorize('admin'), authorizeAdminDepartment('it'), controller.getAdminSystemHealth);
router.get('/admin/login-attempts', authorize('admin'), authorizeAdminDepartment('it'), controller.getAdminLoginAttempts);
router.get('/admin/security-analytics', authorize('admin'), authorizeAdminDepartment('it'), controller.getAdminSecurityAnalytics);
router.get('/admin/analytics', authorize('admin'), authorizeAdminDepartment('it'), controller.getAdminAnalytics);
router.get('/admin/audit', authorize('admin'), authorizeAdminDepartment('it'), controller.getAuditLogs);
router.get('/admin/appointment-details', authorize('admin'), authorizeAdminDepartment('it', 'counselling'), controller.getAdminAppointmentDetails);
router.get('/admin/users', authorize('admin'), controller.getUsers);
router.post(
  '/admin/users',
  authorize('admin'),
  authorizeAdminDepartment('it'),
  [
    body('email').isEmail().withMessage('Valid email required').bail().normalizeEmail(),
    body('firstName').trim().notEmpty().withMessage('First name required').isLength({ max: 100 }),
    body('lastName').trim().notEmpty().withMessage('Last name required').isLength({ max: 100 }),
    body('password').isLength({ min: 8, max: 72 }).withMessage('Password must be 8-72 characters'),
    body('adminDepartment').isIn(['it', 'counselling']).withMessage('Choose IT or Counselling'),
  ],
  controller.createAdminUser
);
router.get('/admin/counsellor-analytics', authorize('admin'), authorizeAdminDepartment('counselling'), controller.getCounsellorAnalytics);
router.get('/admin/counsellor-activity', authorize('admin'), authorizeAdminDepartment('counselling'), controller.getCounsellorActivityDetails);
router.get('/admin/counsellor-applications', authorize('admin'), authorizeAdminDepartment('counselling'), controller.getCounsellorApplications);
router.patch('/admin/counsellor-applications/:id', authorize('admin'), authorizeAdminDepartment('counselling'), controller.reviewCounsellorApplication);
router.get('/admin/counsellors', authorize('admin'), authorizeAdminDepartment('counselling'), controller.getCounsellorProfiles);
router.get('/admin/counsellor-schedule', authorize('admin'), authorizeAdminDepartment('counselling'), controller.getCounsellorSchedule);
router.patch('/admin/users/:id', authorize('admin'), controller.updateUser);

module.exports = router;