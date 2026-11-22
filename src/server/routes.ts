import { Router } from 'express';
import multer from 'multer';
import {
  sqlite,
  getSetting,
  setSetting,
  logActivity,
} from './db.ts';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  requireAuth,
  requireRole,
  type AuthedRequest,
} from './auth.ts';
import {
  extractQuestionsFromPdfBuffer,
  extractQuestionsFromRawText,
} from './pdfExtractor.ts';
import {
  computeTopicStats,
  evaluateExamAttempt,
  generateStudentCode,
  generateTeacherCode,
  identifyWeakTopics,
  round2,
} from '../utils/examEngine.ts';
import type {
  AuthUser,
  DetailedResultReport,
  OptionKey,
  QuestionAnswerBreakdown,
  UserRole,
} from '../types.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB max per PDF
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      cb(new Error('Only PDF files (.pdf) are supported.'));
      return;
    }
    cb(null, true);
  },
});

function buildAuthUser(userRow: any): AuthUser {
  const base: AuthUser = {
    id: userRow.id,
    username: userRow.username,
    role: userRow.role as UserRole,
    fullName: userRow.full_name,
    email: userRow.email || null,
    mobile: userRow.mobile || null,
  };

  if (userRow.role === 'student') {
    const stu = sqlite
      .prepare(
        `SELECT s.id, s.student_code, s.course, t.teacher_code, tu.full_name as teacher_name
         FROM students s
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         LEFT JOIN teachers t ON t.id = tsa.teacher_id
         LEFT JOIN users tu ON tu.id = t.user_id
         WHERE s.user_id = ?`
      )
      .get(userRow.id) as any;
    if (stu) {
      base.studentId = stu.id;
      base.studentCode = stu.student_code;
      base.course = stu.course;
      base.assignedTeacherName = stu.teacher_name || 'Unassigned';
      base.assignedTeacherCode = stu.teacher_code || null;
    }
  } else if (userRow.role === 'teacher') {
    const tch = sqlite
      .prepare(`SELECT id, teacher_code, department FROM teachers WHERE user_id = ?`)
      .get(userRow.id) as any;
    if (tch) {
      base.teacherId = tch.id;
      base.teacherCode = tch.teacher_code;
      base.department = tch.department;
    }
  }
  return base;
}

function getDetailedResultByAttemptId(
  attemptId: number,
  includeAnswersAndSolutions: boolean
): DetailedResultReport | null {
  const row = sqlite
    .prepare(
      `SELECT r.*, se.submitted_at, e.title as exam_title, e.negative_marking, e.marks_per_question,
              e.duration_minutes, e.allow_answer_review, sub.name as subject_name,
              s.student_code, s.course, su.full_name as student_name,
              tsa.teacher_id, tu.full_name as teacher_name
       FROM results r
       JOIN student_examinations se ON se.id = r.student_examination_id
       JOIN examinations e ON e.id = r.examination_id
       JOIN subjects sub ON sub.id = e.subject_id
       JOIN students s ON s.id = r.student_id
       JOIN users su ON su.id = s.user_id
       LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
       LEFT JOIN teachers t ON t.id = tsa.teacher_id
       LEFT JOIN users tu ON tu.id = t.user_id
       WHERE r.student_examination_id = ?`
    )
    .get(attemptId) as any;

  if (!row) return null;

  let questions: QuestionAnswerBreakdown[] = [];
  if (includeAnswersAndSolutions) {
    const eqRows = sqlite
      .prepare(
        `SELECT eq.question_order, q.id as question_id, q.question_text, q.chapter, q.topic,
                q.difficulty, q.correct_option, q.explanation, sub.name as subject_name,
                sa.selected_option, sa.is_marked_for_review, sa.is_correct, sa.marks_awarded
         FROM examination_questions eq
         JOIN questions q ON q.id = eq.question_id
         JOIN subjects sub ON sub.id = q.subject_id
         LEFT JOIN student_answers sa ON sa.question_id = q.id AND sa.student_examination_id = ?
         WHERE eq.examination_id = ?
         ORDER BY eq.question_order ASC`
      )
      .all(attemptId, row.examination_id) as any[];

    const optStmt = sqlite.prepare(
      `SELECT option_key, option_text FROM question_options WHERE question_id = ? ORDER BY option_key ASC`
    );

    questions = eqRows.map((q) => {
      const opts = (optStmt.all(q.question_id) as any[]).map((o) => ({
        optionKey: o.option_key as OptionKey,
        optionText: o.option_text as string,
      }));
      const selected = (q.selected_option as OptionKey | null) ?? null;
      const correct = (q.correct_option as OptionKey | null) ?? null;
      const status: 'correct' | 'incorrect' | 'skipped' = !selected
        ? 'skipped'
        : selected === correct
        ? 'correct'
        : 'incorrect';
      return {
        questionId: q.question_id,
        questionOrder: q.question_order,
        questionText: q.question_text,
        subjectName: q.subject_name,
        chapter: q.chapter,
        topic: q.topic,
        difficulty: q.difficulty,
        options: opts,
        selectedOption: selected,
        correctOption: correct,
        status,
        marksAwarded: Number(q.marks_awarded ?? 0),
        explanation: q.explanation || '',
        isMarkedForReview: Boolean(q.is_marked_for_review),
      };
    });
  }

  return {
    attemptId: row.student_examination_id,
    examId: row.examination_id,
    examTitle: row.exam_title,
    subjectName: row.subject_name,
    studentId: row.student_id,
    studentName: row.student_name,
    studentCode: row.student_code,
    course: row.course,
    teacherId: row.teacher_id ?? null,
    teacherName: row.teacher_name ?? 'Unassigned',
    totalQuestions: row.total_questions,
    correctCount: row.correct_count,
    incorrectCount: row.incorrect_count,
    skippedCount: row.skipped_count,
    marksObtained: Number(row.marks_obtained),
    totalMarks: Number(row.total_marks),
    percentage: Number(row.percentage),
    accuracy: Number(row.accuracy),
    timeTakenSeconds: Number(row.time_taken_seconds),
    submittedAt: row.submitted_at || row.created_at,
    allowAnswerReview: Boolean(row.allow_answer_review),
    negativeMarking: Number(row.negative_marking),
    marksPerQuestion: Number(row.marks_per_question),
    durationMinutes: Number(row.duration_minutes),
    questions,
  };
}

function getStudentFullAnalytics(studentId: number) {
  const student = sqlite
    .prepare(
      `SELECT s.id, s.user_id, s.student_code, s.course, s.created_at,
              u.username, u.full_name, u.email, u.mobile, u.is_active,
              tsa.teacher_id, t.teacher_code, tu.full_name as teacher_name
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
       LEFT JOIN teachers t ON t.id = tsa.teacher_id
       LEFT JOIN users tu ON tu.id = t.user_id
       WHERE s.id = ?`
    )
    .get(studentId) as any;
  if (!student) return null;

  const history = sqlite
    .prepare(
      `SELECT r.*, se.submitted_at, e.title as exam_title, e.allow_answer_review, sub.name as subject_name
       FROM results r
       JOIN student_examinations se ON se.id = r.student_examination_id
       JOIN examinations e ON e.id = r.examination_id
       JOIN subjects sub ON sub.id = e.subject_id
       WHERE r.student_id = ?
       ORDER BY se.submitted_at DESC`
    )
    .all(studentId) as any[];

  const topicRows = sqlite
    .prepare(
      `SELECT q.topic, sub.name as subject_name, sa.selected_option, q.correct_option
       FROM student_answers sa
       JOIN student_examinations se ON se.id = sa.student_examination_id
       JOIN questions q ON q.id = sa.question_id
       JOIN subjects sub ON sub.id = q.subject_id
       WHERE se.student_id = ? AND se.status = 'submitted'`
    )
    .all(studentId) as any[];

  const topicStats = computeTopicStats(
    topicRows.map((r) => ({
      topic: r.topic,
      subjectName: r.subject_name,
      status: !r.selected_option
        ? 'skipped'
        : r.selected_option === r.correct_option
        ? 'correct'
        : 'incorrect',
    }))
  );

  const subjectMap = new Map<
    string,
    { subjectName: string; total: number; correct: number; avgAccuracy: number }
  >();
  for (const t of topicStats) {
    const existing = subjectMap.get(t.subjectName) ?? {
      subjectName: t.subjectName,
      total: 0,
      correct: 0,
      avgAccuracy: 0,
    };
    existing.total += t.total;
    existing.correct += t.correct;
    existing.avgAccuracy = round2((existing.correct / existing.total) * 100);
    subjectMap.set(t.subjectName, existing);
  }

  const remarks = sqlite
    .prepare(
      `SELECT tr.id, tr.teacher_id, tr.student_id, tr.remark, tr.created_at, tu.full_name as teacher_name
       FROM teacher_remarks tr
       JOIN teachers t ON t.id = tr.teacher_id
       JOIN users tu ON tu.id = t.user_id
       WHERE tr.student_id = ?
       ORDER BY tr.created_at DESC`
    )
    .all(studentId) as any[];

  const avgPercentage =
    history.length > 0
      ? round2(
          history.reduce((sum, h) => sum + Number(h.percentage), 0) /
            history.length
        )
      : 0;
  const avgAccuracy =
    history.length > 0
      ? round2(
          history.reduce((sum, h) => sum + Number(h.accuracy), 0) /
            history.length
        )
      : 0;

  return {
    profile: {
      id: student.id,
      userId: student.user_id,
      studentCode: student.student_code,
      fullName: student.full_name,
      username: student.username,
      course: student.course,
      email: student.email,
      mobile: student.mobile,
      isActive: Boolean(student.is_active),
      teacherId: student.teacher_id ?? null,
      teacherName: student.teacher_name ?? 'Unassigned',
      teacherCode: student.teacher_code ?? null,
      testsCompleted: history.length,
      avgPercentage,
      avgAccuracy,
      latestPercentage: history.length > 0 ? Number(history[0].percentage) : null,
      createdAt: student.created_at,
    },
    history: history.map((h) => ({
      attemptId: h.student_examination_id,
      examId: h.examination_id,
      examTitle: h.exam_title,
      subjectName: h.subject_name,
      studentId: student.id,
      studentName: student.full_name,
      studentCode: student.student_code,
      course: student.course,
      teacherId: student.teacher_id ?? null,
      teacherName: student.teacher_name ?? 'Unassigned',
      totalQuestions: h.total_questions,
      correctCount: h.correct_count,
      incorrectCount: h.incorrect_count,
      skippedCount: h.skipped_count,
      marksObtained: Number(h.marks_obtained),
      totalMarks: Number(h.total_marks),
      percentage: Number(h.percentage),
      accuracy: Number(h.accuracy),
      timeTakenSeconds: Number(h.time_taken_seconds),
      submittedAt: h.submitted_at || h.created_at,
      allowAnswerReview: Boolean(h.allow_answer_review),
    })),
    scoreTrend: [...history].reverse().map((h, i) => ({
      label: `Test ${i + 1}`,
      examTitle: h.exam_title,
      percentage: Number(h.percentage),
      accuracy: Number(h.accuracy),
      date: (h.submitted_at || h.created_at).slice(0, 10),
    })),
    subjectPerformance: Array.from(subjectMap.values()),
    topicStats,
    weakTopics: identifyWeakTopics(topicStats, 65),
    remarks: remarks.map((r) => ({
      id: r.id,
      teacherId: r.teacher_id,
      teacherName: r.teacher_name,
      studentId: r.student_id,
      remark: r.remark,
      createdAt: r.created_at,
    })),
  };
}

function finalizeAttempt(attemptId: number) {
  const attempt = sqlite
    .prepare(
      `SELECT se.*, e.marks_per_question, e.negative_marking, e.title as exam_title
       FROM student_examinations se
       JOIN examinations e ON e.id = se.examination_id
       WHERE se.id = ?`
    )
    .get(attemptId) as any;

  if (!attempt) return null;
  if (attempt.status === 'submitted') {
    return getDetailedResultByAttemptId(attemptId, true);
  }

  const eqRows = sqlite
    .prepare(
      `SELECT eq.question_id, q.correct_option
       FROM examination_questions eq
       JOIN questions q ON q.id = eq.question_id
       WHERE eq.examination_id = ?
       ORDER BY eq.question_order ASC`
    )
    .all(attempt.examination_id) as any[];

  const savedAnswers = sqlite
    .prepare(
      `SELECT question_id, selected_option FROM student_answers WHERE student_examination_id = ?`
    )
    .all(attemptId) as any[];

  const evaluation = evaluateExamAttempt(
    eqRows.map((q) => ({
      questionId: q.question_id,
      correctOption: q.correct_option as OptionKey | null,
    })),
    savedAnswers.map((a) => ({
      questionId: a.question_id,
      selectedOption: a.selected_option as OptionKey | null,
    })),
    {
      marksPerQuestion: Number(attempt.marks_per_question),
      negativeMarking: Number(attempt.negative_marking),
    }
  );

  const startedMs = new Date(attempt.started_at).getTime();
  const nowMs = Date.now();
  const timeTakenSeconds = Math.max(1, Math.round((nowMs - startedMs) / 1000));
  const submittedIso = new Date(nowMs).toISOString();

  const tx = sqlite.transaction(() => {
    sqlite
      .prepare(
        `UPDATE student_examinations SET status = 'submitted', submitted_at = ?, time_taken_seconds = ? WHERE id = ?`
      )
      .run(submittedIso, timeTakenSeconds, attemptId);

    const upsertAns = sqlite.prepare(
      `INSERT INTO student_answers (student_examination_id, question_id, selected_option, is_marked_for_review, is_correct, marks_awarded, updated_at)
       VALUES (?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT(student_examination_id, question_id) DO UPDATE SET
         is_correct = excluded.is_correct,
         marks_awarded = excluded.marks_awarded,
         updated_at = excluded.updated_at`
    );

    for (const item of evaluation.items) {
      upsertAns.run(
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
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(student_examination_id) DO NOTHING`
      )
      .run(
        attemptId,
        attempt.examination_id,
        attempt.student_id,
        evaluation.totalQuestions,
        evaluation.correctCount,
        evaluation.incorrectCount,
        evaluation.skippedCount,
        evaluation.marksObtained,
        evaluation.totalMarks,
        evaluation.percentage,
        evaluation.accuracy,
        timeTakenSeconds,
        submittedIso
      );
  });

  tx();

  const studentUser = sqlite
    .prepare(
      `SELECT u.id, u.full_name FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
    )
    .get(attempt.student_id) as any;
  if (studentUser) {
    logActivity(
      studentUser.id,
      studentUser.full_name,
      'student',
      'Submitted Examination',
      `Completed "${attempt.exam_title}" — Score: ${evaluation.marksObtained}/${evaluation.totalMarks} (${evaluation.percentage}%).`
    );
  }

  return getDetailedResultByAttemptId(attemptId, true);
}

export function createApiRouter() {
  const router = Router();

  // ==================== PUBLIC & AUTH ROUTES ====================

  router.get('/public/institute', (_req, res) => {
    res.json({
      instituteName: getSetting('institute_name', 'SUPER SONIC COMPUTERS EDUCATION'),
      leaderboardEnabled: getSetting('leaderboard_enabled', 'true') === 'true',
    });
  });

  router.get('/auth/admin-status', (_req, res) => {
    const envConfigured = Boolean(
      process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0
    );
    const adminRow = sqlite
      .prepare(`SELECT password_hash FROM users WHERE role = 'admin' LIMIT 1`)
      .get() as { password_hash: string } | undefined;
    const claimed =
      envConfigured ||
      (Boolean(adminRow) && adminRow!.password_hash !== 'UNCLAIMED');
    res.json({ claimed, envConfigured });
  });

  router.post('/auth/admin-claim', (req, res) => {
    const envConfigured = Boolean(
      process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0
    );
    if (envConfigured) {
      res.status(409).json({
        error: 'Admin password is already configured via server environment settings.',
      });
      return;
    }

    const adminRow = sqlite
      .prepare(`SELECT * FROM users WHERE role = 'admin' LIMIT 1`)
      .get() as any;
    if (!adminRow) {
      res.status(500).json({ error: 'Admin account not initialized.' });
      return;
    }
    if (adminRow.password_hash !== 'UNCLAIMED') {
      res.status(409).json({
        error: 'Admin password has already been claimed. Please sign in normally.',
      });
      return;
    }

    const password = String(req.body?.password || '');
    const fullName = String(req.body?.fullName || adminRow.full_name).trim();
    if (password.length < 8) {
      res.status(400).json({
        error: 'Please choose an Admin password of at least 8 characters.',
      });
      return;
    }

    const hashed = hashPassword(password);
    sqlite
      .prepare(`UPDATE users SET password_hash = ?, full_name = ? WHERE id = ?`)
      .run(hashed, fullName || adminRow.full_name, adminRow.id);
    setSetting('admin_claimed', 'true');

    const updated = sqlite
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(adminRow.id) as any;
    const user = buildAuthUser(updated);
    const token = signSessionToken({
      userId: user.id,
      role: 'admin',
      username: user.username,
    });
    logActivity(user.id, user.fullName, 'admin', 'Admin Account Claimed', 'Initial administrator credentials configured.');
    res.json({ token, user });
  });

  router.post('/auth/login', (req, res) => {
    const portal = String(req.body?.portal || '').toLowerCase() as UserRole;
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');

    if (!['admin', 'teacher', 'student'].includes(portal)) {
      res.status(400).json({ error: 'Invalid login portal selected.' });
      return;
    }
    if (!identifier || !password) {
      res.status(400).json({ error: 'Please enter both your ID/Username and password.' });
      return;
    }

    let userRow: any;
    if (portal === 'admin') {
      userRow = sqlite
        .prepare(
          `SELECT * FROM users WHERE role = 'admin' AND (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)) LIMIT 1`
        )
        .get(identifier, identifier);
    } else if (portal === 'teacher') {
      userRow = sqlite
        .prepare(
          `SELECT u.* FROM users u
           LEFT JOIN teachers t ON t.user_id = u.id
           WHERE u.role = 'teacher'
             AND (LOWER(u.username) = LOWER(?) OR LOWER(t.teacher_code) = LOWER(?) OR LOWER(u.email) = LOWER(?))
           LIMIT 1`
        )
        .get(identifier, identifier, identifier);
    } else {
      userRow = sqlite
        .prepare(
          `SELECT u.* FROM users u
           LEFT JOIN students s ON s.user_id = u.id
           WHERE u.role = 'student'
             AND (LOWER(u.username) = LOWER(?) OR LOWER(s.student_code) = LOWER(?) OR LOWER(u.email) = LOWER(?))
           LIMIT 1`
        )
        .get(identifier, identifier, identifier);
    }

    if (!userRow) {
      res.status(401).json({ error: 'Invalid credentials for the selected portal.' });
      return;
    }

    if (!userRow.is_active) {
      res.status(403).json({
        error: 'This account has been deactivated. Please contact the Institute Administrator.',
      });
      return;
    }

    let passwordValid = false;
    if (
      portal === 'admin' &&
      process.env.ADMIN_PASSWORD &&
      process.env.ADMIN_PASSWORD.trim().length > 0
    ) {
      passwordValid = password === process.env.ADMIN_PASSWORD;
    } else if (userRow.password_hash === 'UNCLAIMED') {
      res.status(403).json({
        error: 'Admin password has not been claimed yet. Complete first-run setup first.',
      });
      return;
    } else {
      passwordValid = verifyPassword(password, userRow.password_hash);
    }

    if (!passwordValid) {
      res.status(401).json({ error: 'Invalid credentials for the selected portal.' });
      return;
    }

    const user = buildAuthUser(userRow);
    const token = signSessionToken({
      userId: user.id,
      role: user.role,
      username: user.username,
      studentId: user.studentId ?? null,
      teacherId: user.teacherId ?? null,
    });

    logActivity(
      user.id,
      user.fullName,
      user.role,
      'Signed In',
      `Logged into ${portal.toUpperCase()} Portal.`
    );

    res.json({ token, user });
  });

  // Google Sign-In verification for Admin Portal via Firebase ID Token
  router.post('/auth/google-admin', async (req, res) => {
    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) {
      res.status(400).json({ error: 'Missing Firebase ID token.' });
      return;
    }
    try {
      // Verify token with Google Identity Toolkit lookup using the app's public Firebase web API key
      const fbConfigRaw = await import('../../firebase-applet-config.json', {
        with: { type: 'json' },
      });
      const apiKey = fbConfigRaw.default.apiKey;
      const lookupRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!lookupRes.ok) {
        res.status(401).json({ error: 'Unable to verify Google account token.' });
        return;
      }
      const lookupData = (await lookupRes.json()) as any;
      const fbUser = lookupData?.users?.[0];
      const email = String(fbUser?.email || '').toLowerCase();
      const emailVerified = Boolean(fbUser?.emailVerified);

      if (!email || !emailVerified) {
        res.status(403).json({ error: 'Verified Google account required.' });
        return;
      }

      const adminRow = sqlite
        .prepare(
          `SELECT * FROM users WHERE role = 'admin' AND (LOWER(email) = ? OR ? = 'aghanghas08@gmail.com') LIMIT 1`
        )
        .get(email, email) as any;

      if (!adminRow) {
        res.status(403).json({
          error: 'This Google account is not authorized as an Institute Administrator.',
        });
        return;
      }

      const user = buildAuthUser(adminRow);
      const token = signSessionToken({
        userId: user.id,
        role: 'admin',
        username: user.username,
      });
      logActivity(
        user.id,
        user.fullName,
        'admin',
        'Admin Google Sign-In',
        `Authenticated via Google (${email}).`
      );
      res.json({ token, user });
    } catch (err) {
      console.error('Google admin auth error:', err);
      res.status(500).json({ error: 'Failed to verify Google Sign-In.' });
    }
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const row = sqlite
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(req.session!.userId) as any;
    if (!row || !row.is_active) {
      res.status(401).json({ error: 'Account unavailable.' });
      return;
    }
    res.json({ user: buildAuthUser(row) });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }
    const row = sqlite
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(req.session!.userId) as any;
    if (!row) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const matchesCurrent =
      row.role === 'admin' &&
      process.env.ADMIN_PASSWORD &&
      currentPassword === process.env.ADMIN_PASSWORD
        ? true
        : verifyPassword(currentPassword, row.password_hash);

    if (!matchesCurrent) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    sqlite
      .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
      .run(hashPassword(newPassword), row.id);
    logActivity(row.id, row.full_name, row.role, 'Changed Password', 'User updated their account password.');
    res.json({ success: true, message: 'Password updated successfully.' });
  });

  router.post('/auth/forgot-password', (req, res) => {
    const usernameOrCode = String(req.body?.usernameOrCode || '').trim();
    const role = String(req.body?.role || 'student') as UserRole;
    const note = String(req.body?.note || '').trim().slice(0, 300);

    if (!usernameOrCode) {
      res.status(400).json({ error: 'Please provide your ID or username.' });
      return;
    }

    const found = sqlite
      .prepare(
        `SELECT u.full_name FROM users u
         LEFT JOIN students s ON s.user_id = u.id
         LEFT JOIN teachers t ON t.user_id = u.id
         WHERE LOWER(u.username) = LOWER(?) OR LOWER(s.student_code) = LOWER(?) OR LOWER(t.teacher_code) = LOWER(?)
         LIMIT 1`
      )
      .get(usernameOrCode, usernameOrCode, usernameOrCode) as any;

    sqlite
      .prepare(
        `INSERT INTO password_reset_requests (username_or_code, role, full_name, note) VALUES (?, ?, ?, ?)`
      )
      .run(usernameOrCode, role, found?.full_name || null, note);

    const adminUser = sqlite
      .prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)
      .get() as any;
    if (adminUser) {
      sqlite
        .prepare(
          `INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, 'password_reset')`
        )
        .run(
          adminUser.id,
          'Password Reset Request',
          `${found?.full_name || usernameOrCode} (${role}) requested a password reset.`
        );
    }

    res.json({
      success: true,
      message:
        'Your password reset request has been sent to the Super Sonic Computers Education Administrator.',
    });
  });

  // ==================== ADMIN PORTAL ROUTES ====================
  const adminRouter = Router();
  adminRouter.use(requireAuth, requireRole('admin'));

  adminRouter.get('/dashboard', (_req, res) => {
    const totalStudents = (
      sqlite.prepare(`SELECT COUNT(*) as c FROM students`).get() as { c: number }
    ).c;
    const totalTeachers = (
      sqlite.prepare(`SELECT COUNT(*) as c FROM teachers`).get() as { c: number }
    ).c;
    const totalQuestions = (
      sqlite.prepare(`SELECT COUNT(*) as c FROM questions`).get() as { c: number }
    ).c;
    const totalExams = (
      sqlite.prepare(`SELECT COUNT(*) as c FROM examinations`).get() as { c: number }
    ).c;
    const totalAttempts = (
      sqlite.prepare(`SELECT COUNT(*) as c FROM results`).get() as { c: number }
    ).c;
    const avgScoreRow = sqlite
      .prepare(`SELECT COALESCE(AVG(percentage), 0) as avg FROM results`)
      .get() as { avg: number };

    const subjectPerformance = sqlite
      .prepare(
        `SELECT sub.name as subjectName,
                COUNT(r.id) as attempts,
                ROUND(AVG(r.percentage), 1) as avgPercentage,
                ROUND(AVG(r.accuracy), 1) as avgAccuracy
         FROM results r
         JOIN examinations e ON e.id = r.examination_id
         JOIN subjects sub ON sub.id = e.subject_id
         GROUP BY sub.id
         ORDER BY avgPercentage DESC`
      )
      .all();

    const examTrend = sqlite
      .prepare(
        `SELECT e.title as examTitle,
                COUNT(r.id) as attempts,
                ROUND(AVG(r.percentage), 1) as avgPercentage,
                ROUND(MAX(r.percentage), 1) as topPercentage
         FROM examinations e
         LEFT JOIN results r ON r.examination_id = e.id
         GROUP BY e.id
         ORDER BY e.created_at ASC`
      )
      .all();

    const topStudents = sqlite
      .prepare(
        `SELECT s.id as studentId, s.student_code as studentCode, u.full_name as studentName,
                s.course, tu.full_name as teacherName,
                COUNT(r.id) as testsCompleted,
                ROUND(AVG(r.percentage), 1) as avgPercentage,
                ROUND(AVG(r.accuracy), 1) as avgAccuracy
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         LEFT JOIN teachers t ON t.id = tsa.teacher_id
         LEFT JOIN users tu ON tu.id = t.user_id
         JOIN results r ON r.student_id = s.id
         GROUP BY s.id
         ORDER BY avgPercentage DESC, avgAccuracy DESC
         LIMIT 8`
      )
      .all();

    const recentActivities = sqlite
      .prepare(
        `SELECT id, actor_name as actorName, actor_role as actorRole, action, details, created_at as createdAt
         FROM activity_logs
         ORDER BY id DESC
         LIMIT 12`
      )
      .all();

    const pendingResets = (
      sqlite
        .prepare(
          `SELECT COUNT(*) as c FROM password_reset_requests WHERE status = 'pending'`
        )
        .get() as { c: number }
    ).c;

    res.json({
      stats: {
        totalStudents,
        totalTeachers,
        totalQuestions,
        totalExams,
        totalAttempts,
        averageScore: round2(avgScoreRow.avg || 0),
        pendingResets,
      },
      subjectPerformance,
      examTrend,
      topStudents,
      recentActivities,
      leaderboardEnabled: getSetting('leaderboard_enabled', 'true') === 'true',
    });
  });

  // ---- Student Management ----
  adminRouter.get('/students', (req, res) => {
    const search = String(req.query.search || '').trim();
    const teacherId = req.query.teacherId ? Number(req.query.teacherId) : null;
    const status = String(req.query.status || 'all');
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;

    const where: string[] = ['1=1'];
    const params: any[] = [];

    if (search) {
      where.push(
        `(u.full_name LIKE ? OR s.student_code LIKE ? OR s.course LIKE ? OR u.email LIKE ? OR u.username LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (teacherId) {
      where.push(`tsa.teacher_id = ?`);
      params.push(teacherId);
    }
    if (status === 'active') {
      where.push(`u.is_active = 1`);
    } else if (status === 'inactive') {
      where.push(`u.is_active = 0`);
    }

    const whereSql = where.join(' AND ');
    const total = (
      sqlite
        .prepare(
          `SELECT COUNT(*) as c
           FROM students s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
           WHERE ${whereSql}`
        )
        .get(...params) as { c: number }
    ).c;

    const rows = sqlite
      .prepare(
        `SELECT s.id, s.user_id as userId, s.student_code as studentCode, s.course, s.created_at as createdAt,
                u.full_name as fullName, u.username, u.email, u.mobile, u.is_active as isActive,
                tsa.teacher_id as teacherId, t.teacher_code as teacherCode, tu.full_name as teacherName,
                (SELECT COUNT(*) FROM results r WHERE r.student_id = s.id) as testsCompleted,
                COALESCE((SELECT ROUND(AVG(r.percentage), 1) FROM results r WHERE r.student_id = s.id), 0) as avgPercentage,
                (SELECT r.percentage FROM results r WHERE r.student_id = s.id ORDER BY r.created_at DESC LIMIT 1) as latestPercentage
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         LEFT JOIN teachers t ON t.id = tsa.teacher_id
         LEFT JOIN users tu ON tu.id = t.user_id
         WHERE ${whereSql}
         ORDER BY s.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as any[];

    res.json({
      students: rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  });

  adminRouter.get('/students/next-code', (_req, res) => {
    const row = sqlite
      .prepare(`SELECT COALESCE(MAX(id), 0) as maxId FROM students`)
      .get() as { maxId: number };
    const nextCode = generateStudentCode(row.maxId + 1, 2026);
    res.json({ studentCode: nextCode });
  });

  adminRouter.post('/students', (req: AuthedRequest, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const course = String(req.body?.course || 'DCA').trim();
    const mobile = String(req.body?.mobile || '').trim();
    const email = String(req.body?.email || '').trim();
    const teacherId = req.body?.teacherId ? Number(req.body.teacherId) : null;
    const rawCode = String(req.body?.studentCode || '').trim();
    const rawUsername = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();

    if (!fullName) {
      res.status(400).json({ error: 'Student name is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const nextSeq =
      ((sqlite.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM students`).get() as { m: number })
        .m || 0) + 1;
    const studentCode = rawCode || generateStudentCode(nextSeq, 2026);
    const username = rawUsername || studentCode;

    try {
      let createdStudentId = 0;
      const tx = sqlite.transaction(() => {
        const uRes = sqlite
          .prepare(
            `INSERT INTO users (username, password_hash, role, full_name, email, mobile)
             VALUES (?, ?, 'student', ?, ?, ?)`
          )
          .run(username, hashPassword(password), fullName, email, mobile);
        const userId = Number(uRes.lastInsertRowid);

        const sRes = sqlite
          .prepare(
            `INSERT INTO students (user_id, student_code, course) VALUES (?, ?, ?)`
          )
          .run(userId, studentCode, course);
        createdStudentId = Number(sRes.lastInsertRowid);

        if (teacherId) {
          sqlite
            .prepare(
              `INSERT INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
            )
            .run(teacherId, createdStudentId);
        }
      });
      tx();

      logActivity(
        req.session!.userId,
        'Institute Administrator',
        'admin',
        'Created Student',
        `Added student ${fullName} (${studentCode}) in ${course}.`
      );
      res.status(201).json({
        id: createdStudentId,
        studentCode,
        username,
        fullName,
      });
    } catch (err: any) {
      if (String(err?.message).includes('UNIQUE')) {
        res.status(409).json({
          error: 'A student with that Student ID or Username already exists.',
        });
        return;
      }
      res.status(500).json({ error: 'Failed to create student account.' });
    }
  });

  adminRouter.put('/students/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const student = sqlite
      .prepare(`SELECT * FROM students WHERE id = ?`)
      .get(id) as any;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const fullName = String(req.body?.fullName || '').trim();
    const course = String(req.body?.course || student.course).trim();
    const mobile = String(req.body?.mobile ?? '').trim();
    const email = String(req.body?.email ?? '').trim();
    const isActive =
      req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : null;
    const teacherId =
      req.body?.teacherId === null || req.body?.teacherId === ''
        ? null
        : req.body?.teacherId !== undefined
        ? Number(req.body.teacherId)
        : undefined;

    const tx = sqlite.transaction(() => {
      if (fullName) {
        sqlite
          .prepare(
            `UPDATE users SET full_name = ?, email = ?, mobile = ?, is_active = COALESCE(?, is_active) WHERE id = ?`
          )
          .run(fullName, email, mobile, isActive, student.user_id);
      } else if (isActive !== null) {
        sqlite
          .prepare(`UPDATE users SET is_active = ? WHERE id = ?`)
          .run(isActive, student.user_id);
      }

      sqlite
        .prepare(`UPDATE students SET course = ? WHERE id = ?`)
        .run(course, id);

      if (teacherId !== undefined) {
        sqlite
          .prepare(`DELETE FROM teacher_student_assignments WHERE student_id = ?`)
          .run(id);
        if (teacherId) {
          sqlite
            .prepare(
              `INSERT INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
            )
            .run(teacherId, id);
        }
      }
    });
    tx();

    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Updated Student',
      `Updated profile/assignment for student ${student.student_code}.`
    );
    res.json({ success: true });
  });

  adminRouter.post('/students/:id/reset-password', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '').trim();
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const student = sqlite
      .prepare(`SELECT user_id, student_code FROM students WHERE id = ?`)
      .get(id) as any;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    sqlite
      .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
      .run(hashPassword(newPassword), student.user_id);
    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Reset Student Password',
      `Reset login password for ${student.student_code}.`
    );
    res.json({ success: true });
  });

  adminRouter.delete('/students/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const student = sqlite
      .prepare(`SELECT user_id, student_code FROM students WHERE id = ?`)
      .get(id) as any;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    sqlite.prepare(`DELETE FROM users WHERE id = ?`).run(student.user_id);
    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Deleted Student',
      `Deleted student account ${student.student_code}.`
    );
    res.json({ success: true });
  });

  adminRouter.get('/students/:id/profile', (req, res) => {
    const id = Number(req.params.id);
    const data = getStudentFullAnalytics(id);
    if (!data) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    res.json(data);
  });

  // ---- Teacher Management ----
  adminRouter.get('/teachers', (req, res) => {
    const search = String(req.query.search || '').trim();
    const where = search
      ? `WHERE (u.full_name LIKE ? OR t.teacher_code LIKE ? OR t.department LIKE ? OR u.email LIKE ?)`
      : '';
    const params = search
      ? [`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`]
      : [];

    const rows = sqlite
      .prepare(
        `SELECT t.id, t.user_id as userId, t.teacher_code as teacherCode, t.department, t.created_at as createdAt,
                u.full_name as fullName, u.username, u.email, u.mobile, u.is_active as isActive,
                (SELECT COUNT(*) FROM teacher_student_assignments tsa WHERE tsa.teacher_id = t.id) as assignedStudentsCount,
                (SELECT COUNT(*) FROM results r
                  JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
                  WHERE tsa.teacher_id = t.id) as completedTestsCount,
                COALESCE((SELECT ROUND(AVG(r.percentage), 1) FROM results r
                  JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
                  WHERE tsa.teacher_id = t.id), 0) as avgStudentScore
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         ${where}
         ORDER BY t.id DESC`
      )
      .all(...params) as any[];

    res.json({
      teachers: rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) })),
    });
  });

  adminRouter.get('/teachers/next-code', (_req, res) => {
    const row = sqlite
      .prepare(`SELECT COALESCE(MAX(id), 0) as maxId FROM teachers`)
      .get() as { maxId: number };
    res.json({ teacherCode: generateTeacherCode(row.maxId + 1) });
  });

  adminRouter.post('/teachers', (req: AuthedRequest, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const department = String(req.body?.department || 'Computer Science').trim();
    const mobile = String(req.body?.mobile || '').trim();
    const email = String(req.body?.email || '').trim();
    const rawCode = String(req.body?.teacherCode || '').trim();
    const rawUsername = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();

    if (!fullName) {
      res.status(400).json({ error: 'Teacher name is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const nextSeq =
      ((sqlite.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM teachers`).get() as { m: number })
        .m || 0) + 1;
    const teacherCode = rawCode || generateTeacherCode(nextSeq);
    const username = rawUsername || teacherCode;

    try {
      let teacherId = 0;
      const tx = sqlite.transaction(() => {
        const uRes = sqlite
          .prepare(
            `INSERT INTO users (username, password_hash, role, full_name, email, mobile)
             VALUES (?, ?, 'teacher', ?, ?, ?)`
          )
          .run(username, hashPassword(password), fullName, email, mobile);
        const tRes = sqlite
          .prepare(
            `INSERT INTO teachers (user_id, teacher_code, department) VALUES (?, ?, ?)`
          )
          .run(Number(uRes.lastInsertRowid), teacherCode, department);
        teacherId = Number(tRes.lastInsertRowid);
      });
      tx();

      logActivity(
        req.session!.userId,
        'Institute Administrator',
        'admin',
        'Created Teacher',
        `Created teacher account ${fullName} (${teacherCode}).`
      );
      res.status(201).json({ id: teacherId, teacherCode, username, fullName });
    } catch (err: any) {
      if (String(err?.message).includes('UNIQUE')) {
        res.status(409).json({
          error: 'A teacher with that Teacher ID or Username already exists.',
        });
        return;
      }
      res.status(500).json({ error: 'Failed to create teacher account.' });
    }
  });

  adminRouter.put('/teachers/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const teacher = sqlite
      .prepare(`SELECT * FROM teachers WHERE id = ?`)
      .get(id) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    const fullName = String(req.body?.fullName || '').trim();
    const department = String(req.body?.department || teacher.department).trim();
    const email = String(req.body?.email ?? '').trim();
    const mobile = String(req.body?.mobile ?? '').trim();
    const isActive =
      req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : null;

    const tx = sqlite.transaction(() => {
      if (fullName) {
        sqlite
          .prepare(
            `UPDATE users SET full_name = ?, email = ?, mobile = ?, is_active = COALESCE(?, is_active) WHERE id = ?`
          )
          .run(fullName, email, mobile, isActive, teacher.user_id);
      } else if (isActive !== null) {
        sqlite
          .prepare(`UPDATE users SET is_active = ? WHERE id = ?`)
          .run(isActive, teacher.user_id);
      }
      sqlite
        .prepare(`UPDATE teachers SET department = ? WHERE id = ?`)
        .run(department, id);
    });
    tx();
    res.json({ success: true });
  });

  adminRouter.post('/teachers/:id/reset-password', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '').trim();
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const teacher = sqlite
      .prepare(`SELECT user_id, teacher_code FROM teachers WHERE id = ?`)
      .get(id) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    sqlite
      .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
      .run(hashPassword(newPassword), teacher.user_id);
    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Reset Teacher Password',
      `Reset password for ${teacher.teacher_code}.`
    );
    res.json({ success: true });
  });

  adminRouter.put('/teachers/:id/assignments', (req: AuthedRequest, res) => {
    const teacherId = Number(req.params.id);
    const studentIds: number[] = Array.isArray(req.body?.studentIds)
      ? req.body.studentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    const teacher = sqlite
      .prepare(`SELECT id, teacher_code FROM teachers WHERE id = ?`)
      .get(teacherId) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(`DELETE FROM teacher_student_assignments WHERE teacher_id = ?`)
        .run(teacherId);
      const upsert = sqlite.prepare(
        `INSERT INTO teacher_student_assignments (teacher_id, student_id)
         VALUES (?, ?)
         ON CONFLICT(student_id) DO UPDATE SET teacher_id = excluded.teacher_id, assigned_at = datetime('now')`
      );
      for (const sId of studentIds) {
        upsert.run(teacherId, sId);
      }
    });
    tx();

    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Updated Teacher Assignments',
      `Assigned ${studentIds.length} students to ${teacher.teacher_code}.`
    );
    res.json({ success: true, count: studentIds.length });
  });

  adminRouter.delete('/teachers/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const teacher = sqlite
      .prepare(`SELECT user_id, teacher_code FROM teachers WHERE id = ?`)
      .get(id) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    sqlite.prepare(`DELETE FROM users WHERE id = ?`).run(teacher.user_id);
    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Deleted Teacher',
      `Deleted teacher account ${teacher.teacher_code}.`
    );
    res.json({ success: true });
  });

  // ---- Subjects & Question Bank + PDF OCR Extraction ----
  adminRouter.get('/subjects', (_req, res) => {
    const rows = sqlite
      .prepare(
        `SELECT s.id, s.name, s.code, s.description,
                (SELECT COUNT(*) FROM questions q WHERE q.subject_id = s.id) as questionCount
         FROM subjects s
         ORDER BY s.name ASC`
      )
      .all();
    res.json({ subjects: rows });
  });

  adminRouter.post('/subjects', (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const code = String(req.body?.code || '').trim().toUpperCase();
    const description = String(req.body?.description || '').trim();
    if (!name || !code) {
      res.status(400).json({ error: 'Subject name and code are required.' });
      return;
    }
    try {
      const r = sqlite
        .prepare(`INSERT INTO subjects (name, code, description) VALUES (?, ?, ?)`)
        .run(name, code, description);
      res.status(201).json({ id: Number(r.lastInsertRowid), name, code, description });
    } catch {
      res.status(409).json({ error: 'Subject name or code already exists.' });
    }
  });

  adminRouter.get('/question-banks', (_req, res) => {
    const rows = sqlite
      .prepare(
        `SELECT qb.id, qb.title, qb.file_name as fileName, qb.subject_id as subjectId,
                s.name as subjectName, qb.created_at as createdAt,
                (SELECT COUNT(*) FROM questions q WHERE q.bank_id = qb.id) as questionCount
         FROM question_banks qb
         LEFT JOIN subjects s ON s.id = qb.subject_id
         ORDER BY qb.id DESC`
      )
      .all();
    res.json({ banks: rows });
  });

  adminRouter.post(
    '/question-banks/extract-pdf',
    upload.array('pdfs', 5),
    async (req: AuthedRequest, res) => {
      try {
        const files = (req.files as Express.Multer.File[]) || [];
        if (files.length === 0) {
          res.status(400).json({ error: 'Please select at least one PDF file to upload.' });
          return;
        }
        const defaultSubject = String(
          req.body?.defaultSubject || 'Computer Fundamentals'
        ).trim();
        const subjects = (
          sqlite.prepare(`SELECT name FROM subjects`).all() as { name: string }[]
        ).map((s) => s.name);

        const allDrafts = [];
        const fileNames: string[] = [];

        for (const file of files) {
          fileNames.push(file.originalname);
          const extracted = await extractQuestionsFromPdfBuffer(
            file.buffer,
            file.originalname,
            defaultSubject,
            subjects
          );
          allDrafts.push(...extracted);
        }

        res.json({
          fileNames,
          extractedCount: allDrafts.length,
          questions: allDrafts,
        });
      } catch (err: any) {
        console.error('PDF extraction error:', err);
        res.status(422).json({
          error:
            err?.message ||
            'Failed to extract questions from PDF. Ensure the PDF is readable and try again.',
        });
      }
    }
  );

  adminRouter.post('/question-banks/extract-text', async (req: AuthedRequest, res) => {
    try {
      const rawText = String(req.body?.rawText || '').trim();
      if (rawText.length < 20) {
        res.status(400).json({ error: 'Please paste question text (at least 20 characters).' });
        return;
      }
      const defaultSubject = String(
        req.body?.defaultSubject || 'Computer Fundamentals'
      ).trim();
      const subjects = (
        sqlite.prepare(`SELECT name FROM subjects`).all() as { name: string }[]
      ).map((s) => s.name);

      const questions = await extractQuestionsFromRawText(
        rawText,
        defaultSubject,
        subjects
      );
      res.json({ extractedCount: questions.length, questions });
    } catch (err: any) {
      res.status(422).json({
        error: err?.message || 'Failed to parse questions from text.',
      });
    }
  });

  adminRouter.post('/question-banks/save', (req: AuthedRequest, res) => {
    const bankTitle = String(req.body?.bankTitle || '').trim();
    const fileName = req.body?.fileName ? String(req.body.fileName).trim() : null;
    const publishImmediately = Boolean(req.body?.publishImmediately ?? true);
    const questions = Array.isArray(req.body?.questions) ? req.body.questions : [];

    if (!bankTitle) {
      res.status(400).json({ error: 'Question bank title is required.' });
      return;
    }
    if (questions.length === 0) {
      res.status(400).json({ error: 'At least one question is required to save.' });
      return;
    }

    const resolveSubjectId = (subjectName: string): number => {
      const clean = (subjectName || 'Computer Fundamentals').trim();
      const existing = sqlite
        .prepare(`SELECT id FROM subjects WHERE LOWER(name) = LOWER(?) LIMIT 1`)
        .get(clean) as { id: number } | undefined;
      if (existing) return existing.id;
      const code =
        clean
          .replace(/[^a-zA-Z0-9]/g, '')
          .slice(0, 4)
          .toUpperCase() +
        '-' +
        Math.floor(100 + Math.random() * 900);
      const r = sqlite
        .prepare(`INSERT INTO subjects (name, code, description) VALUES (?, ?, ?)`)
        .run(clean, code, `Auto-created subject for ${clean}`);
      return Number(r.lastInsertRowid);
    };

    let bankId = 0;
    const savedIds: number[] = [];

    const tx = sqlite.transaction(() => {
      const primarySubjectId = resolveSubjectId(
        questions[0]?.subjectName || 'Computer Fundamentals'
      );
      const bRes = sqlite
        .prepare(
          `INSERT INTO question_banks (title, file_name, subject_id, uploaded_by) VALUES (?, ?, ?, ?)`
        )
        .run(bankTitle, fileName, primarySubjectId, req.session!.userId);
      bankId = Number(bRes.lastInsertRowid);

      const insQ = sqlite.prepare(
        `INSERT INTO questions (bank_id, subject_id, chapter, topic, difficulty, question_number, question_text, correct_option, explanation, is_published)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insOpt = sqlite.prepare(
        `INSERT INTO question_options (question_id, option_key, option_text) VALUES (?, ?, ?)`
      );

      questions.forEach((q: any, idx: number) => {
        const qText = String(q.questionText || '').trim();
        if (!qText) return;
        const subjectId = resolveSubjectId(q.subjectName || 'Computer Fundamentals');
        const correct = ['A', 'B', 'C', 'D'].includes(q.correctOption)
          ? q.correctOption
          : null;
        const diff = ['easy', 'medium', 'hard'].includes(q.difficulty)
          ? q.difficulty
          : 'medium';

        const qr = insQ.run(
          bankId,
          subjectId,
          String(q.chapter || 'General').trim(),
          String(q.topic || 'Fundamentals').trim(),
          diff,
          Number(q.questionNumber || idx + 1),
          qText,
          correct,
          String(q.explanation || '').trim(),
          publishImmediately && correct ? 1 : 0
        );
        const qId = Number(qr.lastInsertRowid);
        savedIds.push(qId);

        const opts = q.options || {};
        (['A', 'B', 'C', 'D'] as OptionKey[]).forEach((k) => {
          insOpt.run(qId, k, String(opts[k] || '').trim());
        });
      });
    });

    tx();

    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Saved Question Bank',
      `Saved ${savedIds.length} structured questions in "${bankTitle}"${fileName ? ` (${fileName})` : ''}.`
    );

    res.status(201).json({
      bankId,
      savedCount: savedIds.length,
      questionIds: savedIds,
    });
  });

  adminRouter.get('/questions', (req, res) => {
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
    const bankId = req.query.bankId ? Number(req.query.bankId) : null;
    const difficulty = String(req.query.difficulty || '');
    const published = String(req.query.published || 'all');
    const search = String(req.query.search || '').trim();

    const where: string[] = ['1=1'];
    const params: any[] = [];

    if (subjectId) {
      where.push('q.subject_id = ?');
      params.push(subjectId);
    }
    if (bankId) {
      where.push('q.bank_id = ?');
      params.push(bankId);
    }
    if (['easy', 'medium', 'hard'].includes(difficulty)) {
      where.push('q.difficulty = ?');
      params.push(difficulty);
    }
    if (published === 'published') where.push('q.is_published = 1');
    else if (published === 'draft') where.push('q.is_published = 0');
    if (search) {
      where.push('(q.question_text LIKE ? OR q.chapter LIKE ? OR q.topic LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const rows = sqlite
      .prepare(
        `SELECT q.id, q.bank_id as bankId, qb.title as bankTitle, q.subject_id as subjectId,
                s.name as subjectName, q.chapter, q.topic, q.difficulty,
                q.question_number as questionNumber, q.question_text as questionText,
                q.correct_option as correctOption, q.explanation, q.is_published as isPublished,
                q.created_at as createdAt
         FROM questions q
         JOIN subjects s ON s.id = q.subject_id
         LEFT JOIN question_banks qb ON qb.id = q.bank_id
         WHERE ${where.join(' AND ')}
         ORDER BY q.id DESC`
      )
      .all(...params) as any[];

    const optStmt = sqlite.prepare(
      `SELECT option_key as optionKey, option_text as optionText FROM question_options WHERE question_id = ? ORDER BY option_key ASC`
    );

    res.json({
      questions: rows.map((r) => ({
        ...r,
        isPublished: Boolean(r.isPublished),
        options: optStmt.all(r.id),
      })),
    });
  });

  adminRouter.post('/questions', (req: AuthedRequest, res) => {
    const subjectId = Number(req.body?.subjectId);
    const questionText = String(req.body?.questionText || '').trim();
    const options = req.body?.options || {};
    const correctOption = ['A', 'B', 'C', 'D'].includes(req.body?.correctOption)
      ? req.body.correctOption
      : null;

    if (!subjectId || !questionText) {
      res.status(400).json({ error: 'Subject and question text are required.' });
      return;
    }

    let qId = 0;
    const tx = sqlite.transaction(() => {
      const r = sqlite
        .prepare(
          `INSERT INTO questions (bank_id, subject_id, chapter, topic, difficulty, question_text, correct_option, explanation, is_published)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          req.body?.bankId ? Number(req.body.bankId) : null,
          subjectId,
          String(req.body?.chapter || 'General').trim(),
          String(req.body?.topic || 'Fundamentals').trim(),
          ['easy', 'medium', 'hard'].includes(req.body?.difficulty)
            ? req.body.difficulty
            : 'medium',
          questionText,
          correctOption,
          String(req.body?.explanation || '').trim(),
          req.body?.isPublished !== false && correctOption ? 1 : 0
        );
      qId = Number(r.lastInsertRowid);
      const insOpt = sqlite.prepare(
        `INSERT INTO question_options (question_id, option_key, option_text) VALUES (?, ?, ?)`
      );
      (['A', 'B', 'C', 'D'] as OptionKey[]).forEach((k) => {
        insOpt.run(qId, k, String(options[k] || '').trim());
      });
    });
    tx();

    res.status(201).json({ id: qId });
  });

  adminRouter.put('/questions/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = sqlite
      .prepare(`SELECT * FROM questions WHERE id = ?`)
      .get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }

    const correctOption =
      req.body?.correctOption === null || req.body?.correctOption === ''
        ? null
        : ['A', 'B', 'C', 'D'].includes(req.body?.correctOption)
        ? req.body.correctOption
        : existing.correct_option;

    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `UPDATE questions
           SET subject_id = ?, chapter = ?, topic = ?, difficulty = ?,
               question_text = ?, correct_option = ?, explanation = ?, is_published = ?
           WHERE id = ?`
        )
        .run(
          req.body?.subjectId ? Number(req.body.subjectId) : existing.subject_id,
          req.body?.chapter !== undefined ? String(req.body.chapter).trim() : existing.chapter,
          req.body?.topic !== undefined ? String(req.body.topic).trim() : existing.topic,
          ['easy', 'medium', 'hard'].includes(req.body?.difficulty)
            ? req.body.difficulty
            : existing.difficulty,
          req.body?.questionText !== undefined
            ? String(req.body.questionText).trim()
            : existing.question_text,
          correctOption,
          req.body?.explanation !== undefined
            ? String(req.body.explanation).trim()
            : existing.explanation,
          req.body?.isPublished !== undefined
            ? req.body.isPublished
              ? 1
              : 0
            : existing.is_published,
          id
        );

      if (req.body?.options && typeof req.body.options === 'object') {
        const upOpt = sqlite.prepare(
          `INSERT INTO question_options (question_id, option_key, option_text)
           VALUES (?, ?, ?)
           ON CONFLICT(question_id, option_key) DO UPDATE SET option_text = excluded.option_text`
        );
        (['A', 'B', 'C', 'D'] as OptionKey[]).forEach((k) => {
          if (req.body.options[k] !== undefined) {
            upOpt.run(id, k, String(req.body.options[k]).trim());
          }
        });
      }
    });
    tx();
    res.json({ success: true });
  });

  adminRouter.delete('/questions/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    sqlite.prepare(`DELETE FROM questions WHERE id = ?`).run(id);
    res.json({ success: true });
  });

  // ---- Examination Management ----
  adminRouter.get('/exams', (_req, res) => {
    const rows = sqlite
      .prepare(
        `SELECT e.id, e.title, e.description, e.subject_id as subjectId, sub.name as subjectName,
                e.duration_minutes as durationMinutes, e.marks_per_question as marksPerQuestion,
                e.total_marks as totalMarks, e.negative_marking as negativeMarking,
                e.start_date as startDate, e.end_date as endDate,
                e.assignment_type as assignmentType, e.target_course as targetCourse,
                e.is_published as isPublished, e.allow_answer_review as allowAnswerReview,
                e.created_at as createdAt,
                (SELECT COUNT(*) FROM examination_questions eq WHERE eq.examination_id = e.id) as questionCount,
                (SELECT COUNT(*) FROM results r WHERE r.examination_id = e.id) as attemptCount,
                COALESCE((SELECT ROUND(AVG(r.percentage), 1) FROM results r WHERE r.examination_id = e.id), 0) as avgPercentage
         FROM examinations e
         JOIN subjects sub ON sub.id = e.subject_id
         ORDER BY e.id DESC`
      )
      .all() as any[];

    const getAssigned = sqlite.prepare(
      `SELECT student_id FROM examination_assignments WHERE examination_id = ?`
    );

    res.json({
      exams: rows.map((r) => ({
        ...r,
        isPublished: Boolean(r.isPublished),
        allowAnswerReview: Boolean(r.allowAnswerReview),
        targetStudentIds: (getAssigned.all(r.id) as { student_id: number }[]).map(
          (a) => a.student_id
        ),
      })),
    });
  });

  adminRouter.post('/exams', (req: AuthedRequest, res) => {
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const subjectId = Number(req.body?.subjectId);
    const durationMinutes = Math.max(5, Number(req.body?.durationMinutes || 30));
    const marksPerQuestion = Math.max(0.25, Number(req.body?.marksPerQuestion || 1));
    const negativeMarking = Math.max(0, Number(req.body?.negativeMarking || 0));
    const startDate = String(req.body?.startDate || new Date().toISOString());
    const endDate = String(
      req.body?.endDate || new Date(Date.now() + 30 * 86400 * 1000).toISOString()
    );
    const assignmentType = ['all', 'course', 'selected'].includes(req.body?.assignmentType)
      ? req.body.assignmentType
      : 'all';
    const targetCourse = req.body?.targetCourse
      ? String(req.body.targetCourse).trim()
      : null;
    const targetStudentIds: number[] = Array.isArray(req.body?.targetStudentIds)
      ? req.body.targetStudentIds.map(Number)
      : [];
    const questionIds: number[] = Array.isArray(req.body?.questionIds)
      ? req.body.questionIds.map(Number).filter((n: number) => n > 0)
      : [];
    const isPublished = Boolean(req.body?.isPublished ?? true);
    const allowAnswerReview = Boolean(req.body?.allowAnswerReview ?? true);

    if (!title || !subjectId) {
      res.status(400).json({ error: 'Examination title and subject are required.' });
      return;
    }
    if (questionIds.length === 0) {
      res.status(400).json({ error: 'Please select at least one question for this examination.' });
      return;
    }

    const totalMarks = round2(questionIds.length * marksPerQuestion);
    let examId = 0;

    const tx = sqlite.transaction(() => {
      const r = sqlite
        .prepare(
          `INSERT INTO examinations (title, description, subject_id, duration_minutes, marks_per_question, total_marks, negative_marking, start_date, end_date, assignment_type, target_course, is_published, allow_answer_review, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          title,
          description,
          subjectId,
          durationMinutes,
          marksPerQuestion,
          totalMarks,
          negativeMarking,
          startDate,
          endDate,
          assignmentType,
          targetCourse,
          isPublished ? 1 : 0,
          allowAnswerReview ? 1 : 0,
          req.session!.userId
        );
      examId = Number(r.lastInsertRowid);

      const insEQ = sqlite.prepare(
        `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
      );
      questionIds.forEach((qId, idx) => insEQ.run(examId, qId, idx + 1));

      if (assignmentType === 'selected' && targetStudentIds.length > 0) {
        const insEA = sqlite.prepare(
          `INSERT OR IGNORE INTO examination_assignments (examination_id, student_id) VALUES (?, ?)`
        );
        targetStudentIds.forEach((sId) => insEA.run(examId, sId));
      }

      if (isPublished) {
        let userIds: number[] = [];
        if (assignmentType === 'all') {
          userIds = (
            sqlite.prepare(`SELECT user_id FROM students`).all() as { user_id: number }[]
          ).map((u) => u.user_id);
        } else if (assignmentType === 'course' && targetCourse) {
          userIds = (
            sqlite
              .prepare(`SELECT user_id FROM students WHERE LOWER(course) = LOWER(?)`)
              .all(targetCourse) as { user_id: number }[]
          ).map((u) => u.user_id);
        } else if (assignmentType === 'selected' && targetStudentIds.length > 0) {
          const placeholders = targetStudentIds.map(() => '?').join(',');
          userIds = (
            sqlite
              .prepare(`SELECT user_id FROM students WHERE id IN (${placeholders})`)
              .all(...targetStudentIds) as { user_id: number }[]
          ).map((u) => u.user_id);
        }
        const insN = sqlite.prepare(
          `INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, 'exam_assigned')`
        );
        userIds.forEach((uId) =>
          insN.run(
            uId,
            'New Examination Assigned',
            `"${title}" (${durationMinutes} mins, ${totalMarks} marks) is now available.`
          )
        );
      }
    });

    tx();
    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      isPublished ? 'Published Examination' : 'Created Draft Examination',
      `Created "${title}" with ${questionIds.length} questions (${totalMarks} marks).`
    );

    res.status(201).json({ id: examId, totalMarks });
  });

  adminRouter.put('/exams/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = sqlite
      .prepare(`SELECT * FROM examinations WHERE id = ?`)
      .get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Examination not found.' });
      return;
    }

    const isPublished =
      req.body?.isPublished !== undefined
        ? req.body.isPublished
          ? 1
          : 0
        : existing.is_published;
    const allowAnswerReview =
      req.body?.allowAnswerReview !== undefined
        ? req.body.allowAnswerReview
          ? 1
          : 0
        : existing.allow_answer_review;

    sqlite
      .prepare(
        `UPDATE examinations
         SET title = ?, description = ?, duration_minutes = ?, negative_marking = ?,
             start_date = ?, end_date = ?, is_published = ?, allow_answer_review = ?
         WHERE id = ?`
      )
      .run(
        req.body?.title ? String(req.body.title).trim() : existing.title,
        req.body?.description !== undefined
          ? String(req.body.description).trim()
          : existing.description,
        req.body?.durationMinutes
          ? Math.max(5, Number(req.body.durationMinutes))
          : existing.duration_minutes,
        req.body?.negativeMarking !== undefined
          ? Math.max(0, Number(req.body.negativeMarking))
          : existing.negative_marking,
        req.body?.startDate || existing.start_date,
        req.body?.endDate || existing.end_date,
        isPublished,
        allowAnswerReview,
        id
      );

    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Updated Examination',
      `Updated "${existing.title}" (Published: ${isPublished ? 'Yes' : 'No'}).`
    );
    res.json({ success: true });
  });

  adminRouter.delete('/exams/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    sqlite.prepare(`DELETE FROM examinations WHERE id = ?`).run(id);
    res.json({ success: true });
  });

  // ---- Student Performance Monitoring & Results ----
  adminRouter.get('/results', (req, res) => {
    const studentName = String(req.query.studentName || '').trim();
    const studentCode = String(req.query.studentCode || '').trim();
    const teacherId = req.query.teacherId ? Number(req.query.teacherId) : null;
    const examId = req.query.examId ? Number(req.query.examId) : null;
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();

    const where: string[] = ['1=1'];
    const params: any[] = [];

    if (studentName) {
      where.push(`su.full_name LIKE ?`);
      params.push(`%${studentName}%`);
    }
    if (studentCode) {
      where.push(`s.student_code LIKE ?`);
      params.push(`%${studentCode}%`);
    }
    if (teacherId) {
      where.push(`tsa.teacher_id = ?`);
      params.push(teacherId);
    }
    if (examId) {
      where.push(`r.examination_id = ?`);
      params.push(examId);
    }
    if (subjectId) {
      where.push(`e.subject_id = ?`);
      params.push(subjectId);
    }
    if (dateFrom) {
      where.push(`substr(COALESCE(se.submitted_at, r.created_at), 1, 10) >= ?`);
      params.push(dateFrom);
    }
    if (dateTo) {
      where.push(`substr(COALESCE(se.submitted_at, r.created_at), 1, 10) <= ?`);
      params.push(dateTo);
    }

    const rows = sqlite
      .prepare(
        `SELECT r.student_examination_id as attemptId, r.examination_id as examId,
                e.title as examTitle, sub.name as subjectName,
                r.student_id as studentId, su.full_name as studentName,
                s.student_code as studentCode, s.course,
                tsa.teacher_id as teacherId, COALESCE(tu.full_name, 'Unassigned') as teacherName,
                r.total_questions as totalQuestions, r.correct_count as correctCount,
                r.incorrect_count as incorrectCount, r.skipped_count as skippedCount,
                r.marks_obtained as marksObtained, r.total_marks as totalMarks,
                r.percentage, r.accuracy, r.time_taken_seconds as timeTakenSeconds,
                COALESCE(se.submitted_at, r.created_at) as submittedAt,
                e.allow_answer_review as allowAnswerReview
         FROM results r
         JOIN student_examinations se ON se.id = r.student_examination_id
         JOIN examinations e ON e.id = r.examination_id
         JOIN subjects sub ON sub.id = e.subject_id
         JOIN students s ON s.id = r.student_id
         JOIN users su ON su.id = s.user_id
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         LEFT JOIN teachers t ON t.id = tsa.teacher_id
         LEFT JOIN users tu ON tu.id = t.user_id
         WHERE ${where.join(' AND ')}
         ORDER BY COALESCE(se.submitted_at, r.created_at) DESC`
      )
      .all(...params) as any[];

    res.json({
      results: rows.map((r) => ({
        ...r,
        allowAnswerReview: Boolean(r.allowAnswerReview),
      })),
    });
  });

  adminRouter.get('/results/:attemptId', (req, res) => {
    const attemptId = Number(req.params.attemptId);
    const report = getDetailedResultByAttemptId(attemptId, true);
    if (!report) {
      res.status(404).json({ error: 'Examination result not found.' });
      return;
    }
    res.json({ report });
  });

  // ---- Activity Logs, Password Requests & Settings ----
  adminRouter.get('/activity-logs', (_req, res) => {
    const logs = sqlite
      .prepare(
        `SELECT id, actor_name as actorName, actor_role as actorRole, action, details, created_at as createdAt
         FROM activity_logs ORDER BY id DESC LIMIT 100`
      )
      .all();
    res.json({ logs });
  });

  adminRouter.get('/password-requests', (_req, res) => {
    const requests = sqlite
      .prepare(
        `SELECT id, username_or_code as usernameOrCode, role, full_name as fullName, note, status, created_at as createdAt
         FROM password_reset_requests ORDER BY id DESC LIMIT 50`
      )
      .all();
    res.json({ requests });
  });

  adminRouter.post('/password-requests/:id/resolve', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '').trim();
    const requestRow = sqlite
      .prepare(`SELECT * FROM password_reset_requests WHERE id = ?`)
      .get(id) as any;
    if (!requestRow) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    if (newPassword.length >= 6) {
      const targetUser = sqlite
        .prepare(
          `SELECT u.id FROM users u
           LEFT JOIN students s ON s.user_id = u.id
           LEFT JOIN teachers t ON t.user_id = u.id
           WHERE LOWER(u.username) = LOWER(?) OR LOWER(s.student_code) = LOWER(?) OR LOWER(t.teacher_code) = LOWER(?)
           LIMIT 1`
        )
        .get(
          requestRow.username_or_code,
          requestRow.username_or_code,
          requestRow.username_or_code
        ) as { id: number } | undefined;
      if (targetUser) {
        sqlite
          .prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
          .run(hashPassword(newPassword), targetUser.id);
      }
    }

    sqlite
      .prepare(`UPDATE password_reset_requests SET status = 'resolved' WHERE id = ?`)
      .run(id);
    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Resolved Password Request',
      `Resolved password reset request for ${requestRow.username_or_code}.`
    );
    res.json({ success: true });
  });

  adminRouter.get('/settings', (_req, res) => {
    res.json({
      leaderboardEnabled: getSetting('leaderboard_enabled', 'true') === 'true',
      instituteName: getSetting('institute_name', 'SUPER SONIC COMPUTERS EDUCATION'),
    });
  });

  adminRouter.put('/settings', (req: AuthedRequest, res) => {
    if (req.body?.leaderboardEnabled !== undefined) {
      setSetting(
        'leaderboard_enabled',
        req.body.leaderboardEnabled ? 'true' : 'false'
      );
    }
    logActivity(
      req.session!.userId,
      'Institute Administrator',
      'admin',
      'Updated Settings',
      `Leaderboard visibility set to ${getSetting('leaderboard_enabled', 'true')}.`
    );
    res.json({
      leaderboardEnabled: getSetting('leaderboard_enabled', 'true') === 'true',
      instituteName: getSetting('institute_name', 'SUPER SONIC COMPUTERS EDUCATION'),
    });
  });

  router.use('/admin', adminRouter);

  // ==================== TEACHER PORTAL ROUTES ====================
  const teacherRouter = Router();
  teacherRouter.use(requireAuth, requireRole('teacher'));

  teacherRouter.get('/dashboard', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;

    const assignedStudents = sqlite
      .prepare(
        `SELECT s.id, s.student_code as studentCode, u.full_name as fullName, s.course,
                (SELECT COUNT(*) FROM results r WHERE r.student_id = s.id) as testsCompleted,
                COALESCE((SELECT ROUND(AVG(r.percentage), 1) FROM results r WHERE r.student_id = s.id), 0) as avgPercentage
         FROM teacher_student_assignments tsa
         JOIN students s ON s.id = tsa.student_id
         JOIN users u ON u.id = s.user_id
         WHERE tsa.teacher_id = ?`
      )
      .all(teacherId) as any[];

    const testsCompleted = assignedStudents.reduce(
      (sum, s) => sum + Number(s.testsCompleted),
      0
    );
    const testedStudents = assignedStudents.filter((s) => s.testsCompleted > 0);
    const avgPerformance =
      testedStudents.length > 0
        ? round2(
            testedStudents.reduce((sum, s) => sum + Number(s.avgPercentage), 0) /
              testedStudents.length
          )
        : 0;
    const studentsRequiringImprovement = testedStudents.filter(
      (s) => Number(s.avgPercentage) < 65
    );

    const recentResults = sqlite
      .prepare(
        `SELECT r.student_examination_id as attemptId, r.examination_id as examId,
                e.title as examTitle, sub.name as subjectName,
                r.student_id as studentId, su.full_name as studentName,
                s.student_code as studentCode, s.course,
                r.total_questions as totalQuestions, r.correct_count as correctCount,
                r.incorrect_count as incorrectCount, r.skipped_count as skippedCount,
                r.marks_obtained as marksObtained, r.total_marks as totalMarks,
                r.percentage, r.accuracy, r.time_taken_seconds as timeTakenSeconds,
                COALESCE(se.submitted_at, r.created_at) as submittedAt,
                e.allow_answer_review as allowAnswerReview
         FROM results r
         JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
         JOIN student_examinations se ON se.id = r.student_examination_id
         JOIN examinations e ON e.id = r.examination_id
         JOIN subjects sub ON sub.id = e.subject_id
         JOIN students s ON s.id = r.student_id
         JOIN users su ON su.id = s.user_id
         WHERE tsa.teacher_id = ?
         ORDER BY COALESCE(se.submitted_at, r.created_at) DESC
         LIMIT 10`
      )
      .all(teacherId);

    const subjectPerformance = sqlite
      .prepare(
        `SELECT sub.name as subjectName,
                COUNT(r.id) as attempts,
                ROUND(AVG(r.percentage), 1) as avgPercentage
         FROM results r
         JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
         JOIN examinations e ON e.id = r.examination_id
         JOIN subjects sub ON sub.id = e.subject_id
         WHERE tsa.teacher_id = ?
         GROUP BY sub.id`
      )
      .all(teacherId);

    res.json({
      stats: {
        totalAssignedStudents: assignedStudents.length,
        testsCompleted,
        avgPerformance,
        requiringImprovementCount: studentsRequiringImprovement.length,
      },
      studentsRequiringImprovement,
      recentResults,
      subjectPerformance,
    });
  });

  teacherRouter.get('/students', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;
    const search = String(req.query.search || '').trim();
    const whereSearch = search
      ? `AND (u.full_name LIKE ? OR s.student_code LIKE ? OR s.course LIKE ?)`
      : '';
    const params = search
      ? [teacherId, `%${search}%`, `%${search}%`, `%${search}%`]
      : [teacherId];

    const rows = sqlite
      .prepare(
        `SELECT s.id, s.user_id as userId, s.student_code as studentCode, s.course, s.created_at as createdAt,
                u.full_name as fullName, u.username, u.email, u.mobile, u.is_active as isActive,
                tsa.teacher_id as teacherId,
                (SELECT COUNT(*) FROM results r WHERE r.student_id = s.id) as testsCompleted,
                COALESCE((SELECT ROUND(AVG(r.percentage), 1) FROM results r WHERE r.student_id = s.id), 0) as avgPercentage,
                (SELECT r.percentage FROM results r WHERE r.student_id = s.id ORDER BY r.created_at DESC LIMIT 1) as latestPercentage
         FROM teacher_student_assignments tsa
         JOIN students s ON s.id = tsa.student_id
         JOIN users u ON u.id = s.user_id
         WHERE tsa.teacher_id = ? ${whereSearch}
         ORDER BY u.full_name ASC`
      )
      .all(...params) as any[];

    res.json({
      students: rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) })),
    });
  });

  teacherRouter.get('/students/:studentId', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;
    const studentId = Number(req.params.studentId);

    // STRICT BACKEND OWNERSHIP CHECK: Teacher may ONLY access assigned students
    const assigned = sqlite
      .prepare(
        `SELECT 1 FROM teacher_student_assignments WHERE teacher_id = ? AND student_id = ?`
      )
      .get(teacherId, studentId);
    if (!assigned) {
      res.status(403).json({
        error: 'Access denied. This student is not assigned to your roster.',
      });
      return;
    }

    const data = getStudentFullAnalytics(studentId);
    res.json(data);
  });

  teacherRouter.post('/students/:studentId/remarks', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;
    const studentId = Number(req.params.studentId);
    const remark = String(req.body?.remark || '').trim();

    if (!remark || remark.length > 1000) {
      res.status(400).json({ error: 'Please enter an academic remark (1-1000 characters).' });
      return;
    }

    const assigned = sqlite
      .prepare(
        `SELECT 1 FROM teacher_student_assignments WHERE teacher_id = ? AND student_id = ?`
      )
      .get(teacherId, studentId);
    if (!assigned) {
      res.status(403).json({
        error: 'Access denied. You can only add remarks for your assigned students.',
      });
      return;
    }

    const r = sqlite
      .prepare(
        `INSERT INTO teacher_remarks (teacher_id, student_id, remark) VALUES (?, ?, ?)`
      )
      .run(teacherId, studentId, remark);

    const teacherUser = sqlite
      .prepare(`SELECT full_name FROM users WHERE id = ?`)
      .get(req.session!.userId) as { full_name: string };

    logActivity(
      req.session!.userId,
      teacherUser.full_name,
      'teacher',
      'Added Academic Remark',
      `Added private academic remark for student #${studentId}.`
    );

    res.status(201).json({
      id: Number(r.lastInsertRowid),
      teacherId,
      teacherName: teacherUser.full_name,
      studentId,
      remark,
      createdAt: new Date().toISOString(),
    });
  });

  teacherRouter.get('/results', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;
    const search = String(req.query.search || '').trim();
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;

    const where: string[] = ['tsa.teacher_id = ?'];
    const params: any[] = [teacherId];

    if (search) {
      where.push(`(su.full_name LIKE ? OR s.student_code LIKE ? OR e.title LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (subjectId) {
      where.push(`e.subject_id = ?`);
      params.push(subjectId);
    }

    const rows = sqlite
      .prepare(
        `SELECT r.student_examination_id as attemptId, r.examination_id as examId,
                e.title as examTitle, sub.name as subjectName,
                r.student_id as studentId, su.full_name as studentName,
                s.student_code as studentCode, s.course,
                tsa.teacher_id as teacherId, tu.full_name as teacherName,
                r.total_questions as totalQuestions, r.correct_count as correctCount,
                r.incorrect_count as incorrectCount, r.skipped_count as skippedCount,
                r.marks_obtained as marksObtained, r.total_marks as totalMarks,
                r.percentage, r.accuracy, r.time_taken_seconds as timeTakenSeconds,
                COALESCE(se.submitted_at, r.created_at) as submittedAt,
                e.allow_answer_review as allowAnswerReview
         FROM results r
         JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
         JOIN teachers t ON t.id = tsa.teacher_id
         JOIN users tu ON tu.id = t.user_id
         JOIN student_examinations se ON se.id = r.student_examination_id
         JOIN examinations e ON e.id = r.examination_id
         JOIN subjects sub ON sub.id = e.subject_id
         JOIN students s ON s.id = r.student_id
         JOIN users su ON su.id = s.user_id
         WHERE ${where.join(' AND ')}
         ORDER BY COALESCE(se.submitted_at, r.created_at) DESC`
      )
      .all(...params);

    const subjects = sqlite
      .prepare(`SELECT id, name, code FROM subjects ORDER BY name ASC`)
      .all();

    res.json({ results: rows, subjects });
  });

  teacherRouter.get('/results/:attemptId', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;
    const attemptId = Number(req.params.attemptId);

    const ownership = sqlite
      .prepare(
        `SELECT 1
         FROM student_examinations se
         JOIN teacher_student_assignments tsa ON tsa.student_id = se.student_id
         WHERE se.id = ? AND tsa.teacher_id = ?`
      )
      .get(attemptId, teacherId);

    if (!ownership) {
      res.status(403).json({
        error: 'Access denied. You may only inspect results for your assigned students.',
      });
      return;
    }

    const report = getDetailedResultByAttemptId(attemptId, true);
    if (!report) {
      res.status(404).json({ error: 'Result not found.' });
      return;
    }
    res.json({ report });
  });

  router.use('/teacher', teacherRouter);

  // ==================== STUDENT PORTAL ROUTES ====================
  const studentRouter = Router();
  studentRouter.use(requireAuth, requireRole('student'));

  function getAssignedExamsForStudent(studentId: number, studentCourse: string) {
    const exams = sqlite
      .prepare(
        `SELECT e.id, e.title, e.description, e.subject_id as subjectId, sub.name as subjectName,
                e.duration_minutes as durationMinutes, e.marks_per_question as marksPerQuestion,
                e.total_marks as totalMarks, e.negative_marking as negativeMarking,
                e.start_date as startDate, e.end_date as endDate,
                e.assignment_type as assignmentType, e.target_course as targetCourse,
                e.allow_answer_review as allowAnswerReview,
                (SELECT COUNT(*) FROM examination_questions eq WHERE eq.examination_id = e.id) as questionCount,
                se.id as attemptId, se.status as attemptStatus, se.started_at as startedAt,
                se.submitted_at as submittedAt,
                r.marks_obtained as marksObtained, r.percentage as percentage
         FROM examinations e
         JOIN subjects sub ON sub.id = e.subject_id
         LEFT JOIN student_examinations se ON se.examination_id = e.id AND se.student_id = ?
         LEFT JOIN results r ON r.student_examination_id = se.id
         WHERE e.is_published = 1
           AND (
             e.assignment_type = 'all'
             OR (e.assignment_type = 'course' AND LOWER(e.target_course) = LOWER(?))
             OR (e.assignment_type = 'selected' AND EXISTS (
                 SELECT 1 FROM examination_assignments ea WHERE ea.examination_id = e.id AND ea.student_id = ?
             ))
           )
         ORDER BY e.id DESC`
      )
      .all(studentId, studentCourse, studentId) as any[];

    const now = Date.now();
    return exams.map((e) => {
      let status: 'available' | 'in_progress' | 'completed' | 'upcoming' | 'expired' =
        'available';
      if (e.attemptStatus === 'submitted') {
        status = 'completed';
      } else if (e.attemptStatus === 'in_progress') {
        const startedMs = new Date(e.startedAt).getTime();
        const expiresMs = startedMs + Number(e.durationMinutes) * 60 * 1000;
        if (now >= expiresMs) {
          // Auto-finalize expired in-progress attempt cleanly
          finalizeAttempt(e.attemptId);
          status = 'completed';
        } else {
          status = 'in_progress';
        }
      } else {
        const startMs = new Date(e.startDate).getTime();
        const endMs = new Date(e.endDate).getTime();
        if (now < startMs) status = 'upcoming';
        else if (now > endMs) status = 'expired';
      }
      return {
        ...e,
        allowAnswerReview: Boolean(e.allowAnswerReview),
        status,
      };
    });
  }

  studentRouter.get('/dashboard', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const analytics = getStudentFullAnalytics(studentId);
    if (!analytics) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }
    const exams = getAssignedExamsForStudent(studentId, analytics.profile.course);
    const availableCount = exams.filter(
      (e) => e.status === 'available' || e.status === 'in_progress'
    ).length;

    const notifications = sqlite
      .prepare(
        `SELECT id, title, message, type, is_read as isRead, created_at as createdAt
         FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 15`
      )
      .all(req.session!.userId) as any[];

    const leaderboardEnabled = getSetting('leaderboard_enabled', 'true') === 'true';
    const leaderboard = leaderboardEnabled
      ? sqlite
          .prepare(
            `SELECT s.id as studentId, s.student_code as studentCode, u.full_name as studentName,
                    s.course, COUNT(r.id) as testsCompleted, ROUND(AVG(r.percentage), 1) as avgPercentage
             FROM students s
             JOIN users u ON u.id = s.user_id
             JOIN results r ON r.student_id = s.id
             GROUP BY s.id
             ORDER BY avgPercentage DESC
             LIMIT 5`
          )
          .all()
      : [];

    res.json({
      profile: analytics.profile,
      stats: {
        availableExams: availableCount,
        completedExams: analytics.profile.testsCompleted,
        avgPercentage: analytics.profile.avgPercentage,
        avgAccuracy: analytics.profile.avgAccuracy,
        latestResult: analytics.history[0] || null,
      },
      exams,
      history: analytics.history,
      scoreTrend: analytics.scoreTrend,
      subjectPerformance: analytics.subjectPerformance,
      notifications: notifications.map((n) => ({ ...n, isRead: Boolean(n.isRead) })),
      leaderboardEnabled,
      leaderboard,
    });
  });

  studentRouter.post('/notifications/read-all', (req: AuthedRequest, res) => {
    sqlite
      .prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`)
      .run(req.session!.userId);
    res.json({ success: true });
  });

  studentRouter.get('/exams', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const stu = sqlite
      .prepare(`SELECT course FROM students WHERE id = ?`)
      .get(studentId) as { course: string };
    const exams = getAssignedExamsForStudent(studentId, stu.course);
    res.json({ exams });
  });

  studentRouter.post('/exams/:examId/start', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const examId = Number(req.params.examId);
    const stu = sqlite
      .prepare(`SELECT course FROM students WHERE id = ?`)
      .get(studentId) as { course: string };

    const assignedExams = getAssignedExamsForStudent(studentId, stu.course);
    const exam = assignedExams.find((e) => e.id === examId);
    if (!exam) {
      res.status(403).json({
        error: 'Access denied. This examination is not assigned to you or is unpublished.',
      });
      return;
    }
    if (exam.status === 'completed') {
      res.status(409).json({
        error: 'You have already submitted this examination.',
        attemptId: exam.attemptId,
      });
      return;
    }
    if (exam.status === 'upcoming' || exam.status === 'expired') {
      res.status(403).json({
        error: `This examination is currently ${exam.status}.`,
      });
      return;
    }

    let attempt = sqlite
      .prepare(
        `SELECT * FROM student_examinations WHERE examination_id = ? AND student_id = ?`
      )
      .get(examId, studentId) as any;

    if (!attempt) {
      const startedIso = new Date().toISOString();
      const r = sqlite
        .prepare(
          `INSERT INTO student_examinations (examination_id, student_id, status, started_at)
           VALUES (?, ?, 'in_progress', ?)`
        )
        .run(examId, studentId, startedIso);
      attempt = sqlite
        .prepare(`SELECT * FROM student_examinations WHERE id = ?`)
        .get(Number(r.lastInsertRowid));
    }

    const startedMs = new Date(attempt.started_at).getTime();
    const expiresMs = startedMs + Number(exam.durationMinutes) * 60 * 1000;
    const remainingSeconds = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));

    if (remainingSeconds <= 0) {
      finalizeAttempt(attempt.id);
      res.status(409).json({
        error: 'Examination time expired and your attempt has been submitted automatically.',
        attemptId: attempt.id,
      });
      return;
    }

    // CRITICAL INTEGRITY RULE: NEVER return correct_option or explanation before submission!
    const qRows = sqlite
      .prepare(
        `SELECT eq.question_order as questionOrder, q.id as questionId, q.question_text as questionText,
                q.chapter, q.topic, q.difficulty, sub.name as subjectName,
                sa.selected_option as selectedOption, sa.is_marked_for_review as isMarkedForReview
         FROM examination_questions eq
         JOIN questions q ON q.id = eq.question_id
         JOIN subjects sub ON sub.id = q.subject_id
         LEFT JOIN student_answers sa ON sa.question_id = q.id AND sa.student_examination_id = ?
         WHERE eq.examination_id = ?
         ORDER BY eq.question_order ASC`
      )
      .all(attempt.id, examId) as any[];

    const optStmt = sqlite.prepare(
      `SELECT option_key as optionKey, option_text as optionText FROM question_options WHERE question_id = ? ORDER BY option_key ASC`
    );

    res.json({
      session: {
        attemptId: attempt.id,
        examId: exam.id,
        title: exam.title,
        description: exam.description,
        subjectName: exam.subjectName,
        durationMinutes: exam.durationMinutes,
        marksPerQuestion: exam.marksPerQuestion,
        totalMarks: exam.totalMarks,
        negativeMarking: exam.negativeMarking,
        startedAt: attempt.started_at,
        expiresAt: new Date(expiresMs).toISOString(),
        remainingSeconds,
        questions: qRows.map((q) => ({
          questionId: q.questionId,
          questionOrder: q.questionOrder,
          questionText: q.questionText,
          subjectName: q.subjectName,
          chapter: q.chapter,
          topic: q.topic,
          difficulty: q.difficulty,
          options: optStmt.all(q.questionId),
          selectedOption: q.selectedOption ?? null,
          isMarkedForReview: Boolean(q.isMarkedForReview),
        })),
      },
    });
  });

  studentRouter.put('/exams/:examId/answers', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const examId = Number(req.params.examId);
    const questionId = Number(req.body?.questionId);
    const rawOption = req.body?.selectedOption;
    const selectedOption =
      rawOption === null || rawOption === ''
        ? null
        : ['A', 'B', 'C', 'D'].includes(rawOption)
        ? rawOption
        : undefined;
    const isMarkedForReview =
      req.body?.isMarkedForReview !== undefined
        ? req.body.isMarkedForReview
          ? 1
          : 0
        : undefined;

    if (!questionId || selectedOption === undefined) {
      res.status(400).json({ error: 'Invalid answer payload.' });
      return;
    }

    const attempt = sqlite
      .prepare(
        `SELECT se.*, e.duration_minutes FROM student_examinations se
         JOIN examinations e ON e.id = se.examination_id
         WHERE se.examination_id = ? AND se.student_id = ?`
      )
      .get(examId, studentId) as any;

    if (!attempt) {
      res.status(404).json({ error: 'No active examination attempt found.' });
      return;
    }
    if (attempt.status === 'submitted') {
      res.status(403).json({
        error: 'Answers cannot be changed after final examination submission.',
      });
      return;
    }

    const expiresMs =
      new Date(attempt.started_at).getTime() +
      Number(attempt.duration_minutes) * 60 * 1000;
    if (Date.now() > expiresMs + 5000) {
      finalizeAttempt(attempt.id);
      res.status(409).json({
        error: 'Time expired. Examination has been automatically submitted.',
        autoSubmitted: true,
        attemptId: attempt.id,
      });
      return;
    }

    const validQ = sqlite
      .prepare(
        `SELECT 1 FROM examination_questions WHERE examination_id = ? AND question_id = ?`
      )
      .get(examId, questionId);
    if (!validQ) {
      res.status(400).json({ error: 'Question does not belong to this examination.' });
      return;
    }

    const existingAns = sqlite
      .prepare(
        `SELECT is_marked_for_review FROM student_answers WHERE student_examination_id = ? AND question_id = ?`
      )
      .get(attempt.id, questionId) as { is_marked_for_review: number } | undefined;

    const finalMarked =
      isMarkedForReview !== undefined
        ? isMarkedForReview
        : existingAns?.is_marked_for_review ?? 0;

    sqlite
      .prepare(
        `INSERT INTO student_answers (student_examination_id, question_id, selected_option, is_marked_for_review, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(student_examination_id, question_id) DO UPDATE SET
           selected_option = excluded.selected_option,
           is_marked_for_review = excluded.is_marked_for_review,
           updated_at = datetime('now')`
      )
      .run(attempt.id, questionId, selectedOption, finalMarked);

    res.json({ success: true, savedAt: new Date().toISOString() });
  });

  studentRouter.post('/exams/:examId/submit', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const examId = Number(req.params.examId);

    const attempt = sqlite
      .prepare(
        `SELECT id, status FROM student_examinations WHERE examination_id = ? AND student_id = ?`
      )
      .get(examId, studentId) as any;

    if (!attempt) {
      res.status(404).json({ error: 'Examination attempt not found.' });
      return;
    }

    // Optional batch flush of any unsynced answers right before final evaluation
    if (attempt.status === 'in_progress' && Array.isArray(req.body?.answers)) {
      const upsert = sqlite.prepare(
        `INSERT INTO student_answers (student_examination_id, question_id, selected_option, is_marked_for_review, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(student_examination_id, question_id) DO UPDATE SET
           selected_option = excluded.selected_option,
           is_marked_for_review = excluded.is_marked_for_review,
           updated_at = datetime('now')`
      );
      const tx = sqlite.transaction(() => {
        for (const a of req.body.answers) {
          const qId = Number(a?.questionId);
          const opt = ['A', 'B', 'C', 'D'].includes(a?.selectedOption)
            ? a.selectedOption
            : null;
          if (qId > 0) {
            upsert.run(attempt.id, qId, opt, a?.isMarkedForReview ? 1 : 0);
          }
        }
      });
      tx();
    }

    const fullReport = finalizeAttempt(attempt.id);
    if (!fullReport) {
      res.status(500).json({ error: 'Unable to evaluate examination.' });
      return;
    }

    // Respect admin allowAnswerReview flag for students
    const report = fullReport.allowAnswerReview
      ? fullReport
      : { ...fullReport, questions: [] };
    res.json({ report });
  });

  studentRouter.get('/results', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const analytics = getStudentFullAnalytics(studentId);
    res.json({
      results: analytics?.history ?? [],
      scoreTrend: analytics?.scoreTrend ?? [],
      subjectPerformance: analytics?.subjectPerformance ?? [],
    });
  });

  studentRouter.get('/results/:attemptId', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const attemptId = Number(req.params.attemptId);

    // STRICT BACKEND OWNERSHIP CHECK: Student can ONLY view own result
    const owner = sqlite
      .prepare(
        `SELECT student_id, status FROM student_examinations WHERE id = ?`
      )
      .get(attemptId) as { student_id: number; status: string } | undefined;

    if (!owner || owner.student_id !== studentId) {
      res.status(403).json({
        error: 'Access denied. You can only view your own examination results.',
      });
      return;
    }
    if (owner.status !== 'submitted') {
      res.status(403).json({
        error: 'Results and answers are unavailable until you submit the examination.',
      });
      return;
    }

    const rawReport = getDetailedResultByAttemptId(attemptId, true);
    if (!rawReport) {
      res.status(404).json({ error: 'Result not found.' });
      return;
    }
    const report = rawReport.allowAnswerReview
      ? rawReport
      : { ...rawReport, questions: [] };
    res.json({ report });
  });

  router.use('/student', studentRouter);

  return router;
}
