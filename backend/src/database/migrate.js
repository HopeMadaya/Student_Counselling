/**
 * Database migration script for UCU Tele-Counselling System
 * Run: node src/database/migrate.js
 */
const mysql = require('mysql2/promise');
const config = require('../config');

async function migrate() {
  let connection;
  try {
    // Connect without database first to create it
    connection = await mysql.createConnection({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      ssl: config.db.sslCa ? { ca: config.db.sslCa } : undefined,
      multipleStatements: true,
    });

    console.log('Connected to MySQL server');

    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${config.db.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    console.log(`Database ${config.db.database} ready`);

    await connection.changeUser({ database: config.db.database });

    // USERS
    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role ENUM('student', 'counsellor', 'admin') NOT NULL DEFAULT 'student',
        admin_department ENUM('it', 'counselling') NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        phone VARCHAR(30) NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        is_verified TINYINT(1) NOT NULL DEFAULT 0,
        verification_token VARCHAR(255) NULL,
        last_login DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_role (role),
        INDEX idx_email (email),
        INDEX idx_active (is_active)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('users table created');

    const [adminDepartmentColumn] = await connection.query("SHOW COLUMNS FROM users LIKE 'admin_department'");
    if (!adminDepartmentColumn.length) {
      await connection.query("ALTER TABLE users ADD COLUMN admin_department ENUM('it', 'counselling') NULL AFTER role");
    }

    await connection.query(`
      CREATE TABLE IF NOT EXISTS email_verification_codes (
        user_id INT UNSIGNED PRIMARY KEY,
        code_hash CHAR(64) NOT NULL,
        expires_at DATETIME NOT NULL,
        attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
        requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_email_verification_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        INDEX idx_email_verification_expiry (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('email_verification_codes table created');

    // STUDENTS (profile extension)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS students (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL UNIQUE,
        student_number VARCHAR(50) NOT NULL UNIQUE,
        faculty VARCHAR(150) NULL,
        programme VARCHAR(150) NULL,
        year_of_study TINYINT UNSIGNED NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_students_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        INDEX idx_student_number (student_number)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('students table created');

    const [studentNumberColumn] = await connection.query("SHOW COLUMNS FROM students LIKE 'student_number'");
    if (studentNumberColumn.length && studentNumberColumn[0].Null === 'NO') {
      await connection.query('ALTER TABLE students MODIFY COLUMN student_number VARCHAR(50) NULL');
    }

    // COUNSELLORS (profile extension)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS counsellors (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL UNIQUE,
        counsellor_code VARCHAR(40) NULL,
        worker_id VARCHAR(180) NULL,
        title VARCHAR(100) NULL,
        department VARCHAR(150) NULL,
        office_location VARCHAR(180) NULL,
        bio TEXT NULL,
        specialisations JSON NULL,
        years_experience TINYINT UNSIGNED NULL,
        is_accepting_appointments TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_counsellors_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE KEY uq_counsellors_code (counsellor_code),
        UNIQUE KEY uq_counsellors_worker_id (worker_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('counsellors table created');

    await connection.query(`
      CREATE TABLE IF NOT EXISTS counsellor_applications (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        password_hash VARCHAR(255) NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        department VARCHAR(150) NOT NULL,
        specialisations JSON NOT NULL,
        status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
        reviewed_by_user_id INT UNSIGNED NULL,
        user_id INT UNSIGNED NULL,
        reviewed_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_counsellor_application_reviewer FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_counsellor_application_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        INDEX idx_counsellor_application_status (status, created_at),
        INDEX idx_counsellor_application_email (email)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('counsellor_applications table created');

    const [counsellorCodeColumn] = await connection.query("SHOW COLUMNS FROM counsellors LIKE 'counsellor_code'");
    if (!counsellorCodeColumn.length) {
      await connection.query('ALTER TABLE counsellors ADD COLUMN counsellor_code VARCHAR(40) NULL');
    }
    const [workerIdColumn] = await connection.query("SHOW COLUMNS FROM counsellors LIKE 'worker_id'");
    if (!workerIdColumn.length) {
      await connection.query('ALTER TABLE counsellors ADD COLUMN worker_id VARCHAR(180) NULL');
    }
    const [counsellorCodeIndex] = await connection.query("SHOW INDEX FROM counsellors WHERE Key_name = 'uq_counsellors_code'");
    if (!counsellorCodeIndex.length) {
      await connection.query('ALTER TABLE counsellors ADD UNIQUE KEY uq_counsellors_code (counsellor_code)');
    }
    const [workerIdIndex] = await connection.query("SHOW INDEX FROM counsellors WHERE Key_name = 'uq_counsellors_worker_id'");
    if (!workerIdIndex.length) {
      await connection.query('ALTER TABLE counsellors ADD UNIQUE KEY uq_counsellors_worker_id (worker_id)');
    }

    const [departmentColumn] = await connection.query("SHOW COLUMNS FROM counsellors LIKE 'department'");
    if (!departmentColumn.length) {
      await connection.query('ALTER TABLE counsellors ADD COLUMN department VARCHAR(150) NULL');
    }
    const [locationColumn] = await connection.query("SHOW COLUMNS FROM counsellors LIKE 'office_location'");
    if (!locationColumn.length) {
      await connection.query('ALTER TABLE counsellors ADD COLUMN office_location VARCHAR(180) NULL');
    }

    // AVAILABILITY SLOTS
    await connection.query(`
      CREATE TABLE IF NOT EXISTS availability_slots (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        counsellor_id INT UNSIGNED NOT NULL,
        start_time DATETIME NOT NULL,
        end_time DATETIME NOT NULL,
        status ENUM('available', 'booked', 'blocked') NOT NULL DEFAULT 'available',
        notes VARCHAR(255) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_slots_counsellor FOREIGN KEY (counsellor_id) REFERENCES counsellors(id) ON DELETE CASCADE,
        INDEX idx_counsellor_time (counsellor_id, start_time),
        INDEX idx_status (status),
        INDEX idx_start_time (start_time)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('availability_slots table created');

    // APPOINTMENTS
    await connection.query(`
      CREATE TABLE IF NOT EXISTS appointments (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        student_id INT UNSIGNED NOT NULL,
        counsellor_id INT UNSIGNED NOT NULL,
        slot_id INT UNSIGNED NOT NULL,
        status ENUM('pending', 'confirmed', 'rescheduled', 'cancelled', 'completed', 'declined') NOT NULL DEFAULT 'pending',
        reason_category VARCHAR(100) NULL,
        student_notes VARCHAR(500) NULL,
        cancellation_reason VARCHAR(500) NULL,
        rescheduled_from INT UNSIGNED NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_appt_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
        CONSTRAINT fk_appt_counsellor FOREIGN KEY (counsellor_id) REFERENCES counsellors(id) ON DELETE CASCADE,
        CONSTRAINT fk_appt_slot FOREIGN KEY (slot_id) REFERENCES availability_slots(id) ON DELETE RESTRICT,
        CONSTRAINT fk_appt_rescheduled FOREIGN KEY (rescheduled_from) REFERENCES appointments(id) ON DELETE SET NULL,
        INDEX idx_student (student_id),
        INDEX idx_counsellor (counsellor_id),
        INDEX idx_status (status),
        INDEX idx_slot (slot_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('appointments table created');

    // COUNSELLING SESSIONS (WebRTC metadata)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS counselling_sessions (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        appointment_id INT UNSIGNED NOT NULL UNIQUE,
        room_id VARCHAR(100) NOT NULL,
        started_at DATETIME NULL,
        ended_at DATETIME NULL,
        duration_seconds INT UNSIGNED NULL,
        ended_by ENUM('student', 'counsellor', 'system') NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_session_appt FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE,
        INDEX idx_room (room_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('counselling_sessions table created');

    // EMAIL NOTIFICATIONS LOG
    await connection.query(`
      CREATE TABLE IF NOT EXISTS email_logs (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        recipient_email VARCHAR(255) NOT NULL,
        subject VARCHAR(255) NOT NULL,
        template VARCHAR(100) NULL,
        status ENUM('sent', 'failed', 'queued') NOT NULL DEFAULT 'queued',
        error_message TEXT NULL,
        related_type VARCHAR(50) NULL,
        related_id INT UNSIGNED NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_recipient (recipient_email),
        INDEX idx_related (related_type, related_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('email_logs table created');

    await connection.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        title VARCHAR(160) NOT NULL,
        message VARCHAR(500) NOT NULL,
        type VARCHAR(40) NOT NULL DEFAULT 'update',
        read_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        INDEX idx_notifications_user_created (user_id, created_at),
        INDEX idx_notifications_user_read (user_id, read_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('notifications table created');

    await connection.query(`
      CREATE TABLE IF NOT EXISTS appointment_change_requests (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        appointment_id INT UNSIGNED NOT NULL,
        requested_by_user_id INT UNSIGNED NOT NULL,
        proposed_slot_id INT UNSIGNED NOT NULL,
        reason VARCHAR(500) NULL,
        status ENUM('pending', 'approved', 'declined', 'cancelled') NOT NULL DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_change_appointment FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE,
        CONSTRAINT fk_change_user FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_change_slot FOREIGN KEY (proposed_slot_id) REFERENCES availability_slots(id) ON DELETE RESTRICT,
        INDEX idx_change_appointment_status (appointment_id, status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('appointment_change_requests table created');

    // AUDIT LOGS
    await connection.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NULL,
        action VARCHAR(100) NOT NULL,
        entity_type VARCHAR(50) NULL,
        entity_id INT UNSIGNED NULL,
        details JSON NULL,
        ip_address VARCHAR(45) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        INDEX idx_action (action),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('audit_logs table created');

    const [auditIpColumn] = await connection.query("SHOW COLUMNS FROM audit_logs LIKE 'ip_address'");
    if (!auditIpColumn.length) {
      await connection.query('ALTER TABLE audit_logs ADD COLUMN ip_address VARCHAR(45) NULL AFTER details');
    }

    await connection.query(`
      CREATE TABLE IF NOT EXISTS login_attempts (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NULL,
        email VARCHAR(255) NULL,
        source_ip VARCHAR(45) NULL,
        user_agent VARCHAR(255) NULL,
        outcome ENUM('success', 'failure') NOT NULL,
        failure_reason VARCHAR(60) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_login_attempt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        INDEX idx_login_attempt_created (created_at),
        INDEX idx_login_attempt_ip_created (source_ip, created_at),
        INDEX idx_login_attempt_email_created (email, created_at),
        INDEX idx_login_attempt_outcome_created (outcome, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('login_attempts table created');

    await connection.query(
      `UPDATE users SET admin_department = 'it'
       WHERE email = 'admin@ucu.ac.ug' AND role = 'admin'`
    );

    // FEEDBACK (optional, non-sensitive)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS feedback (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        appointment_id INT UNSIGNED NULL,
        rating TINYINT UNSIGNED NULL CHECK (rating BETWEEN 1 AND 5),
        comment VARCHAR(1000) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_feedback_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_feedback_appt FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    console.log('feedback table created');

    await connection.query(`
      ALTER TABLE appointments
      MODIFY COLUMN status ENUM('pending', 'confirmed', 'rescheduled', 'cancelled', 'completed', 'declined')
      NOT NULL DEFAULT 'pending'
    `);

    console.log('\\n✅ Migration completed successfully');
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    if (connection) await connection.end();
  }
}

migrate();
