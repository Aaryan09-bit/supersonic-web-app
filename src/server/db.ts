import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword } from './auth.ts';
import { evaluateExamAttempt } from '../utils/examEngine.ts';
import type { OptionKey } from '../types.ts';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'supersonic.db');
export const sqlite = new Database(dbPath);

sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');

// Initialize all 14+ relational tables
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'teacher', 'student')),
    full_name TEXT NOT NULL,
    email TEXT DEFAULT '',
    mobile TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    teacher_code TEXT NOT NULL UNIQUE,
    department TEXT NOT NULL DEFAULT 'Computer Science',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    student_code TEXT NOT NULL UNIQUE,
    course TEXT NOT NULL DEFAULT 'DCA',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS teacher_student_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
    assigned_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL UNIQUE,
    description TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS question_banks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    file_name TEXT,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bank_id INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    chapter TEXT NOT NULL DEFAULT 'General',
    topic TEXT NOT NULL DEFAULT 'Fundamentals',
    difficulty TEXT NOT NULL DEFAULT 'medium' CHECK(difficulty IN ('easy', 'medium', 'hard')),
    question_number INTEGER,
    question_text TEXT NOT NULL,
    correct_option TEXT CHECK(correct_option IN ('A', 'B', 'C', 'D') OR correct_option IS NULL),
    explanation TEXT NOT NULL DEFAULT '',
    is_published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS question_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    option_key TEXT NOT NULL CHECK(option_key IN ('A', 'B', 'C', 'D')),
    option_text TEXT NOT NULL,
    UNIQUE(question_id, option_key)
  );

  CREATE TABLE IF NOT EXISTS examinations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    duration_minutes INTEGER NOT NULL DEFAULT 30,
    marks_per_question REAL NOT NULL DEFAULT 1,
    total_marks REAL NOT NULL DEFAULT 0,
    negative_marking REAL NOT NULL DEFAULT 0,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    assignment_type TEXT NOT NULL DEFAULT 'all' CHECK(assignment_type IN ('all', 'course', 'selected')),
    target_course TEXT,
    is_published INTEGER NOT NULL DEFAULT 0,
    allow_answer_review INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS examination_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    question_order INTEGER NOT NULL DEFAULT 1,
    UNIQUE(examination_id, question_id)
  );

  CREATE TABLE IF NOT EXISTS examination_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    UNIQUE(examination_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS student_examinations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress', 'submitted')),
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    submitted_at TEXT,
    time_taken_seconds INTEGER NOT NULL DEFAULT 0,
    UNIQUE(examination_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS student_answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_examination_id INTEGER NOT NULL REFERENCES student_examinations(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    selected_option TEXT CHECK(selected_option IN ('A', 'B', 'C', 'D') OR selected_option IS NULL),
    is_marked_for_review INTEGER NOT NULL DEFAULT 0,
    is_correct INTEGER,
    marks_awarded REAL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(student_examination_id, question_id)
  );

  CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_examination_id INTEGER NOT NULL UNIQUE REFERENCES student_examinations(id) ON DELETE CASCADE,
    examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    total_questions INTEGER NOT NULL,
    correct_count INTEGER NOT NULL,
    incorrect_count INTEGER NOT NULL,
    skipped_count INTEGER NOT NULL,
    marks_obtained REAL NOT NULL,
    total_marks REAL NOT NULL,
    percentage REAL NOT NULL,
    accuracy REAL NOT NULL,
    time_taken_seconds INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS teacher_remarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    remark TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'system',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS password_reset_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username_or_code TEXT NOT NULL,
    role TEXT NOT NULL,
    full_name TEXT,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'resolved')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_questions_subject ON questions(subject_id);
  CREATE INDEX IF NOT EXISTS idx_questions_bank ON questions(bank_id);
  CREATE INDEX IF NOT EXISTS idx_results_student ON results(student_id);
  CREATE INDEX IF NOT EXISTS idx_results_exam ON results(examination_id);
  CREATE INDEX IF NOT EXISTS idx_tsa_teacher ON teacher_student_assignments(teacher_id);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
`);

export function getSetting(key: string, defaultValue = ''): string {
  const row = sqlite
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row ? row.value : defaultValue;
}

export function setSetting(key: string, value: string): void {
  sqlite
    .prepare(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .run(key, value);
}

export function logActivity(
  actorUserId: number | null,
  actorName: string,
  actorRole: string,
  action: string,
  details = ''
) {
  sqlite
    .prepare(
      'INSERT INTO activity_logs (actor_user_id, actor_name, actor_role, action, details) VALUES (?, ?, ?, ?, ?)'
    )
    .run(actorUserId, actorName, actorRole, action, details);
}

function seedDatabaseIfEmpty() {
  const userCount = (
    sqlite.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }
  ).c;
  if (userCount > 0) return;

  const tx = sqlite.transaction(() => {
    // Settings defaults
    setSetting('leaderboard_enabled', 'true');
    setSetting('institute_name', 'SUPER SONIC COMPUTERS EDUCATION');
    setSetting('admin_claimed', process.env.ADMIN_PASSWORD ? 'true' : 'false');

    // 1. Seed Admin user (unclaimed until first-run setup unless ADMIN_PASSWORD env var is set)
    const initialAdminHash = process.env.ADMIN_PASSWORD
      ? hashPassword(process.env.ADMIN_PASSWORD)
      : 'UNCLAIMED';
    const adminRes = sqlite
      .prepare(
        `INSERT INTO users (username, password_hash, role, full_name, email, mobile)
         VALUES (?, ?, 'admin', ?, ?, ?)`
      )
      .run(
        'admin',
        initialAdminHash,
        'Institute Administrator',
        'aghanghas08@gmail.com',
        '+91 98100 00001'
      );
    const adminUserId = Number(adminRes.lastInsertRowid);

    // 2. Seed Subjects
    const subjectSeeds = [
      ['Computer Fundamentals', 'CF-101', 'Hardware, OS, Memory Architecture & Binary Systems'],
      ['MS Office & Excel', 'MSO-102', 'Word Processing, Formulas, Pivot Tables & Presentations'],
      ['Python & C Programming', 'PRG-201', 'Algorithms, Data Structures, OOP & Problem Solving'],
      ['Web Development', 'WEB-202', 'HTML5, CSS3, JavaScript, Responsive UI & APIs'],
      ['Tally Prime & GST', 'TAL-105', 'Accounting Vouchers, Inventory, GST Returns & Payroll'],
      ['Networking & Security', 'NET-301', 'TCP/IP, OSI Model, Firewalls & Cyber Hygiene'],
    ];
    const insertSub = sqlite.prepare(
      'INSERT INTO subjects (name, code, description) VALUES (?, ?, ?)'
    );
    const subjectIds: Record<string, number> = {};
    for (const [name, code, desc] of subjectSeeds) {
      const r = insertSub.run(name, code, desc);
      subjectIds[name] = Number(r.lastInsertRowid);
    }

    // 3. Seed Teachers (demo passwords hashed with scrypt)
    const teacherPassHash = hashPassword('Teacher@123');
    const teacherSeeds = [
      {
        username: 'TCH-1001',
        code: 'TCH-1001',
        fullName: 'Prof. Rajesh Sharma',
        email: 'rajesh.sharma@supersonic.edu',
        mobile: '+91 98210 44101',
        dept: 'Programming & Web Systems',
      },
      {
        username: 'TCH-1002',
        code: 'TCH-1002',
        fullName: 'Ms. Priya Verma',
        email: 'priya.verma@supersonic.edu',
        mobile: '+91 98210 44102',
        dept: 'Office Automation & Tally',
      },
    ];
    const teacherIds: number[] = [];
    for (const t of teacherSeeds) {
      const u = sqlite
        .prepare(
          `INSERT INTO users (username, password_hash, role, full_name, email, mobile)
           VALUES (?, ?, 'teacher', ?, ?, ?)`
        )
        .run(t.username, teacherPassHash, t.fullName, t.email, t.mobile);
      const tr = sqlite
        .prepare(
          `INSERT INTO teachers (user_id, teacher_code, department) VALUES (?, ?, ?)`
        )
        .run(Number(u.lastInsertRowid), t.code, t.dept);
      teacherIds.push(Number(tr.lastInsertRowid));
    }

    // 4. Seed Students (6 students split across the 2 teachers)
    const studentPassHash = hashPassword('Student@123');
    const studentSeeds = [
      {
        code: 'SSC-2026-001',
        fullName: 'Aarav Patel',
        course: 'ADCA',
        email: 'aarav.patel@student.supersonic.edu',
        mobile: '+91 98711 20001',
        teacherIdx: 0,
      },
      {
        code: 'SSC-2026-002',
        fullName: 'Ananya Deshmukh',
        course: 'Python & Data Science',
        email: 'ananya.d@student.supersonic.edu',
        mobile: '+91 98711 20002',
        teacherIdx: 0,
      },
      {
        code: 'SSC-2026-003',
        fullName: 'Rohan Malhotra',
        course: 'Full-Stack Web Dev',
        email: 'rohan.m@student.supersonic.edu',
        mobile: '+91 98711 20003',
        teacherIdx: 0,
      },
      {
        code: 'SSC-2026-004',
        fullName: 'Sneha Kulkarni',
        course: 'DCA',
        email: 'sneha.k@student.supersonic.edu',
        mobile: '+91 98711 20004',
        teacherIdx: 1,
      },
      {
        code: 'SSC-2026-005',
        fullName: 'Vikram Singh',
        course: 'Tally Prime & GST',
        email: 'vikram.s@student.supersonic.edu',
        mobile: '+91 98711 20005',
        teacherIdx: 1,
      },
      {
        code: 'SSC-2026-006',
        fullName: 'Meera Nair',
        course: 'ADCA',
        email: 'meera.nair@student.supersonic.edu',
        mobile: '+91 98711 20006',
        teacherIdx: 1,
      },
    ];
    const studentIds: number[] = [];
    const studentUserIds: number[] = [];
    for (const s of studentSeeds) {
      const u = sqlite
        .prepare(
          `INSERT INTO users (username, password_hash, role, full_name, email, mobile)
           VALUES (?, ?, 'student', ?, ?, ?)`
        )
        .run(s.code, studentPassHash, s.fullName, s.email, s.mobile);
      const uId = Number(u.lastInsertRowid);
      studentUserIds.push(uId);
      const sr = sqlite
        .prepare(
          `INSERT INTO students (user_id, student_code, course) VALUES (?, ?, ?)`
        )
        .run(uId, s.code, s.course);
      const sId = Number(sr.lastInsertRowid);
      studentIds.push(sId);
      sqlite
        .prepare(
          `INSERT INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
        )
        .run(teacherIds[s.teacherIdx], sId);
    }

    // 5. Seed Question Banks & Questions
    const bank1 = Number(
      sqlite
        .prepare(
          `INSERT INTO question_banks (title, file_name, subject_id, uploaded_by)
           VALUES (?, ?, ?, ?)`
        )
        .run(
          'Computer Fundamentals & MS Office Question Set 2026',
          'SSC_Fundamentals_2026.pdf',
          subjectIds['Computer Fundamentals'],
          adminUserId
        ).lastInsertRowid
    );
    const bank2 = Number(
      sqlite
        .prepare(
          `INSERT INTO question_banks (title, file_name, subject_id, uploaded_by)
           VALUES (?, ?, ?, ?)`
        )
        .run(
          'Python, Web & Networking Mastery Bank',
          'SSC_Programming_Web_2026.pdf',
          subjectIds['Python & C Programming'],
          adminUserId
        ).lastInsertRowid
    );

    interface SeedQ {
      bankId: number;
      subject: string;
      chapter: string;
      topic: string;
      difficulty: 'easy' | 'medium' | 'hard';
      num: number;
      text: string;
      options: [string, string, string, string];
      correct: OptionKey;
      explanation: string;
    }

    const qSeeds: SeedQ[] = [
      // Bank 1: Fundamentals & MS Office (10 questions)
      {
        bankId: bank1,
        subject: 'Computer Fundamentals',
        chapter: 'Chapter 1: Architecture',
        topic: 'CPU & Memory',
        difficulty: 'easy',
        num: 1,
        text: 'Which memory is volatile and loses its stored contents immediately when power is turned off?',
        options: ['ROM', 'RAM', 'SSD', 'Flash Memory'],
        correct: 'B',
        explanation: 'RAM (Random Access Memory) is volatile primary memory requiring continuous power to retain data.',
      },
      {
        bankId: bank1,
        subject: 'Computer Fundamentals',
        chapter: 'Chapter 1: Architecture',
        topic: 'CPU & Memory',
        difficulty: 'easy',
        num: 2,
        text: 'What does ALU stand for inside a Central Processing Unit?',
        options: [
          'Arithmetic Logic Unit',
          'Application Layer Utility',
          'Automated Logic Update',
          'Address Lookup Unit',
        ],
        correct: 'A',
        explanation: 'The Arithmetic Logic Unit performs arithmetic calculations and bitwise/logical operations inside the CPU.',
      },
      {
        bankId: bank1,
        subject: 'Computer Fundamentals',
        chapter: 'Chapter 2: Number Systems',
        topic: 'Binary Conversion',
        difficulty: 'medium',
        num: 3,
        text: 'What is the decimal equivalent of the binary number 10110?',
        options: ['18', '20', '22', '26'],
        correct: 'C',
        explanation: '1×16 + 0×8 + 1×4 + 1×2 + 0×1 = 16 + 4 + 2 = 22.',
      },
      {
        bankId: bank1,
        subject: 'Computer Fundamentals',
        chapter: 'Chapter 3: Operating Systems',
        topic: 'OS Concepts',
        difficulty: 'medium',
        num: 4,
        text: 'Which component of an operating system directly manages hardware resources and process scheduling?',
        options: ['Shell', 'Kernel', 'Compiler', 'File Explorer'],
        correct: 'B',
        explanation: 'The kernel is the core part of an OS managing CPU scheduling, memory allocation, and hardware I/O.',
      },
      {
        bankId: bank1,
        subject: 'Computer Fundamentals',
        chapter: 'Chapter 1: Architecture',
        topic: 'Cache & Storage',
        difficulty: 'hard',
        num: 5,
        text: 'Which type of memory sits closest to the CPU cores and offers the lowest access latency?',
        options: ['DDR5 RAM', 'NVMe SSD', 'L1 Cache', 'Virtual Memory'],
        correct: 'C',
        explanation: 'L1 (Level 1) cache is built directly into each CPU core and delivers the fastest memory access speed.',
      },
      {
        bankId: bank1,
        subject: 'MS Office & Excel',
        chapter: 'Chapter 4: Excel Formulas',
        topic: 'Lookup Functions',
        difficulty: 'easy',
        num: 6,
        text: 'In Microsoft Excel, every formula must begin with which character?',
        options: ['#', '=', '@', '$'],
        correct: 'B',
        explanation: 'Excel formulas always start with an equals sign (=) to indicate a calculated expression.',
      },
      {
        bankId: bank1,
        subject: 'MS Office & Excel',
        chapter: 'Chapter 4: Excel Formulas',
        topic: 'Cell Referencing',
        difficulty: 'medium',
        num: 7,
        text: 'Which cell reference locks both the column and the row when copying a formula in Excel?',
        options: ['A1', '$A1', 'A$1', '$A$1'],
        correct: 'D',
        explanation: 'Placing a dollar sign before both the column letter and row number ($A$1) creates an absolute reference.',
      },
      {
        bankId: bank1,
        subject: 'MS Office & Excel',
        chapter: 'Chapter 5: Data Analysis',
        topic: 'Pivot Tables',
        difficulty: 'medium',
        num: 8,
        text: 'Which Excel function counts only the cells in a range that meet a specific condition?',
        options: ['COUNT', 'COUNTA', 'COUNTIF', 'SUMIF'],
        correct: 'C',
        explanation: 'COUNTIF(range, criteria) counts cells within a range that match the given condition.',
      },
      {
        bankId: bank1,
        subject: 'MS Office & Excel',
        chapter: 'Chapter 6: Word & Shortcuts',
        topic: 'Keyboard Shortcuts',
        difficulty: 'easy',
        num: 9,
        text: 'Which keyboard shortcut opens the "Find and Replace" dialog in Microsoft Word?',
        options: ['Ctrl + F', 'Ctrl + H', 'Ctrl + R', 'Ctrl + G'],
        correct: 'B',
        explanation: 'Ctrl + H directly opens the Replace tab of the Find and Replace dialog box in MS Word.',
      },
      {
        bankId: bank1,
        subject: 'Tally Prime & GST',
        chapter: 'Chapter 1: Vouchers',
        topic: 'Accounting Vouchers',
        difficulty: 'medium',
        num: 10,
        text: 'In Tally Prime, which function key is used to record a Contra Voucher (cash/bank internal transfer)?',
        options: ['F4', 'F5', 'F6', 'F8'],
        correct: 'A',
        explanation: 'F4 opens the Contra voucher in Tally Prime for cash deposits, cash withdrawals, and bank-to-bank transfers.',
      },
      // Bank 2: Python, Web Development & Networking (10 questions)
      {
        bankId: bank2,
        subject: 'Python & C Programming',
        chapter: 'Chapter 1: Python Basics',
        topic: 'Data Types',
        difficulty: 'easy',
        num: 1,
        text: 'Which of the following data types in Python is immutable?',
        options: ['list', 'dict', 'set', 'tuple'],
        correct: 'D',
        explanation: 'A Python tuple cannot be modified after creation, unlike lists, dictionaries, and sets.',
      },
      {
        bankId: bank2,
        subject: 'Python & C Programming',
        chapter: 'Chapter 2: Control Flow',
        topic: 'Loops & Output',
        difficulty: 'medium',
        num: 2,
        text: 'What is the output of `print(len([x for x in range(10) if x % 2 == 0]))` in Python?',
        options: ['4', '5', '6', '10'],
        correct: 'B',
        explanation: 'Even numbers in range(10) are 0, 2, 4, 6, 8 — a total of 5 elements.',
      },
      {
        bankId: bank2,
        subject: 'Python & C Programming',
        chapter: 'Chapter 3: C Pointers',
        topic: 'Memory & Pointers',
        difficulty: 'hard',
        num: 3,
        text: 'In the C programming language, which operator is used to obtain the memory address of a variable?',
        options: ['*', '&', '->', '%'],
        correct: 'B',
        explanation: 'The unary address-of operator (&) returns the memory address of its operand in C.',
      },
      {
        bankId: bank2,
        subject: 'Python & C Programming',
        chapter: 'Chapter 4: Functions',
        topic: 'Recursion',
        difficulty: 'medium',
        num: 4,
        text: 'Which data structure is primarily used by a runtime environment to manage function calls and recursion?',
        options: ['Queue', 'Call Stack', 'Binary Tree', 'Hash Table'],
        correct: 'B',
        explanation: 'Each function invocation pushes a stack frame onto the LIFO Call Stack until the function returns.',
      },
      {
        bankId: bank2,
        subject: 'Web Development',
        chapter: 'Chapter 1: HTML5 Semantics',
        topic: 'Semantic Tags',
        difficulty: 'easy',
        num: 5,
        text: 'Which HTML5 element is specifically intended to represent primary navigation links?',
        options: ['<section>', '<nav>', '<aside>', '<header>'],
        correct: 'B',
        explanation: 'The <nav> semantic element defines a section of a page whose purpose is to provide navigation links.',
      },
      {
        bankId: bank2,
        subject: 'Web Development',
        chapter: 'Chapter 2: CSS Layout',
        topic: 'Flexbox & Grid',
        difficulty: 'medium',
        num: 6,
        text: 'In CSS Flexbox, which property aligns flex items along the cross axis?',
        options: ['justify-content', 'align-items', 'flex-direction', 'order'],
        correct: 'B',
        explanation: 'align-items aligns items along the cross axis, whereas justify-content distributes space along the main axis.',
      },
      {
        bankId: bank2,
        subject: 'Web Development',
        chapter: 'Chapter 3: JavaScript',
        topic: 'Async & Equality',
        difficulty: 'medium',
        num: 7,
        text: 'In JavaScript, what does the strict equality operator (===) check?',
        options: [
          'Only value after type coercion',
          'Both value and data type without coercion',
          'Object memory reference only',
          'Truthy equivalence',
        ],
        correct: 'B',
        explanation: 'The === operator compares both value and type directly without performing implicit type conversion.',
      },
      {
        bankId: bank2,
        subject: 'Networking & Security',
        chapter: 'Chapter 1: OSI Model',
        topic: 'OSI Layers',
        difficulty: 'medium',
        num: 8,
        text: 'At which layer of the OSI model do IP addresses and routers primarily operate?',
        options: [
          'Data Link Layer (Layer 2)',
          'Network Layer (Layer 3)',
          'Transport Layer (Layer 4)',
          'Session Layer (Layer 5)',
        ],
        correct: 'B',
        explanation: 'The Network Layer (Layer 3) handles logical IP addressing and packet routing between networks.',
      },
      {
        bankId: bank2,
        subject: 'Networking & Security',
        chapter: 'Chapter 2: Protocols',
        topic: 'Port Numbers',
        difficulty: 'easy',
        num: 9,
        text: 'Which default TCP port number is used by HTTPS for encrypted web traffic?',
        options: ['21', '22', '80', '443'],
        correct: 'D',
        explanation: 'HTTPS runs over TLS/SSL on TCP port 443 by default, whereas plain HTTP uses port 80.',
      },
      {
        bankId: bank2,
        subject: 'Networking & Security',
        chapter: 'Chapter 3: Cyber Security',
        topic: 'Web Security',
        difficulty: 'hard',
        num: 10,
        text: 'Which technique is the most effective primary defense against SQL Injection attacks?',
        options: [
          'Client-side JavaScript validation only',
          'Parameterized queries / prepared statements',
          'Hiding database table names in CSS',
          'Disabling HTTPS certificates',
        ],
        correct: 'B',
        explanation: 'Parameterized queries separate SQL code from user-supplied data so input can never alter query structure.',
      },
    ];

    const insertQ = sqlite.prepare(
      `INSERT INTO questions (bank_id, subject_id, chapter, topic, difficulty, question_number, question_text, correct_option, explanation, is_published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    const insertOpt = sqlite.prepare(
      `INSERT INTO question_options (question_id, option_key, option_text) VALUES (?, ?, ?)`
    );

    const bank1QIds: number[] = [];
    const bank2QIds: number[] = [];
    const questionCorrectMap = new Map<number, OptionKey>();

    for (const q of qSeeds) {
      const qr = insertQ.run(
        q.bankId,
        subjectIds[q.subject],
        q.chapter,
        q.topic,
        q.difficulty,
        q.num,
        q.text,
        q.correct,
        q.explanation
      );
      const qId = Number(qr.lastInsertRowid);
      questionCorrectMap.set(qId, q.correct);
      const keys: OptionKey[] = ['A', 'B', 'C', 'D'];
      keys.forEach((k, idx) => insertOpt.run(qId, k, q.options[idx]));
      if (q.bankId === bank1) bank1QIds.push(qId);
      else bank2QIds.push(qId);
    }

    // 6. Seed 3 Published Examinations
    const pastStart = new Date(Date.now() - 1000 * 60 * 60 * 24 * 14).toISOString();
    const futureEnd = new Date(Date.now() + 1000 * 60 * 60 * 24 * 45).toISOString();

    const exam1Id = Number(
      sqlite
        .prepare(
          `INSERT INTO examinations (title, description, subject_id, duration_minutes, marks_per_question, total_marks, negative_marking, start_date, end_date, assignment_type, is_published, allow_answer_review, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'all', 1, 1, ?)`
        )
        .run(
          'Computer Fundamentals & MS Office Monthly Assessment',
          'Covers CPU architecture, binary number systems, operating systems, Excel formulas, and Tally basics.',
          subjectIds['Computer Fundamentals'],
          25,
          2,
          bank1QIds.length * 2,
          0,
          pastStart,
          futureEnd,
          adminUserId
        ).lastInsertRowid
    );
    bank1QIds.forEach((qId, idx) => {
      sqlite
        .prepare(
          `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
        )
        .run(exam1Id, qId, idx + 1);
    });

    const exam2Id = Number(
      sqlite
        .prepare(
          `INSERT INTO examinations (title, description, subject_id, duration_minutes, marks_per_question, total_marks, negative_marking, start_date, end_date, assignment_type, is_published, allow_answer_review, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'all', 1, 1, ?)`
        )
        .run(
          'Python, Web & Networking Mid-Term Test',
          'Evaluates Python data structures, C pointers, HTML5/CSS3/JS fundamentals, OSI model, and cybersecurity.',
          subjectIds['Python & C Programming'],
          30,
          1,
          bank2QIds.length,
          0.25,
          pastStart,
          futureEnd,
          adminUserId
        ).lastInsertRowid
    );
    bank2QIds.forEach((qId, idx) => {
      sqlite
        .prepare(
          `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
        )
        .run(exam2Id, qId, idx + 1);
    });

    // Exam 3: Fresh live assessment available for all students to take right now!
    const exam3QIds = [
      bank1QIds[0],
      bank1QIds[2],
      bank1QIds[5],
      bank1QIds[6],
      bank2QIds[0],
      bank2QIds[4],
      bank2QIds[7],
      bank2QIds[8],
    ];
    const exam3Id = Number(
      sqlite
        .prepare(
          `INSERT INTO examinations (title, description, subject_id, duration_minutes, marks_per_question, total_marks, negative_marking, start_date, end_date, assignment_type, is_published, allow_answer_review, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'all', 1, 1, ?)`
        )
        .run(
          'Super Sonic All-Round IT Scholarship Mock Test',
          'Mixed computer literacy, Excel, programming, and networking readiness exam. Auto-saves every answer.',
          subjectIds['Computer Fundamentals'],
          20,
          1,
          exam3QIds.length,
          0,
          pastStart,
          futureEnd,
          adminUserId
        ).lastInsertRowid
    );
    exam3QIds.forEach((qId, idx) => {
      sqlite
        .prepare(
          `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
        )
        .run(exam3Id, qId, idx + 1);
    });

    // Helper to seed realistic completed attempts with exact question-wise evaluation
    const seedCompletedAttempt = (
      examId: number,
      studentId: number,
      qIds: number[],
      marksPerQ: number,
      negMark: number,
      pattern: Array<'correct' | 'wrong' | 'skip'>,
      timeSec: number,
      daysAgo: number
    ) => {
      const submittedIso = new Date(
        Date.now() - daysAgo * 86400 * 1000
      ).toISOString();
      const startedIso = new Date(
        Date.now() - daysAgo * 86400 * 1000 - timeSec * 1000
      ).toISOString();

      const attemptId = Number(
        sqlite
          .prepare(
            `INSERT INTO student_examinations (examination_id, student_id, status, started_at, submitted_at, time_taken_seconds)
             VALUES (?, ?, 'submitted', ?, ?, ?)`
          )
          .run(examId, studentId, startedIso, submittedIso, timeSec)
          .lastInsertRowid
      );

      const evalQuestions = qIds.map((qId) => ({
        questionId: qId,
        correctOption: questionCorrectMap.get(qId) ?? 'A',
      }));

      const wrongMap: Record<OptionKey, OptionKey> = {
        A: 'B',
        B: 'C',
        C: 'D',
        D: 'A',
      };

      const evalAnswers = qIds.map((qId, idx) => {
        const correct = questionCorrectMap.get(qId) ?? 'A';
        const outcome = pattern[idx % pattern.length];
        return {
          questionId: qId,
          selectedOption:
            outcome === 'correct'
              ? correct
              : outcome === 'wrong'
              ? wrongMap[correct]
              : null,
        };
      });

      const evaluation = evaluateExamAttempt(evalQuestions, evalAnswers, {
        marksPerQuestion: marksPerQ,
        negativeMarking: negMark,
      });

      const insertAns = sqlite.prepare(
        `INSERT INTO student_answers (student_examination_id, question_id, selected_option, is_marked_for_review, is_correct, marks_awarded, updated_at)
         VALUES (?, ?, ?, 0, ?, ?, ?)`
      );
      for (const item of evaluation.items) {
        insertAns.run(
          attemptId,
          item.questionId,
          item.selectedOption,
          item.status === 'correct' ? 1 : item.status === 'incorrect' ? 0 : null,
          item.marksAwarded,
          submittedIso
        );
      }

      sqlite
        .prepare(
          `INSERT INTO results (student_examination_id, examination_id, student_id, total_questions, correct_count, incorrect_count, skipped_count, marks_obtained, total_marks, percentage, accuracy, time_taken_seconds, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          attemptId,
          examId,
          studentId,
          evaluation.totalQuestions,
          evaluation.correctCount,
          evaluation.incorrectCount,
          evaluation.skippedCount,
          evaluation.marksObtained,
          evaluation.totalMarks,
          evaluation.percentage,
          evaluation.accuracy,
          timeSec,
          submittedIso
        );
    };

    // Seed varied realistic performance across students
    // Student 1 (Aarav) - strong performer: 90% on Exam 1, 87.5% on Exam 2
    seedCompletedAttempt(
      exam1Id,
      studentIds[0],
      bank1QIds,
      2,
      0,
      ['correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'wrong'],
      980,
      9
    );
    seedCompletedAttempt(
      exam2Id,
      studentIds[0],
      bank2QIds,
      1,
      0.25,
      ['correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'skip'],
      1140,
      4
    );

    // Student 2 (Ananya) - top scorer: 100% on Exam 1, 87.5% on Exam 2
    seedCompletedAttempt(
      exam1Id,
      studentIds[1],
      bank1QIds,
      2,
      0,
      ['correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct'],
      860,
      8
    );
    seedCompletedAttempt(
      exam2Id,
      studentIds[1],
      bank2QIds,
      1,
      0.25,
      ['correct', 'correct', 'wrong', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct'],
      1050,
      3
    );

    // Student 3 (Rohan) - needs improvement in networking/pointers: 60% on Exam 1, 45% on Exam 2
    seedCompletedAttempt(
      exam1Id,
      studentIds[2],
      bank1QIds,
      2,
      0,
      ['correct', 'correct', 'wrong', 'correct', 'wrong', 'correct', 'wrong', 'correct', 'correct', 'skip'],
      1310,
      7
    );
    seedCompletedAttempt(
      exam2Id,
      studentIds[2],
      bank2QIds,
      1,
      0.25,
      ['correct', 'correct', 'wrong', 'wrong', 'correct', 'correct', 'wrong', 'wrong', 'correct', 'skip'],
      1520,
      2
    );

    // Student 4 (Sneha) - solid performer under Teacher 2: 80% on Exam 1
    seedCompletedAttempt(
      exam1Id,
      studentIds[3],
      bank1QIds,
      2,
      0,
      ['correct', 'correct', 'correct', 'correct', 'wrong', 'correct', 'correct', 'correct', 'correct', 'skip'],
      1090,
      6
    );

    // Student 5 (Vikram) - needs improvement under Teacher 2: 50% on Exam 1
    seedCompletedAttempt(
      exam1Id,
      studentIds[4],
      bank1QIds,
      2,
      0,
      ['correct', 'wrong', 'wrong', 'correct', 'wrong', 'correct', 'wrong', 'skip', 'correct', 'correct'],
      1400,
      5
    );

    // Student 6 (Meera) - strong performer under Teacher 2: 90% on Exam 1
    seedCompletedAttempt(
      exam1Id,
      studentIds[5],
      bank1QIds,
      2,
      0,
      ['correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'correct', 'skip', 'correct'],
      920,
      4
    );

    // 7. Seed Teacher Remarks
    sqlite
      .prepare(
        `INSERT INTO teacher_remarks (teacher_id, student_id, remark) VALUES (?, ?, ?)`
      )
      .run(
        teacherIds[0],
        studentIds[0],
        'Consistent accuracy across fundamentals and programming. Ready for advanced project modules.'
      );
    sqlite
      .prepare(
        `INSERT INTO teacher_remarks (teacher_id, student_id, remark) VALUES (?, ?, ?)`
      )
      .run(
        teacherIds[0],
        studentIds[2],
        'Needs extra practice on C Pointers and OSI Model layers. Recommended 2 lab revision sessions this week.'
      );
    sqlite
      .prepare(
        `INSERT INTO teacher_remarks (teacher_id, student_id, remark) VALUES (?, ?, ?)`
      )
      .run(
        teacherIds[1],
        studentIds[4],
        'Strong command of Tally vouchers; focus on Excel absolute references and binary conversion exercises.'
      );

    // 8. Seed Student Notifications for the active live exam
    const insertNotif = sqlite.prepare(
      `INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, 'exam_assigned')`
    );
    for (const uId of studentUserIds) {
      insertNotif.run(
        uId,
        'New Examination Assigned',
        'Super Sonic All-Round IT Scholarship Mock Test (20 mins) is now open in your Examinations tab.'
      );
    }

    // 9. Seed Initial Activity Logs
    logActivity(
      adminUserId,
      'Institute Administrator',
      'admin',
      'Published Examination',
      'Published "Super Sonic All-Round IT Scholarship Mock Test" to all students.'
    );
    logActivity(
      adminUserId,
      'Institute Administrator',
      'admin',
      'Uploaded PDF Question Bank',
      'Extracted 10 structured MCQ questions from SSC_Programming_Web_2026.pdf.'
    );
    logActivity(
      studentUserIds[1],
      'Ananya Deshmukh',
      'student',
      'Submitted Examination',
      'Completed Python, Web & Networking Mid-Term Test with 87.5%.'
    );
  });

  tx();
}

seedDatabaseIfEmpty();
