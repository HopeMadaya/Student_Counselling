const { verifyToken } = require('../utils/jwt');
const pool = require('../database/connection');

/**
 * Authenticates JWT from HttpOnly cookie (preferred) or Authorization header.
 * Attaches req.user with the active account and admin department.
 */
async function authenticate(req, res, next) {
  try {
    let token = req.cookies?.token;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }
    if (!token) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const decoded = verifyToken(token);
    const [rows] = await pool.query(
      `SELECT id, email, role, admin_department, first_name, last_name, is_active, is_verified
       FROM users WHERE id = ?`,
      [decoded.id]
    );

    if (!rows.length || !rows[0].is_active) {
      return res.status(401).json({ success: false, message: 'Invalid or inactive account' });
    }

    req.user = {
      id: rows[0].id,
      email: rows[0].email,
      role: rows[0].role,
      adminDepartment: rows[0].admin_department,
      firstName: rows[0].first_name,
      lastName: rows[0].last_name,
      isVerified: !!rows[0].is_verified,
    };
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token' });
  }
}

/**
 * Role-based access control. Usage: authorize('admin'), authorize('counsellor', 'admin')
 */
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Insufficient permissions' });
    }
    next();
  };
}

function authorizeAdminDepartment(...departments) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Insufficient permissions' });
    }
    if (req.user.adminDepartment == null || departments.includes(req.user.adminDepartment)) {
      return next();
    }
    return res.status(403).json({ success: false, message: 'Insufficient admin department permissions' });
  };
}

module.exports = { authenticate, authorize, authorizeAdminDepartment };
