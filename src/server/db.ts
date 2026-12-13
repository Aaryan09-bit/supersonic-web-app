import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword } from './auth.ts';
import { appCache } from './cache.ts';
import { BatchedActivityLogger, type ActivityLogItem } from './jobQueue.ts';
import {
  isDeveloperSuperAdminEmail,
  resolveDeveloperSuperAdminEmail,
} from '../utils/adminRbac.ts';

const customDbPath = process.env.DB_PATH?.trim();
const dbPath = customDbPath
  ? path.resolve(process.cwd(), customDbPath)
  : path.join(path.resolve(process.cwd(), 'data'), 'supersonic.db');

const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const DB_FILE_PATH = dbPath;
export const sqlite = new Database(dbPath, { timeout: 10_000 });

// High-concurrency SQLite WAL configuration for 500+ concurrent users
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('synchronous = NORMAL');
sqlite.pragma('busy_timeout = 10000');
sqlite.pragma('cache_size = -64000'); // 64 MB page cache
sqlite.pragma('temp_store = MEMORY');
sqlite.pragma('mmap_size = 268435456'); // 256 MB memory-mapped I/O
sqlite.pragma('wal_autocheckpoint = 2000');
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
    description TEXT DEFAULT '',
    course TEXT NOT NULL DEFAULT 'All Courses',
    icon_key TEXT NOT NULL DEFAULT 'monitor',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'archived')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS teacher_subject_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(teacher_id, subject_id)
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

  CREATE INDEX IF NOT EXISTS idx_users_role_active ON users(role, is_active);
  CREATE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_students_user_id ON students(user_id);
  CREATE INDEX IF NOT EXISTS idx_students_course ON students(course COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_teachers_user_id ON teachers(user_id);
  CREATE INDEX IF NOT EXISTS idx_questions_subject ON questions(subject_id);
  CREATE INDEX IF NOT EXISTS idx_questions_bank ON questions(bank_id);
  CREATE INDEX IF NOT EXISTS idx_questions_published ON questions(is_published, subject_id);
  CREATE INDEX IF NOT EXISTS idx_question_options_qid ON question_options(question_id, option_key);
  CREATE INDEX IF NOT EXISTS idx_exams_published ON examinations(is_published, assignment_type);
  CREATE INDEX IF NOT EXISTS idx_exams_pub_id ON examinations(is_published, id DESC, assignment_type, target_course);
  CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON examination_questions(examination_id, question_order);
  CREATE INDEX IF NOT EXISTS idx_exam_assignments_student ON examination_assignments(student_id, examination_id);
  CREATE INDEX IF NOT EXISTS idx_student_exams_student_status ON student_examinations(student_id, status);
  CREATE INDEX IF NOT EXISTS idx_student_exams_student_status_id ON student_examinations(student_id, status, id);
  CREATE INDEX IF NOT EXISTS idx_student_exams_exam_stu_cov ON student_examinations(examination_id, student_id, id, status, started_at, submitted_at);
  CREATE INDEX IF NOT EXISTS idx_student_exams_exam_status ON student_examinations(examination_id, status);
  CREATE INDEX IF NOT EXISTS idx_student_answers_exam ON student_answers(student_examination_id);
  CREATE INDEX IF NOT EXISTS idx_student_answers_exam_q_opt ON student_answers(student_examination_id, question_id, selected_option);
  CREATE INDEX IF NOT EXISTS idx_student_answers_question ON student_answers(question_id);
  CREATE INDEX IF NOT EXISTS idx_results_student ON results(student_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_results_student_metrics ON results(student_id, created_at DESC, percentage, accuracy, examination_id);
  CREATE INDEX IF NOT EXISTS idx_results_attempt_cov ON results(student_examination_id, marks_obtained, percentage);
  CREATE INDEX IF NOT EXISTS idx_results_exam ON results(examination_id, percentage);
  CREATE INDEX IF NOT EXISTS idx_results_created_at ON results(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_tsa_teacher ON teacher_student_assignments(teacher_id, student_id);
  CREATE INDEX IF NOT EXISTS idx_teacher_remarks_student ON teacher_remarks(student_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(id DESC);
  CREATE INDEX IF NOT EXISTS idx_pwd_resets_status ON password_reset_requests(status, id DESC);
  CREATE INDEX IF NOT EXISTS idx_tsub_teacher ON teacher_subject_assignments(teacher_id, subject_id);
  CREATE INDEX IF NOT EXISTS idx_tsub_subject ON teacher_subject_assignments(subject_id, teacher_id);
`);

function migrateSubjectsSchema() {
  const cols = sqlite
    .prepare(`PRAGMA table_info(subjects)`)
    .all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));

  if (!existing.has('course')) {
    sqlite.exec(`ALTER TABLE subjects ADD COLUMN course TEXT NOT NULL DEFAULT 'All Courses'`);
  }
  if (!existing.has('icon_key')) {
    sqlite.exec(`ALTER TABLE subjects ADD COLUMN icon_key TEXT NOT NULL DEFAULT 'monitor'`);
  }
  if (!existing.has('status')) {
    sqlite.exec(`ALTER TABLE subjects ADD COLUMN status TEXT NOT NULL DEFAULT 'active'`);
  }
  if (!existing.has('created_at')) {
    sqlite.exec(`ALTER TABLE subjects ADD COLUMN created_at TEXT NOT NULL DEFAULT ''`);
    sqlite.exec(`UPDATE subjects SET created_at = datetime('now') WHERE created_at = ''`);
  }
  if (!existing.has('updated_at')) {
    sqlite.exec(`ALTER TABLE subjects ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''`);
    sqlite.exec(`UPDATE subjects SET updated_at = datetime('now') WHERE updated_at = ''`);
  }

  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_subjects_status_course ON subjects(status, course);
  `);
}

migrateSubjectsSchema();

function migrateExamImportSchema() {
  const qCols = sqlite
    .prepare(`PRAGMA table_info(questions)`)
    .all() as Array<{ name: string }>;
  const existingQ = new Set(qCols.map((c) => c.name));

  if (!existingQ.has('question_html')) {
    sqlite.exec(`ALTER TABLE questions ADD COLUMN question_html TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingQ.has('image_url')) {
    sqlite.exec(`ALTER TABLE questions ADD COLUMN image_url TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingQ.has('section_name')) {
    sqlite.exec(`ALTER TABLE questions ADD COLUMN section_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingQ.has('marks')) {
    sqlite.exec(`ALTER TABLE questions ADD COLUMN marks REAL NOT NULL DEFAULT 1`);
  }
  if (!existingQ.has('negative_marks')) {
    sqlite.exec(`ALTER TABLE questions ADD COLUMN negative_marks REAL NOT NULL DEFAULT 0`);
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS question_explanations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_id INTEGER NOT NULL UNIQUE REFERENCES questions(id) ON DELETE CASCADE,
      explanation_text TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual', 'pdf', 'html', 'ai')),
      status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('approved', 'pending', 'rejected')),
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS performance_analytics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_examination_id INTEGER NOT NULL UNIQUE REFERENCES student_examinations(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      weak_topics_json TEXT NOT NULL DEFAULT '[]',
      strong_topics_json TEXT NOT NULL DEFAULT '[]',
      subject_breakdown_json TEXT NOT NULL DEFAULT '[]',
      suggestions_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS html_imports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      examination_id INTEGER REFERENCES examinations(id) ON DELETE SET NULL,
      bank_id INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
      exam_name TEXT NOT NULL,
      original_filename TEXT NOT NULL DEFAULT 'pasted-exam.html',
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      chapter TEXT NOT NULL DEFAULT 'General',
      test_series TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      duration_minutes INTEGER NOT NULL DEFAULT 30,
      marks_per_question REAL NOT NULL DEFAULT 1,
      negative_marking REAL NOT NULL DEFAULT 0,
      assignment_type TEXT NOT NULL DEFAULT 'all',
      target_course TEXT,
      target_student_ids_json TEXT NOT NULL DEFAULT '[]',
      allow_answer_review INTEGER NOT NULL DEFAULT 1,
      source_html TEXT NOT NULL DEFAULT '',
      questions_json TEXT NOT NULL DEFAULT '[]',
      question_count INTEGER NOT NULL DEFAULT 0,
      verified_keys_count INTEGER NOT NULL DEFAULT 0,
      import_status TEXT NOT NULL DEFAULT 'draft' CHECK(import_status IN ('draft', 'published', 'needs_review')),
      imported_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      imported_by_name TEXT NOT NULL DEFAULT 'Institute Administrator',
      imported_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS question_images (
      id TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      data BLOB NOT NULL,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_qexp_status ON question_explanations(status, question_id);
    CREATE INDEX IF NOT EXISTS idx_perf_student ON performance_analytics(student_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_html_imports_date ON html_imports(imported_at DESC);
  `);
}

migrateExamImportSchema();

function migrateTestSchedulingAndAttendanceSchema() {
  const eCols = sqlite
    .prepare(`PRAGMA table_info(examinations)`)
    .all() as Array<{ name: string }>;
  const existingE = new Set(eCols.map((c) => c.name));

  if (!existingE.has('entry_window_minutes')) {
    sqlite.exec(`ALTER TABLE examinations ADD COLUMN entry_window_minutes INTEGER NOT NULL DEFAULT 10`);
  }
  if (!existingE.has('enforce_entry_window')) {
    sqlite.exec(`ALTER TABLE examinations ADD COLUMN enforce_entry_window INTEGER NOT NULL DEFAULT 1`);
  }
  if (!existingE.has('schedule_status')) {
    sqlite.exec(`ALTER TABLE examinations ADD COLUMN schedule_status TEXT NOT NULL DEFAULT 'published'`);
    sqlite.exec(`UPDATE examinations SET schedule_status = CASE WHEN is_published = 1 THEN 'published' ELSE 'draft' END`);
  }
  if (!existingE.has('cancelled_at')) {
    sqlite.exec(`ALTER TABLE examinations ADD COLUMN cancelled_at TEXT`);
  }
  if (!existingE.has('cancelled_by')) {
    sqlite.exec(`ALTER TABLE examinations ADD COLUMN cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL`);
  }
  if (!existingE.has('cancel_reason')) {
    sqlite.exec(`ALTER TABLE examinations ADD COLUMN cancel_reason TEXT NOT NULL DEFAULT ''`);
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS exam_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      attendance_status TEXT NOT NULL CHECK(attendance_status IN ('present', 'in_progress', 'completed', 'absent')),
      joined_at TEXT,
      marked_absent_at TEXT,
      marked_by TEXT NOT NULL DEFAULT 'system',
      lock_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(examination_id, student_id)
    );

    CREATE INDEX IF NOT EXISTS idx_exams_schedule_start ON examinations(schedule_status, is_published, start_date);
    CREATE INDEX IF NOT EXISTS idx_exam_attendance_exam_status ON exam_attendance(examination_id, attendance_status);
    CREATE INDEX IF NOT EXISTS idx_exam_attendance_student ON exam_attendance(student_id, examination_id);
  `);

  // Idempotently backfill exam_attendance for any pre-existing student_examinations attempts
  sqlite.exec(`
    INSERT OR IGNORE INTO exam_attendance (
      examination_id, student_id, attendance_status, joined_at, marked_by, created_at, updated_at
    )
    SELECT
      se.examination_id,
      se.student_id,
      CASE WHEN se.status = 'submitted' THEN 'completed' ELSE 'in_progress' END,
      se.started_at,
      'student',
      se.started_at,
      COALESCE(se.submitted_at, se.started_at)
    FROM student_examinations se
  `);
}

migrateTestSchedulingAndAttendanceSchema();

// Prepared statements for hot utility lookups
const getSettingStmt = sqlite.prepare('SELECT value FROM app_settings WHERE key = ?');
const setSettingStmt = sqlite.prepare(
  'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);
const insertActivityStmt = sqlite.prepare(
  'INSERT INTO activity_logs (actor_user_id, actor_name, actor_role, action, details) VALUES (?, ?, ?, ?, ?)'
);

const flushActivityBatchTx = sqlite.transaction((items: ActivityLogItem[]) => {
  for (const item of items) {
    insertActivityStmt.run(
      item.actorUserId,
      item.actorName,
      item.actorRole,
      item.action,
      item.details
    );
  }
});

const activityLogger = new BatchedActivityLogger(
  (items) => flushActivityBatchTx(items),
  250,
  50
);

/**
 * Retries a synchronous SQLite operation if SQLITE_BUSY / SQLITE_LOCKED occurs
 * under extreme write contention.
 */
export function runWithDbRetry<T>(fn: () => T, maxRetries = 4): T {
  let attempt = 0;
  while (true) {
    try {
      return fn();
    } catch (err: any) {
      const code = String(err?.code || '');
      const msg = String(err?.message || '');
      const isBusy =
        code.includes('SQLITE_BUSY') ||
        code.includes('SQLITE_LOCKED') ||
        msg.includes('database is locked');
      if (!isBusy || attempt >= maxRetries) {
        throw err;
      }
      attempt++;
      // Synchronous micro-spin yield is minimal because busy_timeout=10000 already handles locking
    }
  }
}

export function getSetting(key: string, defaultValue = ''): string {
  const cacheKey = `setting:${key}`;
  const cached = appCache.get<string>(cacheKey);
  if (cached !== undefined) return cached;
  const row = getSettingStmt.get(key) as { value: string } | undefined;
  const value = row ? row.value : defaultValue;
  appCache.set(cacheKey, value, 30_000);
  return value;
}

export function setSetting(key: string, value: string): void {
  runWithDbRetry(() => setSettingStmt.run(key, value));
  appCache.set(`setting:${key}`, value, 30_000);
}

export function logActivity(
  actorUserId: number | null,
  actorName: string,
  actorRole: string,
  action: string,
  details = ''
) {
  activityLogger.push({
    actorUserId,
    actorName,
    actorRole,
    action,
    details,
  });
}

export function flushActivityLogs(): void {
  activityLogger.flush();
}

export function getDbHealth() {
  const start = performance.now();
  const ping = sqlite.prepare('SELECT 1 as ok').get() as { ok: number };
  const latencyMs = Number((performance.now() - start).toFixed(2));
  const journalMode = sqlite.pragma('journal_mode', { simple: true });
  const pageCount = Number(sqlite.pragma('page_count', { simple: true }) || 0);
  const pageSize = Number(sqlite.pragma('page_size', { simple: true }) || 4096);
  return {
    connected: ping?.ok === 1,
    latencyMs,
    journalMode,
    dbSizeMb: Number(((pageCount * pageSize) / (1024 * 1024)).toFixed(2)),
    activityLogQueue: activityLogger.stats(),
  };
}

export function closeDatabaseGracefully() {
  try {
    activityLogger.stop();
    sqlite.pragma('wal_checkpoint(PASSIVE)');
    sqlite.close();
  } catch (err) {
    console.error('[DB] Graceful close warning:', err);
  }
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

    // Initialize ONLY the primary Developer Super Admin account.
    // No demo students, teachers, subjects/syllabus, questions, exams, or results are auto-seeded.
    const initialAdminHash = process.env.ADMIN_PASSWORD
      ? hashPassword(process.env.ADMIN_PASSWORD)
      : 'UNCLAIMED';
    const developerEmail = resolveDeveloperSuperAdminEmail(
      process.env.DEVELOPER_SUPER_ADMIN_EMAIL
    );

    sqlite
      .prepare(
        `INSERT INTO users (username, password_hash, role, full_name, email, mobile)
         VALUES (?, ?, 'admin', ?, ?, ?)`
      )
      .run(
        'admin',
        initialAdminHash,
        'Institute Administrator',
        developerEmail,
        '+91 98100 00001'
      );
  });

  tx();
}

seedDatabaseIfEmpty();

function ensureBrandingTables() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS application_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      app_name TEXT NOT NULL DEFAULT 'Super Sonic Computers Education',
      institute_name TEXT NOT NULL DEFAULT 'Super Sonic Computers Education',
      tagline TEXT NOT NULL DEFAULT 'Learn, Practice, Perform & Succeed.',
      login_page_title TEXT NOT NULL DEFAULT 'Super Sonic Computers Education',
      footer_text TEXT NOT NULL DEFAULT '© Super Sonic Computers Education · Online Examination & Performance Platform',
      sidebar_logo_size INTEGER NOT NULL DEFAULT 40,
      login_logo_size INTEGER NOT NULL DEFAULT 52,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by INTEGER
    );

    CREATE TABLE IF NOT EXISTS theme_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      preset_id TEXT NOT NULL DEFAULT 'light-blue',
      primary_color TEXT NOT NULL DEFAULT '#2196F3',
      secondary_color TEXT NOT NULL DEFAULT '#1565C0',
      background_color TEXT NOT NULL DEFAULT '#F3F8FF',
      sidebar_color TEXT NOT NULL DEFAULT '#FFFFFF',
      header_color TEXT NOT NULL DEFAULT '#FFFFFF',
      button_color TEXT NOT NULL DEFAULT '#2196F3',
      button_hover_color TEXT NOT NULL DEFAULT '#1976D2',
      card_background_color TEXT NOT NULL DEFAULT '#FFFFFF',
      text_color TEXT NOT NULL DEFAULT '#334E68',
      heading_color TEXT NOT NULL DEFAULT '#172B4D',
      border_color TEXT NOT NULL DEFAULT '#DCE8F8',
      active_menu_color TEXT NOT NULL DEFAULT '#EBF5FF',
      login_background_color TEXT NOT NULL DEFAULT '#F3F8FF',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by INTEGER
    );

    CREATE TABLE IF NOT EXISTS branding_assets (
      kind TEXT PRIMARY KEY CHECK (kind IN ('logo', 'favicon')),
      mime_type TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      data BLOB NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO application_settings (id) VALUES (1)`
    )
    .run();
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO theme_settings (id) VALUES (1)`
    )
    .run();
}

ensureBrandingTables();

function migrateActivityLogsSchema() {
  const cols = sqlite
    .prepare(`PRAGMA table_info(activity_logs)`)
    .all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));

  // Temporarily drop immutability update trigger only during one-time schema backfill if new columns are missing
  const needsColumnMigration =
    !existing.has('actor_identifier') ||
    !existing.has('action_type') ||
    !existing.has('module') ||
    !existing.has('entity_type') ||
    !existing.has('entity_id') ||
    !existing.has('entity_label') ||
    !existing.has('before_data_json') ||
    !existing.has('after_data_json') ||
    !existing.has('ip_address') ||
    !existing.has('device_info') ||
    !existing.has('status') ||
    !existing.has('restore_snapshot_id');

  if (needsColumnMigration) {
    sqlite.exec(`DROP TRIGGER IF EXISTS prevent_activity_logs_update;`);
  }

  if (!existing.has('actor_identifier')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN actor_identifier TEXT NOT NULL DEFAULT ''`);
  }
  if (!existing.has('action_type')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN action_type TEXT NOT NULL DEFAULT 'UPDATED'`);
  }
  if (!existing.has('module')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN module TEXT NOT NULL DEFAULT 'System'`);
  }
  if (!existing.has('entity_type')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN entity_type TEXT DEFAULT NULL`);
  }
  if (!existing.has('entity_id')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN entity_id TEXT DEFAULT NULL`);
  }
  if (!existing.has('entity_label')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN entity_label TEXT DEFAULT NULL`);
  }
  if (!existing.has('before_data_json')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN before_data_json TEXT DEFAULT NULL`);
  }
  if (!existing.has('after_data_json')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN after_data_json TEXT DEFAULT NULL`);
  }
  if (!existing.has('ip_address')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN ip_address TEXT NOT NULL DEFAULT ''`);
  }
  if (!existing.has('device_info')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN device_info TEXT NOT NULL DEFAULT ''`);
  }
  if (!existing.has('status')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN status TEXT NOT NULL DEFAULT 'success'`);
  }
  if (!existing.has('restore_snapshot_id')) {
    sqlite.exec(`ALTER TABLE activity_logs ADD COLUMN restore_snapshot_id INTEGER DEFAULT NULL`);
  }

  if (needsColumnMigration) {
    // One-time backfill for legacy activity_logs rows before immutability triggers are attached
    sqlite.exec(`
      UPDATE activity_logs
      SET actor_identifier = COALESCE(
            (SELECT u.username FROM users u WHERE u.id = activity_logs.actor_user_id),
            CASE WHEN actor_role = 'admin' THEN 'admin' ELSE 'system' END
          ),
          action_type = CASE
            WHEN LOWER(action) LIKE '%delete%' OR LOWER(action) LIKE '%remove%' THEN 'DELETED'
            WHEN LOWER(action) LIKE '%create%' OR LOWER(action) LIKE '%add%' OR LOWER(action) LIKE '%bulk%' THEN 'ADDED'
            WHEN LOWER(action) LIKE '%publish%' THEN 'PUBLISHED'
            WHEN LOWER(action) LIKE '%upload%' THEN 'UPLOADED'
            WHEN LOWER(action) LIKE '%sign in%' OR LOWER(action) LIKE '%login%' THEN 'LOGIN'
            WHEN LOWER(action) LIKE '%reset%' THEN 'RESET'
            ELSE 'UPDATED'
          END,
          module = CASE
            WHEN LOWER(action) LIKE '%student%' THEN 'Students'
            WHEN LOWER(action) LIKE '%teacher%' THEN 'Teachers'
            WHEN LOWER(action) LIKE '%subject%' THEN 'Subjects'
            WHEN LOWER(action) LIKE '%question%' THEN 'Question Bank'
            WHEN LOWER(action) LIKE '%exam%' THEN 'Examinations'
            WHEN LOWER(action) LIKE '%brand%' OR LOWER(action) LIKE '%logo%' OR LOWER(action) LIKE '%theme%' THEN 'Appearance & Branding'
            WHEN LOWER(action) LIKE '%password%' OR LOWER(action) LIKE '%sign in%' OR LOWER(action) LIKE '%claim%' THEN 'Authentication'
            WHEN LOWER(action) LIKE '%setting%' THEN 'Settings'
            ELSE 'System'
          END
      WHERE actor_identifier = '' OR module = 'System';
    `);
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS deleted_record_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('student', 'teacher', 'subject', 'question', 'examination', 'branding_asset')),
      entity_id TEXT NOT NULL,
      entity_label TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      deleted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      deleted_by_name TEXT NOT NULL,
      deleted_by_role TEXT NOT NULL,
      deleted_at TEXT NOT NULL DEFAULT (datetime('now')),
      restored_at TEXT DEFAULT NULL,
      restored_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      restored_by_name TEXT DEFAULT NULL,
      restored_entity_id TEXT DEFAULT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON activity_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_filters ON activity_logs(actor_role, action_type, module, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_action_type ON activity_logs(action_type, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_status ON activity_logs(status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_deleted_snapshots_type ON deleted_record_snapshots(entity_type, restored_at, id DESC);

    -- Enforce database-level append-only immutability on activity_logs.
    -- Only allows SQLite's own ON DELETE SET NULL foreign key cascade on actor_user_id when a user row is removed.
    CREATE TRIGGER IF NOT EXISTS prevent_activity_logs_update
    BEFORE UPDATE ON activity_logs
    WHEN NOT (
      NEW.actor_user_id IS NULL
      AND OLD.actor_user_id IS NOT NULL
      AND NEW.actor_name = OLD.actor_name
      AND NEW.actor_identifier = OLD.actor_identifier
      AND NEW.actor_role = OLD.actor_role
      AND NEW.action_type = OLD.action_type
      AND NEW.action = OLD.action
      AND NEW.module = OLD.module
      AND NEW.details = OLD.details
      AND NEW.created_at = OLD.created_at
      AND COALESCE(NEW.before_data_json, '') = COALESCE(OLD.before_data_json, '')
      AND COALESCE(NEW.after_data_json, '') = COALESCE(OLD.after_data_json, '')
      AND NEW.ip_address = OLD.ip_address
      AND NEW.device_info = OLD.device_info
      AND NEW.status = OLD.status
      AND COALESCE(NEW.restore_snapshot_id, -1) = COALESCE(OLD.restore_snapshot_id, -1)
    )
    BEGIN
      SELECT RAISE(ABORT, 'Audit trail logs are strictly immutable and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS prevent_activity_logs_delete
    BEFORE DELETE ON activity_logs
    BEGIN
      SELECT RAISE(ABORT, 'Audit trail logs are strictly immutable and cannot be deleted.');
    END;
  `);
}

migrateActivityLogsSchema();

function migrateMultiAdminSchema() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS admin_accounts (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      admin_code TEXT NOT NULL UNIQUE,
      is_super_admin INTEGER NOT NULL DEFAULT 0,
      data_scope TEXT NOT NULL DEFAULT 'own' CHECK(data_scope IN ('all', 'own')),
      department TEXT NOT NULL DEFAULT 'Administration',
      designation TEXT NOT NULL DEFAULT 'Administrator',
      bio TEXT NOT NULL DEFAULT '',
      last_login_at TEXT,
      last_login_ip TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_module_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      module_key TEXT NOT NULL,
      can_view INTEGER NOT NULL DEFAULT 0,
      can_add INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      can_publish INTEGER NOT NULL DEFAULT 0,
      can_manage INTEGER NOT NULL DEFAULT 0,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, module_key)
    );

    CREATE TABLE IF NOT EXISTS admin_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      dashboard_layout TEXT NOT NULL DEFAULT 'standard',
      theme_mode TEXT NOT NULL DEFAULT 'light' CHECK(theme_mode IN ('light', 'dark')),
      default_landing_page TEXT NOT NULL DEFAULT 'dashboard',
      language TEXT NOT NULL DEFAULT 'en',
      table_density TEXT NOT NULL DEFAULT 'comfortable',
      table_rows_per_page INTEGER NOT NULL DEFAULT 20,
      show_creator_column INTEGER NOT NULL DEFAULT 1,
      notifications_json TEXT NOT NULL DEFAULT '{"emailAlerts":true,"examScheduled":true,"absentAlerts":true,"passwordResetRequests":true,"securityAlerts":true,"dailyDigest":false}',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_admin_accounts_super ON admin_accounts(is_super_admin);
    CREATE INDEX IF NOT EXISTS idx_admin_perms_user ON admin_module_permissions(user_id, module_key);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_user ON activity_logs(actor_user_id, id DESC);
  `);

  const addColumnIfMissing = (table: string, col: string, definition: string) => {
    const cols = sqlite
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => c.name));
    if (!existing.has(col)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
    }
  };

  addColumnIfMissing('subjects', 'created_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('subjects', 'updated_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('students', 'created_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('students', 'updated_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('teachers', 'created_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('teachers', 'updated_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('questions', 'created_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('questions', 'updated_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('examinations', 'updated_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumnIfMissing('results', 'updated_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');

  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_subjects_created_by ON subjects(created_by);
    CREATE INDEX IF NOT EXISTS idx_students_created_by ON students(created_by);
    CREATE INDEX IF NOT EXISTS idx_teachers_created_by ON teachers(created_by);
    CREATE INDEX IF NOT EXISTS idx_questions_created_by ON questions(created_by);
    CREATE INDEX IF NOT EXISTS idx_examinations_created_by ON examinations(created_by);
  `);

  // Ensure every existing admin user has an admin_accounts + admin_preferences row,
  // and strictly enforce that ONLY the authorized developer email holds Super Admin status.
  const configuredDeveloperEmail = resolveDeveloperSuperAdminEmail(
    process.env.DEVELOPER_SUPER_ADMIN_EMAIL
  );

  const adminUsers = sqlite
    .prepare(`SELECT id, username, email, created_at FROM users WHERE role = 'admin' ORDER BY id ASC`)
    .all() as Array<{ id: number; username: string; email: string | null; created_at: string }>;

  const ALL_MODULES = [
    'subjects',
    'students',
    'teachers',
    'tests',
    'test_scheduling',
    'question_papers',
    'attendance',
    'results',
    'reports',
    'settings',
    'audit_logs',
  ];

  const insertAdminAccount = sqlite.prepare(
    `INSERT OR IGNORE INTO admin_accounts (
       user_id, admin_code, is_super_admin, data_scope, department, designation, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );
  const insertAdminPref = sqlite.prepare(
    `INSERT OR IGNORE INTO admin_preferences (user_id) VALUES (?)`
  );
  const insertAdminPerm = sqlite.prepare(
    `INSERT OR IGNORE INTO admin_module_permissions (
       user_id, module_key, can_view, can_add, can_edit, can_delete, can_publish, can_manage
     ) VALUES (?, ?, 1, 1, 1, 1, 1, 1)`
  );
  const promoteDeveloperAdmin = sqlite.prepare(
    `UPDATE admin_accounts
     SET is_super_admin = 1, data_scope = 'all', updated_at = datetime('now')
     WHERE user_id = ?`
  );
  const demoteNonDeveloperAdmin = sqlite.prepare(
    `UPDATE admin_accounts
     SET is_super_admin = 0, updated_at = datetime('now')
     WHERE user_id = ? AND is_super_admin != 0`
  );

  const upsertFullAdminPerm = sqlite.prepare(
    `INSERT INTO admin_module_permissions (
       user_id, module_key, can_view, can_add, can_edit, can_delete, can_publish, can_manage, updated_at
     ) VALUES (?, ?, 1, 1, 1, 1, 1, 1, datetime('now'))
     ON CONFLICT(user_id, module_key) DO UPDATE SET
       can_view = 1, can_add = 1, can_edit = 1, can_delete = 1, can_publish = 1, can_manage = 1,
       updated_at = datetime('now')`
  );
  const needsFullAccessUpgrade = getSetting('admin_full_access_upgraded_v1') !== 'true';

  let primarySuperAdminId: number | null = null;
  for (let i = 0; i < adminUsers.length; i++) {
    const u = adminUsers[i];
    const isDeveloper = isDeveloperSuperAdminEmail(u.email, configuredDeveloperEmail);
    const code = isDeveloper ? 'SADM-001' : `ADM-${1000 + i + 1}`;

    insertAdminAccount.run(
      u.id,
      code,
      isDeveloper ? 1 : 0,
      'all',
      isDeveloper ? 'Executive Administration' : 'Administration',
      isDeveloper ? 'Super Administrator' : 'Administrator',
      u.created_at || new Date().toISOString()
    );
    insertAdminPref.run(u.id);

    if (isDeveloper) {
      promoteDeveloperAdmin.run(u.id);
      for (const mod of ALL_MODULES) {
        insertAdminPerm.run(u.id, mod);
      }
      primarySuperAdminId = u.id;
    } else {
      // Strictly revoke any stray or tampered is_super_admin flag on non-developer accounts
      demoteNonDeveloperAdmin.run(u.id);

      const permCount = (
        sqlite
          .prepare(`SELECT COUNT(*) as c FROM admin_module_permissions WHERE user_id = ?`)
          .get(u.id) as { c: number }
      ).c;

      // Upgrade existing regular admins (one-time migration) or any admin with zero module rows
      // so every regular Admin has full access to all 11 modules & institute settings (excluding Super Admin Control).
      if (needsFullAccessUpgrade || permCount === 0) {
        for (const mod of ALL_MODULES) {
          upsertFullAdminPerm.run(u.id, mod);
        }
        sqlite
          .prepare(
            `UPDATE admin_preferences
             SET default_landing_page = 'dashboard', updated_at = datetime('now')
             WHERE user_id = ? AND default_landing_page = 'preferences'`
          )
          .run(u.id);
      }
    }
  }

  if (needsFullAccessUpgrade) {
    setSetting('admin_full_access_upgraded_v1', 'true');
  }

  if (!primarySuperAdminId) {
    primarySuperAdminId = adminUsers[0]?.id ?? null;
  }

  // Backfill NULL created_by columns to primary super admin so existing seeded data has clean attribution
  if (primarySuperAdminId) {
    sqlite.prepare(`UPDATE subjects SET created_by = ? WHERE created_by IS NULL`).run(primarySuperAdminId);
    sqlite.prepare(`UPDATE students SET created_by = ? WHERE created_by IS NULL`).run(primarySuperAdminId);
    sqlite.prepare(`UPDATE teachers SET created_by = ? WHERE created_by IS NULL`).run(primarySuperAdminId);
    sqlite.prepare(`UPDATE questions SET created_by = ? WHERE created_by IS NULL`).run(primarySuperAdminId);
    sqlite.prepare(`UPDATE examinations SET created_by = ? WHERE created_by IS NULL`).run(primarySuperAdminId);
  }
}

migrateMultiAdminSchema();

// =========================================================================
// MULTI-TENANT INDEPENDENT WORKSPACE ISOLATION (admin_id EVERYWHERE)
// =========================================================================

export function getPrimarySuperAdminId(): number {
  const row = sqlite
    .prepare(
      `SELECT u.id
       FROM users u
       LEFT JOIN admin_accounts aa ON aa.user_id = u.id
       WHERE u.role = 'admin'
       ORDER BY COALESCE(aa.is_super_admin, 0) DESC, u.id ASC
       LIMIT 1`
    )
    .get() as { id: number } | undefined;
  return Number(row?.id || 1);
}

function migrateMultiTenantWorkspaceIsolation() {
  const primarySuperAdminId = getPrimarySuperAdminId();

  // 1. Create per-admin independent settings, branding, theme, and uploaded branding asset tables
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS admin_settings (
      admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (admin_id, key)
    );

    CREATE TABLE IF NOT EXISTS admin_application_settings (
      admin_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      app_name TEXT NOT NULL DEFAULT 'Super Sonic Computers Education',
      institute_name TEXT NOT NULL DEFAULT 'Super Sonic Computers Education',
      tagline TEXT NOT NULL DEFAULT 'Learn, Practice, Perform & Succeed.',
      login_page_title TEXT NOT NULL DEFAULT 'Super Sonic Computers Education',
      footer_text TEXT NOT NULL DEFAULT '© Super Sonic Computers Education · Online Examination & Performance Platform',
      sidebar_logo_size INTEGER NOT NULL DEFAULT 40,
      login_logo_size INTEGER NOT NULL DEFAULT 52,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by INTEGER
    );

    CREATE TABLE IF NOT EXISTS admin_theme_settings (
      admin_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preset_id TEXT NOT NULL DEFAULT 'light-blue',
      primary_color TEXT NOT NULL DEFAULT '#2196F3',
      secondary_color TEXT NOT NULL DEFAULT '#1565C0',
      background_color TEXT NOT NULL DEFAULT '#F3F8FF',
      sidebar_color TEXT NOT NULL DEFAULT '#FFFFFF',
      header_color TEXT NOT NULL DEFAULT '#FFFFFF',
      button_color TEXT NOT NULL DEFAULT '#2196F3',
      button_hover_color TEXT NOT NULL DEFAULT '#1976D2',
      card_background_color TEXT NOT NULL DEFAULT '#FFFFFF',
      text_color TEXT NOT NULL DEFAULT '#334E68',
      heading_color TEXT NOT NULL DEFAULT '#172B4D',
      border_color TEXT NOT NULL DEFAULT '#DCE8F8',
      active_menu_color TEXT NOT NULL DEFAULT '#EBF5FF',
      login_background_color TEXT NOT NULL DEFAULT '#F3F8FF',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by INTEGER
    );

    CREATE TABLE IF NOT EXISTS admin_branding_assets (
      admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('logo', 'favicon')),
      mime_type TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      data BLOB NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (admin_id, kind)
    );
  `);

  const addColIfMissing = (table: string, col: string, definition: string) => {
    const cols = sqlite
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => c.name));
    if (!existing.has(col)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
      return true;
    }
    return false;
  };

  // 2. Add admin_id tenant column to every operational table
  addColIfMissing('students', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('teachers', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('subjects', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('question_banks', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('questions', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('examinations', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('results', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('html_imports', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('question_images', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('password_reset_requests', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
  addColIfMissing('deleted_record_snapshots', 'admin_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');

  // Safely add admin_id to activity_logs and upgrade immutability update trigger
  const addedLogAdminId = addColIfMissing(
    'activity_logs',
    'admin_id',
    'INTEGER REFERENCES users(id) ON DELETE SET NULL'
  );
  if (addedLogAdminId) {
    sqlite.exec(`DROP TRIGGER IF EXISTS prevent_activity_logs_update;`);
    sqlite
      .prepare(
        `UPDATE activity_logs
         SET admin_id = COALESCE(
           CASE WHEN actor_role = 'admin' THEN actor_user_id ELSE NULL END,
           (SELECT s.admin_id FROM students s WHERE s.user_id = activity_logs.actor_user_id LIMIT 1),
           (SELECT t.admin_id FROM teachers t WHERE t.user_id = activity_logs.actor_user_id LIMIT 1),
           ?
         )
         WHERE admin_id IS NULL`
      )
      .run(primarySuperAdminId);

    sqlite.exec(`
      CREATE TRIGGER IF NOT EXISTS prevent_activity_logs_update
      BEFORE UPDATE ON activity_logs
      WHEN NOT (
        (
          (NEW.actor_user_id IS NULL AND OLD.actor_user_id IS NOT NULL)
          OR (NEW.admin_id IS NULL AND OLD.admin_id IS NOT NULL)
        )
        AND NEW.actor_name = OLD.actor_name
        AND NEW.actor_identifier = OLD.actor_identifier
        AND NEW.actor_role = OLD.actor_role
        AND NEW.action_type = OLD.action_type
        AND NEW.action = OLD.action
        AND NEW.module = OLD.module
        AND NEW.details = OLD.details
        AND NEW.created_at = OLD.created_at
        AND COALESCE(NEW.before_data_json, '') = COALESCE(OLD.before_data_json, '')
        AND COALESCE(NEW.after_data_json, '') = COALESCE(OLD.after_data_json, '')
        AND NEW.ip_address = OLD.ip_address
        AND NEW.device_info = OLD.device_info
        AND NEW.status = OLD.status
        AND COALESCE(NEW.restore_snapshot_id, -1) = COALESCE(OLD.restore_snapshot_id, -1)
      )
      BEGIN
        SELECT RAISE(ABORT, 'Audit trail logs are strictly immutable and cannot be modified.');
      END;
    `);
  }

  // 3. Safely backfill admin_id for all existing records (preserving 100% of existing data)
  sqlite.prepare(`UPDATE subjects SET admin_id = COALESCE(created_by, ?) WHERE admin_id IS NULL`).run(primarySuperAdminId);
  sqlite.prepare(`UPDATE students SET admin_id = COALESCE(created_by, ?) WHERE admin_id IS NULL`).run(primarySuperAdminId);
  sqlite.prepare(`UPDATE teachers SET admin_id = COALESCE(created_by, ?) WHERE admin_id IS NULL`).run(primarySuperAdminId);
  sqlite.prepare(`UPDATE question_banks SET admin_id = COALESCE(uploaded_by, ?) WHERE admin_id IS NULL`).run(primarySuperAdminId);
  sqlite.prepare(
    `UPDATE questions
     SET admin_id = COALESCE(
       created_by,
       (SELECT sub.admin_id FROM subjects sub WHERE sub.id = questions.subject_id),
       ?
     )
     WHERE admin_id IS NULL`
  ).run(primarySuperAdminId);
  sqlite.prepare(
    `UPDATE examinations
     SET admin_id = COALESCE(
       created_by,
       (SELECT sub.admin_id FROM subjects sub WHERE sub.id = examinations.subject_id),
       ?
     )
     WHERE admin_id IS NULL`
  ).run(primarySuperAdminId);
  sqlite.prepare(
    `UPDATE results
     SET admin_id = COALESCE(
       (SELECT e.admin_id FROM examinations e WHERE e.id = results.examination_id),
       (SELECT s.admin_id FROM students s WHERE s.id = results.student_id),
       ?
     )
     WHERE admin_id IS NULL`
  ).run(primarySuperAdminId);
  sqlite.prepare(`UPDATE html_imports SET admin_id = COALESCE(imported_by, ?) WHERE admin_id IS NULL`).run(primarySuperAdminId);
  sqlite.prepare(`UPDATE question_images SET admin_id = COALESCE(uploaded_by, ?) WHERE admin_id IS NULL`).run(primarySuperAdminId);
  sqlite.prepare(`UPDATE deleted_record_snapshots SET admin_id = COALESCE(deleted_by_user_id, ?) WHERE admin_id IS NULL`).run(primarySuperAdminId);
  sqlite.prepare(
    `UPDATE password_reset_requests
     SET admin_id = COALESCE(
       (SELECT s.admin_id FROM students s JOIN users u ON u.id = s.user_id WHERE LOWER(u.username) = LOWER(password_reset_requests.username_or_code) OR LOWER(s.student_code) = LOWER(password_reset_requests.username_or_code) LIMIT 1),
       (SELECT t.admin_id FROM teachers t JOIN users u ON u.id = t.user_id WHERE LOWER(u.username) = LOWER(password_reset_requests.username_or_code) OR LOWER(t.teacher_code) = LOWER(password_reset_requests.username_or_code) LIMIT 1),
       ?
     )
     WHERE admin_id IS NULL`
  ).run(primarySuperAdminId);

  // 4. Rebuild subjects table once so UNIQUE(name) and UNIQUE(code) are scoped per admin_id
  //    Allowing Admin 1 and Admin 2 to independently create subjects with the same name or code.
  const subjectsSqlRow = sqlite
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'subjects'`)
    .get() as { sql?: string } | undefined;
  const subjectsSql = String(subjectsSqlRow?.sql || '');
  const hasGlobalSubjectUnique =
    /\bname\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i.test(subjectsSql) ||
    /\bcode\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i.test(subjectsSql);

  if (hasGlobalSubjectUnique) {
    sqlite.pragma('foreign_keys = OFF');
    try {
      const rebuildTx = sqlite.transaction(() => {
        sqlite.exec(`
          CREATE TABLE subjects_mt_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            code TEXT NOT NULL,
            description TEXT DEFAULT '',
            course TEXT NOT NULL DEFAULT 'All Courses',
            icon_key TEXT NOT NULL DEFAULT 'monitor',
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'archived')),
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(admin_id, name COLLATE NOCASE),
            UNIQUE(admin_id, code COLLATE NOCASE)
          );

          INSERT INTO subjects_mt_new (
            id, admin_id, name, code, description, course, icon_key, status,
            created_by, updated_by, created_at, updated_at
          )
          SELECT
            id,
            COALESCE(admin_id, created_by, ${primarySuperAdminId}),
            name, code, COALESCE(description, ''), COALESCE(course, 'All Courses'),
            COALESCE(icon_key, 'monitor'), COALESCE(status, 'active'),
            created_by, updated_by,
            COALESCE(NULLIF(created_at, ''), datetime('now')),
            COALESCE(NULLIF(updated_at, ''), datetime('now'))
          FROM subjects;

          DROP TABLE subjects;
          ALTER TABLE subjects_mt_new RENAME TO subjects;
        `);
      });
      rebuildTx();
    } finally {
      sqlite.pragma('foreign_keys = ON');
    }
  }

  // 5. Tenant-scoped indexes for fast isolated queries
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_subjects_admin_status ON subjects(admin_id, status, course);
    CREATE INDEX IF NOT EXISTS idx_students_admin ON students(admin_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_teachers_admin ON teachers(admin_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_question_banks_admin ON question_banks(admin_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_questions_admin ON questions(admin_id, subject_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_examinations_admin ON examinations(admin_id, is_published, id DESC);
    CREATE INDEX IF NOT EXISTS idx_results_admin ON results(admin_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_html_imports_admin ON html_imports(admin_id, imported_at DESC);
    CREATE INDEX IF NOT EXISTS idx_question_images_admin ON question_images(admin_id);
    CREATE INDEX IF NOT EXISTS idx_pwd_resets_admin ON password_reset_requests(admin_id, status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_deleted_snapshots_admin ON deleted_record_snapshots(admin_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_admin ON activity_logs(admin_id, id DESC);
  `);

  // 6. Migrate legacy global branding & app_settings into primary Super Admin workspace
  //    and initialize independent workspaces for every existing Admin account.
  const needsWorkspaceMigration = getSetting('admin_workspace_isolation_v1') !== 'true';
  if (needsWorkspaceMigration) {
    const legacyApp = sqlite
      .prepare(`SELECT * FROM application_settings WHERE id = 1`)
      .get() as any;
    const legacyTheme = sqlite
      .prepare(`SELECT * FROM theme_settings WHERE id = 1`)
      .get() as any;
    const legacyAssets = sqlite
      .prepare(`SELECT kind, mime_type, file_name, data, updated_at FROM branding_assets`)
      .all() as Array<{ kind: string; mime_type: string; file_name: string; data: Buffer; updated_at: string }>;

    if (legacyApp) {
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO admin_application_settings (
             admin_id, app_name, institute_name, tagline, login_page_title, footer_text,
             sidebar_logo_size, login_logo_size, updated_at, updated_by
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          primarySuperAdminId,
          legacyApp.app_name,
          legacyApp.institute_name,
          legacyApp.tagline,
          legacyApp.login_page_title,
          legacyApp.footer_text,
          legacyApp.sidebar_logo_size,
          legacyApp.login_logo_size,
          legacyApp.updated_at,
          legacyApp.updated_by ?? primarySuperAdminId
        );
    }

    if (legacyTheme) {
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO admin_theme_settings (
             admin_id, preset_id, primary_color, secondary_color, background_color,
             sidebar_color, header_color, button_color, button_hover_color,
             card_background_color, text_color, heading_color, border_color,
             active_menu_color, login_background_color, updated_at, updated_by
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          primarySuperAdminId,
          legacyTheme.preset_id,
          legacyTheme.primary_color,
          legacyTheme.secondary_color,
          legacyTheme.background_color,
          legacyTheme.sidebar_color,
          legacyTheme.header_color,
          legacyTheme.button_color,
          legacyTheme.button_hover_color,
          legacyTheme.card_background_color,
          legacyTheme.text_color,
          legacyTheme.heading_color,
          legacyTheme.border_color,
          legacyTheme.active_menu_color,
          legacyTheme.login_background_color,
          legacyTheme.updated_at,
          legacyTheme.updated_by ?? primarySuperAdminId
        );
    }

    for (const asset of legacyAssets) {
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO admin_branding_assets (admin_id, kind, mime_type, file_name, data, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          primarySuperAdminId,
          asset.kind,
          asset.mime_type,
          asset.file_name,
          asset.data,
          asset.updated_at
        );
    }

    const legacyLb = getSetting('leaderboard_enabled', 'true');
    const legacyInst = getSetting('institute_name', 'SUPER SONIC COMPUTERS EDUCATION');
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO admin_settings (admin_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))`
      )
      .run(primarySuperAdminId, 'leaderboard_enabled', legacyLb);
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO admin_settings (admin_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))`
      )
      .run(primarySuperAdminId, 'institute_name', legacyInst);

    // Ensure every non-Super-Admin uses isolated independent workspace scope ('own')
    sqlite
      .prepare(
        `UPDATE admin_accounts
         SET data_scope = 'own', updated_at = datetime('now')
         WHERE is_super_admin = 0`
      )
      .run();

    setSetting('admin_workspace_isolation_v1', 'true');
  }

  // Ensure every admin user has initialized workspace settings & branding rows
  const allAdmins = sqlite
    .prepare(`SELECT id, full_name FROM users WHERE role = 'admin'`)
    .all() as Array<{ id: number; full_name: string }>;
  for (const a of allAdmins) {
    ensureAdminWorkspaceInitialized(a.id);
  }
}

export function ensureAdminWorkspaceInitialized(
  adminId: number,
  options?: { instituteName?: string }
): void {
  const id = Number(adminId);
  if (!Number.isInteger(id) || id <= 0) return;

  const defaultInst =
    options?.instituteName?.trim() || 'Super Sonic Computers Education';

  runWithDbRetry(() => {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO admin_application_settings (admin_id, app_name, institute_name, login_page_title)
         VALUES (?, ?, ?, ?)`
      )
      .run(id, defaultInst, defaultInst, defaultInst);

    sqlite
      .prepare(`INSERT OR IGNORE INTO admin_theme_settings (admin_id) VALUES (?)`)
      .run(id);

    const insSet = sqlite.prepare(
      `INSERT OR IGNORE INTO admin_settings (admin_id, key, value, updated_at)
       VALUES (?, ?, ?, datetime('now'))`
    );
    insSet.run(id, 'leaderboard_enabled', 'true');
    insSet.run(id, 'institute_name', defaultInst.toUpperCase());
    insSet.run(id, 'default_exam_duration', '30');
    insSet.run(id, 'default_marks_per_question', '1');
    insSet.run(id, 'default_negative_marking', '0');
    insSet.run(id, 'default_entry_window_minutes', '10');
    insSet.run(id, 'allow_answer_review_default', 'true');
  });
}

migrateMultiTenantWorkspaceIsolation();

const getAdminSettingStmt = sqlite.prepare(
  `SELECT value FROM admin_settings WHERE admin_id = ? AND key = ?`
);
const setAdminSettingStmt = sqlite.prepare(
  `INSERT INTO admin_settings (admin_id, key, value, updated_at)
   VALUES (?, ?, ?, datetime('now'))
   ON CONFLICT(admin_id, key) DO UPDATE SET
     value = excluded.value,
     updated_at = excluded.updated_at`
);

export function getAdminSetting(
  adminId: number,
  key: string,
  defaultValue = ''
): string {
  const cacheKey = `admin_setting:${adminId}:${key}`;
  const cached = appCache.get<string>(cacheKey);
  if (cached !== undefined) return cached;
  const row = getAdminSettingStmt.get(adminId, key) as { value: string } | undefined;
  const value = row ? row.value : defaultValue;
  appCache.set(cacheKey, value, 30_000);
  return value;
}

export function setAdminSetting(
  adminId: number,
  key: string,
  value: string
): void {
  runWithDbRetry(() => setAdminSettingStmt.run(adminId, key, value));
  appCache.set(`admin_setting:${adminId}:${key}`, value, 30_000);
}
