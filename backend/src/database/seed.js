/**
 * Seed script - creates sample Admin, Counsellor and Student accounts
 * Run after migrate: node src/database/seed.js
 * Default passwords: Admin123!, Counsellor123!, Student123!
 */
const bcrypt = require('bcryptjs');
const pool = require('./connection');

async function seed() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const passwordHash = await bcrypt.hash('Admin123!', 12);
    const counsellorHash = await bcrypt.hash('Counsellor123!', 12);
    const studentHash = await bcrypt.hash('Student123!', 12);

    // Admin
    const [adminResult] = await conn.query(
      `INSERT INTO users (email, password_hash, role, admin_department, first_name, last_name, is_active, is_verified)
       VALUES (?, ?, 'admin', 'it', 'System', 'Administrator', 1, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash),
         admin_department = IF(role = 'admin', 'it', admin_department)`,
      ['admin@ucu.ac.ug', passwordHash]
    );
    console.log('Admin user ready (admin@ucu.ac.ug / Admin123!)');

    // Counsellor 1
    const [c1] = await conn.query(
      `INSERT INTO users (email, password_hash, role, first_name, last_name, phone, is_active, is_verified)
       VALUES (?, ?, 'counsellor', 'Grace', 'Nakato', '+256700000001', 1, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)`,
      ['grace.nakato@ucu.ac.ug', counsellorHash]
    );
    let counsellorUserId = c1.insertId;
    if (!counsellorUserId) {
      const [rows] = await conn.query(`SELECT id FROM users WHERE email = ?`, ['grace.nakato@ucu.ac.ug']);
      counsellorUserId = rows[0].id;
    }
    await conn.query(
      `INSERT INTO counsellors (user_id, counsellor_code, worker_id, title, department, office_location, bio, specialisations, years_experience, is_accepting_appointments)
       VALUES (?, 'C123/052', 'C123@counsellor.ucu.ac.ug', 'Senior Counsellor', 'Student Counselling', NULL, 'Experienced in academic stress and student wellbeing.', ?, 8, 1)
       ON DUPLICATE KEY UPDATE counsellor_code = VALUES(counsellor_code), worker_id = VALUES(worker_id), title = VALUES(title)`,
      [counsellorUserId, JSON.stringify(['Academic Stress', 'Exam Anxiety', 'Career Guidance'])]
    );
    console.log('Counsellor Grace Nakato ready');

    // Counsellor 2
    const [c2] = await conn.query(
      `INSERT INTO users (email, password_hash, role, first_name, last_name, phone, is_active, is_verified)
       VALUES (?, ?, 'counsellor', 'David', 'Okello', '+256700000002', 1, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)`,
      ['david.okello@ucu.ac.ug', counsellorHash]
    );
    let c2Id = c2.insertId;
    if (!c2Id) {
      const [rows] = await conn.query(`SELECT id FROM users WHERE email = ?`, ['david.okello@ucu.ac.ug']);
      c2Id = rows[0].id;
    }
    await conn.query(
      `INSERT INTO counsellors (user_id, counsellor_code, worker_id, title, department, office_location, bio, specialisations, years_experience, is_accepting_appointments)
       VALUES (?, 'C124/052', 'C124@counsellor.ucu.ac.ug', 'Counsellor', 'Student Counselling', NULL, 'Supports students with personal and spiritual concerns.', ?, 5, 1)
       ON DUPLICATE KEY UPDATE counsellor_code = VALUES(counsellor_code), worker_id = VALUES(worker_id), title = VALUES(title)`,
      [c2Id, JSON.stringify(['Personal Issues', 'Spiritual Guidance', 'Relationship Issues'])]
    );
    console.log('Counsellor David Okello ready');

    const sampleSpecialisations = [
      ['Academic Stress', 'Exam Anxiety'],
      ['Personal Issues', 'Relationships'],
      ['Career Guidance', 'Academic Stress'],
      ['Spiritual Guidance', 'Personal Issues'],
    ];
    for (let number = 125; number <= 142; number++) {
      const code = `C${number}`;
      const workerId = `${code}@counsellor.ucu.ac.ug`;
      const [sampleUser] = await conn.query(
        `INSERT INTO users (email, password_hash, role, first_name, last_name, is_active, is_verified)
         VALUES (?, ?, 'counsellor', 'Sample', ?, 1, 0)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
        [workerId, counsellorHash, `Counsellor ${number - 124}`]
      );
      let sampleUserId = sampleUser.insertId;
      if (!sampleUserId) {
        const [rows] = await conn.query('SELECT id FROM users WHERE email = ?', [workerId]);
        sampleUserId = rows[0].id;
      }
      await conn.query(
        `INSERT INTO counsellors (user_id, counsellor_code, worker_id, title, department, specialisations, years_experience, is_accepting_appointments)
         VALUES (?, ?, ?, 'Counsellor', 'Student Counselling', ?, 1, 1)
         ON DUPLICATE KEY UPDATE counsellor_code = VALUES(counsellor_code), worker_id = VALUES(worker_id)`,
        [sampleUserId, `${code}/052`, workerId, JSON.stringify(sampleSpecialisations[(number - 125) % sampleSpecialisations.length])]
      );
    }
    console.log('18 dummy counsellor identity records ready (C125/052-C142/052)');

    // Student
    const [s1] = await conn.query(
      `INSERT INTO users (email, password_hash, role, first_name, last_name, phone, is_active, is_verified)
       VALUES (?, ?, 'student', 'John', 'Mugisha', '+256700000010', 1, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)`,
      ['john.mugisha@student.ucu.ac.ug', studentHash]
    );
    let studentUserId = s1.insertId;
    if (!studentUserId) {
      const [rows] = await conn.query(`SELECT id FROM users WHERE email = ?`, ['john.mugisha@student.ucu.ac.ug']);
      studentUserId = rows[0].id;
    }
    await conn.query(
      `INSERT INTO students (user_id, student_number, faculty, programme, year_of_study)
       VALUES (?, 'UCU/2023/001', 'Faculty of Science & Technology', 'BSc Computer Science', 2)
       ON DUPLICATE KEY UPDATE student_number = VALUES(student_number)`,
      [studentUserId]
    );
    console.log('Student John Mugisha ready (john.mugisha@student.ucu.ac.ug / Student123!)');

    // Sample availability slots for next 7 days (for first counsellor)
    const [counsRows] = await conn.query(`SELECT id FROM counsellors ORDER BY id`);

    const now = new Date();
    for (const counsellor of counsRows) {
      for (let d = 1; d <= 5; d++) {
        const day = new Date(now);
        day.setDate(day.getDate() + d);
        day.setHours(9, 0, 0, 0);
        for (let h = 0; h < 4; h++) {
          const start = new Date(day);
          start.setHours(9 + h * 2, 0, 0, 0);
          const end = new Date(start);
          end.setHours(start.getHours() + 1);
          const startTime = start.toISOString().slice(0, 19).replace('T', ' ');
          const endTime = end.toISOString().slice(0, 19).replace('T', ' ');
          const [existingSlots] = await conn.query(
            `SELECT id FROM availability_slots
             WHERE counsellor_id = ? AND start_time = ? AND end_time = ? LIMIT 1`,
            [counsellor.id, startTime, endTime]
          );
          if (!existingSlots.length) {
            await conn.query(
              `INSERT INTO availability_slots (counsellor_id, start_time, end_time, status)
               VALUES (?, ?, ?, 'available')`,
              [counsellor.id, startTime, endTime]
            );
          }
        }
      }
    }
    console.log('Sample availability slots created');

    await conn.commit();
    console.log('\\n✅ Seed completed successfully');
  } catch (err) {
    await conn.rollback();
    console.error('Seed failed:', err.message);
    process.exit(1);
  } finally {
    conn.release();
    process.exit(0);
  }
}

seed();
