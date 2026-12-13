import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import {
  sqlite,
  getSetting,
  setSetting,
  getAdminSetting,
  setAdminSetting,
  getPrimarySuperAdminId,
  logActivity,
  runWithDbRetry,
  getDbHealth,
} from './db.ts';
import {
  hashPasswordAsync,
  verifyPasswordAsync,
  signSessionToken,
  requireAuth,
  requireRole,
  setAuthAuditHandler,
  type AuthedRequest,
} from './auth.ts';
import { archiveAndLogDeletion, extractRequestMeta, recordAuditEvent } from './auditService.ts';
import { registerAuditRoutes } from './auditRoutes.ts';
import { registerMultiAdminRoutes } from './superAdminRoutes.ts';
import {
  attachAdminContext,
  enforceRecordOwnership,
  getEffectiveAdminId,
  getOwnershipSqlFilter,
  getStudentWorkspaceAdminId,
  getTeacherWorkspaceAdminId,
  isDeveloperSuperAdminUser,
  loadAdminContext,
  recordAdminLastLogin,
  requireAdminPermission,
  requireAnyAdminPermission,
  requireSuperAdmin,
  type AdminAuthedRequest,
} from './adminRbacService.ts';
import { hasAdminPermission } from '../utils/adminRbac.ts';
import { buildFailedLoginAuditPayload } from '../utils/authAudit.ts';
import {
  extractQuestionsFromPdfBuffer,
  extractQuestionsFromRawText,
} from './pdfExtractor.ts';
import { appCache } from './cache.ts';
import { pdfJobQueue, backgroundJobQueue } from './jobQueue.ts';
import {
  createRateLimiter,
  getEventLoopLagMs,
  serverMetrics,
} from './middleware.ts';
import {
  computeTopicStats,
  evaluateExamAttempt,
  generateStudentCode,
  generateTeacherCode,
  identifyWeakTopics,
  round2,
} from '../utils/examEngine.ts';
import {
  generateSecureStudentPassword,
  parseAndValidateStudentCsv,
} from '../utils/csvStudentImport.ts';
import {
  evaluateSubjectDeletion,
  generateSubjectCode,
  type SubjectStatus,
} from '../utils/subjectRules.ts';
import { registerBrandingRoutes } from './brandingRoutes.ts';
import { registerExamImportAndChatRoutes } from './examImportRoutes.ts';
import {
  computeAttemptInsights,
  validateExamAnswerKeysForPublish,
} from '../utils/examAnalytics.ts';
import {
  ABSENT_LOCK_MESSAGE,
  DEFAULT_ENTRY_WINDOW_MINUTES,
  canModifyTestBeforeStart,
  computeEntryDeadlineIso,
  computeScheduledEndIso,
  computeStudentEntryPolicy,
  evaluateStudentExamAccess,
  parseIsoTimestampMs,
} from '../utils/testScheduleRules.ts';
import {
  buildAdminExaminationList,
  dispatchExamNotificationsAsync,
  getExamAttendanceReport,
  markSingleStudentAbsentIfLocked,
  notifyNewStudentUnlockedTests,
  reconcileScheduledTestsAndAttendance,
  recordStudentAttendanceInProgress,
} from './testSchedulerService.ts';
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

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB max per CSV
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    const isCsv =
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.mimetype === 'text/plain' ||
      lower.endsWith('.csv');
    if (!isCsv) {
      cb(new Error('Only CSV files (.csv) are supported for bulk student import.'));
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
  } else if (userRow.role === 'admin') {
    const adminCtx = loadAdminContext(Number(userRow.id));
    if (adminCtx) {
      base.adminCode = adminCtx.adminCode;
      base.isSuperAdmin = adminCtx.isSuperAdmin;
      base.dataScope = adminCtx.dataScope;
      base.department = adminCtx.department;
      base.designation = adminCtx.designation;
      base.bio = adminCtx.bio;
      base.lastLoginAt = adminCtx.lastLoginAt;
      base.adminPermissions = adminCtx.permissions;
      base.assignedModules = adminCtx.assignedModules;
      base.adminPreferences = adminCtx.preferences;
    }
  }
  return base;
}

/**
 * Batch-fetches question options for any set of question IDs in ONE SQL query,
 * completely eliminating N+1 queries on exam start, results inspection, and question bank listing.
 */
function fetchOptionsMap(
  questionIds: number[]
): Map<number, Array<{ optionKey: OptionKey; optionText: string }>> {
  const map = new Map<number, Array<{ optionKey: OptionKey; optionText: string }>>();
  if (questionIds.length === 0) return map;
  const uniqueIds = Array.from(new Set(questionIds));
  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = sqlite
    .prepare(
      `SELECT question_id, option_key, option_text
       FROM question_options
       WHERE question_id IN (${placeholders})
       ORDER BY question_id ASC, option_key ASC`
    )
    .all(...uniqueIds) as Array<{
    question_id: number;
    option_key: OptionKey;
    option_text: string;
  }>;
  for (const row of rows) {
    let list = map.get(row.question_id);
    if (!list) {
      list = [];
      map.set(row.question_id, list);
    }
    list.push({ optionKey: row.option_key, optionText: row.option_text });
  }
  return map;
}

interface CachedExamBundle {
  publicQuestions: Array<{
    questionId: number;
    questionOrder: number;
    questionText: string;
    questionHtml: string;
    imageUrl: string;
    sectionName: string;
    marks: number;
    subjectName: string;
    chapter: string;
    topic: string;
    difficulty: 'easy' | 'medium' | 'hard';
    options: Array<{ optionKey: OptionKey; optionText: string }>;
  }>;
  questionIdSet: Set<number>;
  answerKey: Array<{
    questionId: number;
    correctOption: OptionKey | null;
  }>;
}

/**
 * Caches an examination's static question paper & answer key (60s TTL) so
 * 500 students starting or saving answers simultaneously hit RAM in <0.1ms.
 * Public questions NEVER contain correctOption or explanation.
 */
function getExamQuestionBundle(examId: number): CachedExamBundle {
  return appCache.getOrCompute(`exam:bundle:${examId}`, 60_000, () => {
    const qRows = sqlite
      .prepare(
        `SELECT eq.question_order as questionOrder, q.id as questionId, q.question_text as questionText,
                q.question_html as questionHtml, q.image_url as imageUrl, q.section_name as sectionName,
                q.marks as marks, q.chapter, q.topic, q.difficulty, q.correct_option as correctOption,
                sub.name as subjectName
         FROM examination_questions eq
         JOIN questions q ON q.id = eq.question_id
         JOIN subjects sub ON sub.id = q.subject_id
         WHERE eq.examination_id = ?
         ORDER BY eq.question_order ASC`
      )
      .all(examId) as any[];

    const optionsMap = fetchOptionsMap(qRows.map((q) => q.questionId));

    const publicQuestions = qRows.map((q) => ({
      questionId: q.questionId,
      questionOrder: q.questionOrder,
      questionText: q.questionText,
      questionHtml: q.questionHtml || '',
      imageUrl: q.imageUrl || '',
      sectionName: q.sectionName || '',
      marks: Number(q.marks || 1),
      subjectName: q.subjectName,
      chapter: q.chapter,
      topic: q.topic,
      difficulty: q.difficulty,
      options: optionsMap.get(q.questionId) || [],
    }));

    const questionIdSet = new Set<number>(qRows.map((q) => q.questionId));
    const answerKey = qRows.map((q) => ({
      questionId: q.questionId,
      correctOption: (q.correctOption as OptionKey | null) ?? null,
    }));

    return { publicQuestions, questionIdSet, answerKey };
  });
}

function invalidateAnalyticsCaches(studentId?: number) {
  appCache.invalidatePrefix('admin:dashboard');
  appCache.invalidatePrefix('student:leaderboard');
  appCache.invalidatePrefix('subjects:list');
  appCache.invalidatePrefix('teacher:dashboard:');
  if (studentId !== undefined) {
    appCache.invalidate(`student:analytics:${studentId}`);
  } else {
    appCache.invalidatePrefix('student:analytics:');
  }
}

function verifyTeacherInWorkspace(teacherId: number, workspaceAdminId: number): boolean {
  const row = sqlite
    .prepare(`SELECT 1 FROM teachers WHERE id = ? AND admin_id = ?`)
    .get(teacherId, workspaceAdminId);
  return Boolean(row);
}

function verifyAllTeachersInWorkspace(teacherIds: number[], workspaceAdminId: number): boolean {
  if (teacherIds.length === 0) return true;
  const uniqueIds = Array.from(new Set(teacherIds));
  const ph = uniqueIds.map(() => '?').join(',');
  const count = (
    sqlite
      .prepare(`SELECT COUNT(*) as c FROM teachers WHERE id IN (${ph}) AND admin_id = ?`)
      .get(...uniqueIds, workspaceAdminId) as { c: number }
  ).c;
  return count === uniqueIds.length;
}

function verifyAllStudentsInWorkspace(studentIds: number[], workspaceAdminId: number): boolean {
  if (studentIds.length === 0) return true;
  const uniqueIds = Array.from(new Set(studentIds));
  const ph = uniqueIds.map(() => '?').join(',');
  const count = (
    sqlite
      .prepare(`SELECT COUNT(*) as c FROM students WHERE id IN (${ph}) AND admin_id = ?`)
      .get(...uniqueIds, workspaceAdminId) as { c: number }
  ).c;
  return count === uniqueIds.length;
}

function verifySubjectInWorkspace(subjectId: number, workspaceAdminId: number): boolean {
  const row = sqlite
    .prepare(`SELECT 1 FROM subjects WHERE id = ? AND admin_id = ?`)
    .get(subjectId, workspaceAdminId);
  return Boolean(row);
}

function verifyBankInWorkspace(bankId: number, workspaceAdminId: number): boolean {
  const row = sqlite
    .prepare(`SELECT 1 FROM question_banks WHERE id = ? AND admin_id = ?`)
    .get(bankId, workspaceAdminId);
  return Boolean(row);
}

function verifyAllQuestionsInWorkspace(questionIds: number[], workspaceAdminId: number): boolean {
  if (questionIds.length === 0) return true;
  const uniqueIds = Array.from(new Set(questionIds));
  const ph = uniqueIds.map(() => '?').join(',');
  const count = (
    sqlite
      .prepare(`SELECT COUNT(*) as c FROM questions WHERE id IN (${ph}) AND admin_id = ?`)
      .get(...uniqueIds, workspaceAdminId) as { c: number }
  ).c;
  return count === uniqueIds.length;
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
        `SELECT eq.question_order, q.id as question_id, q.question_text,
                q.question_html, q.image_url, q.section_name, q.chapter, q.topic,
                q.difficulty, q.correct_option,
                CASE
                  WHEN qe.status = 'approved' AND LENGTH(TRIM(qe.explanation_text)) > 0 THEN qe.explanation_text
                  ELSE q.explanation
                END as resolved_explanation,
                COALESCE(qe.status, 'approved') as explanation_status,
                sub.name as subject_name,
                sa.selected_option, sa.is_marked_for_review, sa.is_correct, sa.marks_awarded
         FROM examination_questions eq
         JOIN questions q ON q.id = eq.question_id
         JOIN subjects sub ON sub.id = q.subject_id
         LEFT JOIN question_explanations qe ON qe.question_id = q.id
         LEFT JOIN student_answers sa ON sa.question_id = q.id AND sa.student_examination_id = ?
         WHERE eq.examination_id = ?
         ORDER BY eq.question_order ASC`
      )
      .all(attemptId, row.examination_id) as any[];

    const optionsMap = fetchOptionsMap(eqRows.map((q) => q.question_id));

    questions = eqRows.map((q) => {
      const opts = optionsMap.get(q.question_id) || [];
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
        questionHtml: q.question_html || '',
        imageUrl: q.image_url || '',
        sectionName: q.section_name || '',
        subjectName: q.subject_name,
        chapter: q.chapter,
        topic: q.topic,
        difficulty: q.difficulty,
        options: opts,
        selectedOption: selected,
        correctOption: correct,
        status,
        marksAwarded: Number(q.marks_awarded ?? 0),
        explanation: q.resolved_explanation || '',
        explanationStatus: q.explanation_status || 'approved',
        isMarkedForReview: Boolean(q.is_marked_for_review),
      };
    });
  }

  const insights = computeAttemptInsights(questions, {
    percentage: Number(row.percentage),
    accuracy: Number(row.accuracy),
    skippedCount: Number(row.skipped_count),
    totalQuestions: Number(row.total_questions),
    timeTakenSeconds: Number(row.time_taken_seconds),
    durationMinutes: Number(row.duration_minutes),
  });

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
    weakTopics: insights.weakTopics,
    strongTopics: insights.strongTopics,
    subjectBreakdown: insights.subjectBreakdown,
    improvementSuggestions: insights.improvementSuggestions,
  };
}

function getStudentFullAnalytics(studentId: number) {
  return appCache.getOrCompute(`student:analytics:${studentId}`, 10_000, () => {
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
         ORDER BY r.created_at DESC`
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
  });
}

/**
 * Atomically finalizes and evaluates an exam attempt inside an IMMEDIATE SQLite transaction.
 * Optional incoming batch answers are merged inside the exact same transaction so
 * concurrent submissions or client retries NEVER produce duplicate results or lose answers.
 */
function finalizeAttemptAtomic(
  attemptId: number,
  incomingAnswers?: Array<{
    questionId: number;
    selectedOption: OptionKey | null;
    isMarkedForReview?: boolean;
  }>
) {
  let newlyFinalizedInfo: {
    studentId: number;
    examTitle: string;
    marksObtained: number;
    totalMarks: number;
    percentage: number;
  } | null = null;

  const tx = sqlite.transaction(() => {
    const attempt = sqlite
      .prepare(
        `SELECT se.*, e.marks_per_question, e.negative_marking, e.title as exam_title, e.admin_id as exam_admin_id
         FROM student_examinations se
         JOIN examinations e ON e.id = se.examination_id
         WHERE se.id = ?`
      )
      .get(attemptId) as any;

    if (!attempt) return false;
    if (attempt.status === 'submitted') return true;

    const bundle = getExamQuestionBundle(attempt.examination_id);

    // Flush any unsynced answers atomically before grading
    if (incomingAnswers && incomingAnswers.length > 0) {
      const upsertBatch = sqlite.prepare(
        `INSERT INTO student_answers (student_examination_id, question_id, selected_option, is_marked_for_review, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(student_examination_id, question_id) DO UPDATE SET
           selected_option = excluded.selected_option,
           is_marked_for_review = excluded.is_marked_for_review,
           updated_at = datetime('now')`
      );
      for (const a of incomingAnswers) {
        if (bundle.questionIdSet.has(a.questionId)) {
          upsertBatch.run(
            attemptId,
            a.questionId,
            a.selectedOption,
            a.isMarkedForReview ? 1 : 0
          );
        }
      }
    }

    const savedAnswers = sqlite
      .prepare(
        `SELECT question_id, selected_option FROM student_answers WHERE student_examination_id = ?`
      )
      .all(attemptId) as Array<{ question_id: number; selected_option: OptionKey | null }>;

    const evaluation = evaluateExamAttempt(
      bundle.answerKey,
      savedAnswers.map((a) => ({
        questionId: a.question_id,
        selectedOption: a.selected_option,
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

    // Guard transition: only finalize if still in_progress (idempotent against concurrent submits)
    const updateRes = sqlite
      .prepare(
        `UPDATE student_examinations
         SET status = 'submitted', submitted_at = ?, time_taken_seconds = ?
         WHERE id = ? AND status = 'in_progress'`
      )
      .run(submittedIso, timeTakenSeconds, attemptId);

    if (updateRes.changes === 0) {
      return true;
    }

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
        `INSERT INTO results (student_examination_id, examination_id, student_id, total_questions, correct_count, incorrect_count, skipped_count, marks_obtained, total_marks, percentage, accuracy, time_taken_seconds, created_at, admin_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        submittedIso,
        attempt.exam_admin_id ?? getPrimarySuperAdminId()
      );

    sqlite
      .prepare(
        `INSERT INTO exam_attendance (
           examination_id, student_id, attendance_status, joined_at, marked_by, created_at, updated_at
         )
         VALUES (?, ?, 'completed', ?, 'student', ?, ?)
         ON CONFLICT(examination_id, student_id) DO UPDATE SET
           attendance_status = 'completed',
           updated_at = excluded.updated_at`
      )
      .run(
        attempt.examination_id,
        attempt.student_id,
        attempt.started_at || submittedIso,
        submittedIso,
        submittedIso
      );

    newlyFinalizedInfo = {
      studentId: attempt.student_id,
      examTitle: attempt.exam_title,
      marksObtained: evaluation.marksObtained,
      totalMarks: evaluation.totalMarks,
      percentage: evaluation.percentage,
    };
    return true;
  });

  const exists = runWithDbRetry(() => tx.immediate());
  if (!exists) return null;

  if (newlyFinalizedInfo) {
    const info = newlyFinalizedInfo as {
      studentId: number;
      examTitle: string;
      marksObtained: number;
      totalMarks: number;
      percentage: number;
    };
    invalidateAnalyticsCaches(info.studentId);
    const studentUser = sqlite
      .prepare(
        `SELECT u.id, u.full_name FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
      )
      .get(info.studentId) as { id: number; full_name: string } | undefined;
    if (studentUser) {
      logActivity(
        studentUser.id,
        studentUser.full_name,
        'student',
        'Submitted Examination',
        `Completed "${info.examTitle}" — Score: ${info.marksObtained}/${info.totalMarks} (${info.percentage}%).`
      );
    }
  }

  const detailed = getDetailedResultByAttemptId(attemptId, true);
  if (detailed && newlyFinalizedInfo) {
    try {
      runWithDbRetry(() =>
        sqlite
          .prepare(
            `INSERT OR REPLACE INTO performance_analytics
             (student_examination_id, student_id, examination_id, weak_topics_json, strong_topics_json, subject_breakdown_json, suggestions_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            attemptId,
            detailed.studentId,
            detailed.examId,
            JSON.stringify(detailed.weakTopics || []),
            JSON.stringify(detailed.strongTopics || []),
            JSON.stringify(detailed.subjectBreakdown || []),
            JSON.stringify(detailed.improvementSuggestions || [])
          )
      );
    } catch (err) {
      console.warn('[Analytics] Failed persisting performance_analytics:', err);
    }
  }
  return detailed;
}

function finalizeAttempt(attemptId: number) {
  return finalizeAttemptAtomic(attemptId);
}

export function createApiRouter() {
  const router = Router();

  setAuthAuditHandler(({ req, reason, statusCode }) => {
    recordAuditEvent({
      req,
      actionType: 'UNAUTHORIZED',
      action: statusCode === 403 ? 'Unauthorized Access Blocked' : 'Invalid Authentication Rejected',
      module: 'Security & Audit',
      details: reason,
      status: 'denied',
    });
  });

  // Rate limiters tuned for 500+ students sharing campus Wi-Fi NAT while stopping abuse
  const loginRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 25,
    keyGenerator: (req) => {
      const id = String(req.body?.identifier || '').trim().toLowerCase().slice(0, 64);
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      return id ? `login:${ip}:${id}` : `login:${ip}`;
    },
    message: 'Too many sign-in attempts for this account. Please wait a minute and retry.',
    onRateLimit: (req, info) => {
      const isGoogle = req.path.includes('google-admin');
      const isClaim = req.path.includes('admin-claim');
      const audit = buildFailedLoginAuditPayload({
        portal: isGoogle || isClaim ? 'admin' : String(req.body?.portal || 'unknown'),
        authMethod: isGoogle ? 'google_oauth' : isClaim ? 'admin_claim' : 'password',
        attemptedIdentifier: isClaim
          ? 'admin'
          : String(req.body?.identifier || req.body?.email || ''),
        reason: 'rate_limited',
        httpStatus: 429,
        retryAfterSeconds: info.retryAfterSeconds,
        attemptCount: info.count,
      });
      recordAuditEvent({ req, ...audit });
    },
  });

  const apiRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 600,
    message: 'Request rate limit exceeded. Please wait briefly before retrying.',
  });

  const pdfRateLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    maxRequests: 25,
    message: 'PDF extraction rate limit reached. Please wait a few minutes before uploading more papers.',
  });

  // ==================== HEALTH & PUBLIC ROUTES ====================

  router.get('/health', (_req, res) => {
    const dbHealth = getDbHealth();
    const mem = process.memoryUsage();
    const status = dbHealth.connected ? 'ok' : 'degraded';
    res.status(dbHealth.connected ? 200 : 503).json({
      status,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      database: dbHealth,
      memoryMb: {
        rss: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsed: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
        heapTotal: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
      },
      eventLoopLagMs: getEventLoopLagMs(),
      inFlightRequests: serverMetrics.inFlightRequests,
    });
  });

  router.get('/public/institute', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=15');
    res.json({
      instituteName: getSetting('institute_name', 'SUPER SONIC COMPUTERS EDUCATION'),
      leaderboardEnabled: getSetting('leaderboard_enabled', 'true') === 'true',
    });
  });

  router.get('/auth/admin-status', (_req, res) => {
    const envConfigured = Boolean(
      process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0
    );
    const claimed = appCache.getOrCompute('auth:admin_claimed', 15_000, () => {
      if (envConfigured) return true;
      const adminRow = sqlite
        .prepare(`SELECT password_hash FROM users WHERE role = 'admin' LIMIT 1`)
        .get() as { password_hash: string } | undefined;
      return Boolean(adminRow) && adminRow!.password_hash !== 'UNCLAIMED';
    });
    res.json({ claimed, envConfigured });
  });

  router.post('/auth/admin-claim', loginRateLimiter, async (req, res) => {
    const envConfigured = Boolean(
      process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0
    );
    if (envConfigured) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal: 'admin',
          authMethod: 'admin_claim',
          attemptedIdentifier: 'admin',
          reason: 'admin_claim_rejected',
          httpStatus: 409,
        }),
      });
      res.status(409).json({
        error: 'Admin password is already configured via server environment settings.',
      });
      return;
    }

    const adminRow = sqlite
      .prepare(`SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1`)
      .get() as any;
    if (!adminRow) {
      res.status(500).json({ error: 'Admin account not initialized.' });
      return;
    }
    if (adminRow.password_hash !== 'UNCLAIMED') {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal: 'admin',
          authMethod: 'admin_claim',
          attemptedIdentifier: adminRow.username || 'admin',
          matchedUser: {
            id: adminRow.id,
            username: adminRow.username,
            fullName: adminRow.full_name,
            role: adminRow.role,
          },
          reason: 'admin_claim_rejected',
          httpStatus: 409,
        }),
      });
      res.status(409).json({
        error: 'Admin password has already been claimed. Please sign in normally.',
      });
      return;
    }

    const developerEmail = String(req.body?.developerEmail || '').trim();
    if (!developerEmail || !isDeveloperSuperAdminUser(developerEmail)) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal: 'admin',
          authMethod: 'admin_claim',
          attemptedIdentifier: developerEmail || adminRow.username || 'admin',
          matchedUser: {
            id: adminRow.id,
            username: adminRow.username,
            fullName: adminRow.full_name,
            role: adminRow.role,
          },
          reason: 'admin_claim_rejected',
          httpStatus: 403,
        }),
      });
      res.status(403).json({
        error:
          'Only the authorized developer email can claim the primary Super Admin account.',
      });
      return;
    }

    const password = String(req.body?.password || '');
    const fullName = String(req.body?.fullName || adminRow.full_name).trim();
    if (password.length < 8) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal: 'admin',
          authMethod: 'admin_claim',
          attemptedIdentifier: adminRow.username || 'admin',
          matchedUser: {
            id: adminRow.id,
            username: adminRow.username,
            fullName: adminRow.full_name,
            role: adminRow.role,
          },
          reason: 'admin_claim_rejected',
          httpStatus: 400,
        }),
      });
      res.status(400).json({
        error: 'Please choose an Admin password of at least 8 characters.',
      });
      return;
    }

    const hashed = await hashPasswordAsync(password);
    const updateRes = runWithDbRetry(() =>
      sqlite
        .prepare(
          `UPDATE users SET password_hash = ?, full_name = ? WHERE id = ? AND password_hash = 'UNCLAIMED'`
        )
        .run(hashed, fullName || adminRow.full_name, adminRow.id)
    );
    if (updateRes.changes === 0) {
      res.status(409).json({
        error: 'Admin password has already been claimed. Please sign in normally.',
      });
      return;
    }
    setSetting('admin_claimed', 'true');
    appCache.invalidate('auth:admin_claimed');

    const updated = sqlite
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(adminRow.id) as any;
    recordAdminLastLogin(Number(updated.id), extractRequestMeta(req).ipAddress);
    const user = buildAuthUser(updated);
    const token = signSessionToken({
      userId: user.id,
      role: 'admin',
      username: user.username,
    });
    recordAuditEvent({
      req,
      actor: {
        userId: user.id,
        name: user.fullName,
        identifier: user.adminCode || user.username,
        role: 'admin',
      },
      actionType: 'ADDED',
      action: 'Admin Account Claimed',
      module: 'Authentication',
      entityType: 'user',
      entityId: user.id,
      entityLabel: user.fullName,
      details: 'Initial administrator credentials configured.',
      afterData: { username: user.username, fullName: user.fullName, role: 'admin' },
    });
    res.json({ token, user });
  });

  router.post('/auth/login', loginRateLimiter, async (req, res) => {
    const portal = String(req.body?.portal || '').toLowerCase() as UserRole;
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');

    if (!['admin', 'teacher', 'student'].includes(portal)) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal,
          authMethod: 'password',
          attemptedIdentifier: identifier,
          reason: 'invalid_portal',
          httpStatus: 400,
        }),
      });
      res.status(400).json({ error: 'Invalid login portal selected.' });
      return;
    }
    if (!identifier || !password) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal,
          authMethod: 'password',
          attemptedIdentifier: identifier,
          reason: 'missing_credentials',
          httpStatus: 400,
        }),
      });
      res.status(400).json({ error: 'Please enter both your ID/Username and password.' });
      return;
    }

    let userRow: any;
    if (portal === 'admin') {
      userRow = sqlite
        .prepare(
          `SELECT u.*, COALESCE(aa.admin_code, u.username) as official_code
           FROM users u
           LEFT JOIN admin_accounts aa ON aa.user_id = u.id
           WHERE u.role = 'admin'
             AND (u.username = ? COLLATE NOCASE OR u.email = ? COLLATE NOCASE OR aa.admin_code = ? COLLATE NOCASE)
           LIMIT 1`
        )
        .get(identifier, identifier, identifier);
    } else if (portal === 'teacher') {
      userRow = sqlite
        .prepare(
          `SELECT u.*, t.teacher_code as official_code
           FROM users u
           LEFT JOIN teachers t ON t.user_id = u.id
           WHERE u.role = 'teacher'
             AND (u.username = ? COLLATE NOCASE OR t.teacher_code = ? COLLATE NOCASE OR u.email = ? COLLATE NOCASE)
           LIMIT 1`
        )
        .get(identifier, identifier, identifier);
    } else {
      userRow = sqlite
        .prepare(
          `SELECT u.*, s.student_code as official_code
           FROM users u
           LEFT JOIN students s ON s.user_id = u.id
           WHERE u.role = 'student'
             AND (u.username = ? COLLATE NOCASE OR s.student_code = ? COLLATE NOCASE OR u.email = ? COLLATE NOCASE)
           LIMIT 1`
        )
        .get(identifier, identifier, identifier);
    }

    if (!userRow) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal,
          authMethod: 'password',
          attemptedIdentifier: identifier,
          reason: 'unknown_account',
          httpStatus: 401,
        }),
      });
      res.status(401).json({ error: 'Invalid credentials for the selected portal.' });
      return;
    }

    const matchedUser = {
      id: Number(userRow.id),
      username: String(userRow.username),
      fullName: String(userRow.full_name || userRow.username),
      role: String(userRow.role),
      code: userRow.official_code ? String(userRow.official_code) : null,
    };

    if (!userRow.is_active) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal,
          authMethod: 'password',
          attemptedIdentifier: identifier,
          matchedUser,
          reason: 'account_deactivated',
          httpStatus: 403,
        }),
      });
      res.status(403).json({
        error: 'This account has been deactivated. Please contact the Institute Administrator.',
      });
      return;
    }

    let passwordValid = false;
    if (userRow.password_hash && userRow.password_hash.startsWith('scrypt$')) {
      passwordValid = await verifyPasswordAsync(password, userRow.password_hash);
    } else if (
      portal === 'admin' &&
      String(userRow.username || '').toLowerCase() === 'admin' &&
      process.env.ADMIN_PASSWORD &&
      process.env.ADMIN_PASSWORD.trim().length > 0
    ) {
      const providedBuf = Buffer.from(password);
      const expectedBuf = Buffer.from(process.env.ADMIN_PASSWORD);
      passwordValid =
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf);
    } else if (userRow.password_hash === 'UNCLAIMED') {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal,
          authMethod: 'password',
          attemptedIdentifier: identifier,
          matchedUser,
          reason: 'admin_unclaimed',
          httpStatus: 403,
        }),
      });
      res.status(403).json({
        error: 'Admin password has not been claimed yet. Complete first-run setup first.',
      });
      return;
    } else {
      passwordValid = await verifyPasswordAsync(password, userRow.password_hash);
    }

    if (!passwordValid) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal,
          authMethod: 'password',
          attemptedIdentifier: identifier,
          matchedUser,
          reason: 'invalid_password',
          httpStatus: 401,
        }),
      });
      res.status(401).json({ error: 'Invalid credentials for the selected portal.' });
      return;
    }

    if (userRow.role === 'admin') {
      recordAdminLastLogin(Number(userRow.id), extractRequestMeta(req).ipAddress);
    }

    const user = buildAuthUser(userRow);
    const token = signSessionToken({
      userId: user.id,
      role: user.role,
      username: user.username,
      studentId: user.studentId ?? null,
      teacherId: user.teacherId ?? null,
    });

    recordAuditEvent({
      req,
      actor: {
        userId: user.id,
        name: user.fullName,
        identifier: user.adminCode || user.studentCode || user.teacherCode || user.username,
        role: user.role,
      },
      actionType: 'LOGIN',
      action: 'Signed In',
      module: 'Authentication',
      entityType: 'user',
      entityId: user.id,
      entityLabel: user.fullName,
      details: `Signed into ${portal.toUpperCase()} Portal${user.adminCode ? ` (${user.adminCode})` : ''}.`,
    });

    res.json({ token, user });
  });

  // Google Sign-In verification for Admin Portal via Firebase ID Token
  router.post('/auth/google-admin', loginRateLimiter, async (req, res) => {
    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) {
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal: 'admin',
          authMethod: 'google_oauth',
          attemptedIdentifier: 'google-oauth',
          reason: 'missing_credentials',
          httpStatus: 400,
        }),
      });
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
        recordAuditEvent({
          req,
          ...buildFailedLoginAuditPayload({
            portal: 'admin',
            authMethod: 'google_oauth',
            attemptedIdentifier: 'google-oauth',
            reason: 'invalid_google_token',
            httpStatus: 401,
          }),
        });
        res.status(401).json({ error: 'Unable to verify Google account token.' });
        return;
      }
      const lookupData = (await lookupRes.json()) as any;
      const fbUser = lookupData?.users?.[0];
      const email = String(fbUser?.email || '').toLowerCase();
      const emailVerified = Boolean(fbUser?.emailVerified);

      if (!email || !emailVerified) {
        recordAuditEvent({
          req,
          ...buildFailedLoginAuditPayload({
            portal: 'admin',
            authMethod: 'google_oauth',
            attemptedIdentifier: email || 'unverified-google-account',
            reason: 'unverified_google_email',
            httpStatus: 403,
          }),
        });
        res.status(403).json({ error: 'Verified Google account required.' });
        return;
      }

      const adminRow = sqlite
        .prepare(
          `SELECT * FROM users WHERE role = 'admin' AND (LOWER(email) = ? OR ? = 'aghanghas08@gmail.com') LIMIT 1`
        )
        .get(email, email) as any;

      if (!adminRow) {
        recordAuditEvent({
          req,
          ...buildFailedLoginAuditPayload({
            portal: 'admin',
            authMethod: 'google_oauth',
            attemptedIdentifier: email,
            reason: 'unauthorized_google_account',
            httpStatus: 403,
          }),
        });
        res.status(403).json({
          error: 'This Google account is not authorized as an Institute Administrator.',
        });
        return;
      }

      if (!adminRow.is_active) {
        recordAuditEvent({
          req,
          ...buildFailedLoginAuditPayload({
            portal: 'admin',
            authMethod: 'google_oauth',
            attemptedIdentifier: email,
            matchedUser: {
              id: Number(adminRow.id),
              username: String(adminRow.username),
              fullName: String(adminRow.full_name || adminRow.username),
              role: String(adminRow.role),
            },
            reason: 'account_deactivated',
            httpStatus: 403,
          }),
        });
        res.status(403).json({
          error: 'This administrator account has been deactivated.',
        });
        return;
      }

      recordAdminLastLogin(Number(adminRow.id), extractRequestMeta(req).ipAddress);
      const user = buildAuthUser(adminRow);
      const token = signSessionToken({
        userId: user.id,
        role: 'admin',
        username: user.username,
      });
      recordAuditEvent({
        req,
        actor: {
          userId: user.id,
          name: user.fullName,
          identifier: user.adminCode || user.username,
          role: 'admin',
        },
        actionType: 'LOGIN',
        action: 'Admin Google Sign-In',
        module: 'Authentication',
        entityType: 'user',
        entityId: user.id,
        entityLabel: user.fullName,
        details: `Authenticated via Google (${email}).`,
      });
      res.json({ token, user });
    } catch (err) {
      console.error('Google admin auth error:', err);
      recordAuditEvent({
        req,
        ...buildFailedLoginAuditPayload({
          portal: 'admin',
          authMethod: 'google_oauth',
          attemptedIdentifier: 'google-oauth',
          reason: 'invalid_google_token',
          httpStatus: 500,
        }),
      });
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

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    recordAuditEvent({
      req,
      actionType: 'LOGOUT',
      action: 'Signed Out',
      module: 'Authentication',
      entityType: 'user',
      entityId: req.session!.userId,
      entityLabel: req.session!.username,
      details: `Signed out of ${String(req.session!.role).toUpperCase()} Portal.`,
    });
    res.json({ success: true });
  });

  router.post('/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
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
      String(row.username || '').toLowerCase() === 'admin' &&
      process.env.ADMIN_PASSWORD &&
      currentPassword === process.env.ADMIN_PASSWORD
        ? true
        : await verifyPasswordAsync(currentPassword, row.password_hash);

    if (!matchesCurrent) {
      recordAuditEvent({
        req,
        actionType: 'LOGIN_FAILED',
        action: 'Failed Password Change',
        module: 'Authentication',
        entityType: 'user',
        entityId: row.id,
        entityLabel: row.full_name,
        details: `Password change failed for "${row.username}" due to incorrect current password.`,
        status: 'failed',
      });
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    const newHash = await hashPasswordAsync(newPassword);
    runWithDbRetry(() =>
      sqlite.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(newHash, row.id)
    );
    recordAuditEvent({
      req,
      actionType: 'UPDATED',
      action: 'Changed Password',
      module: 'Authentication',
      entityType: 'user',
      entityId: row.id,
      entityLabel: row.full_name,
      details: `User "${row.username}" updated their account password.`,
      afterData: { passwordUpdated: true },
    });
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
        `SELECT u.full_name,
                COALESCE(s.admin_id, t.admin_id, CASE WHEN u.role = 'admin' THEN u.id ELSE NULL END) as admin_id
         FROM users u
         LEFT JOIN students s ON s.user_id = u.id
         LEFT JOIN teachers t ON t.user_id = u.id
         WHERE LOWER(u.username) = LOWER(?) OR LOWER(s.student_code) = LOWER(?) OR LOWER(t.teacher_code) = LOWER(?)
         LIMIT 1`
      )
      .get(usernameOrCode, usernameOrCode, usernameOrCode) as any;

    const targetAdminId = Number(found?.admin_id || getPrimarySuperAdminId());

    sqlite
      .prepare(
        `INSERT INTO password_reset_requests (username_or_code, role, full_name, note, admin_id) VALUES (?, ?, ?, ?, ?)`
      )
      .run(usernameOrCode, role, found?.full_name || null, note, targetAdminId);

    if (targetAdminId > 0) {
      sqlite
        .prepare(
          `INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, 'password_reset')`
        )
        .run(
          targetAdminId,
          'Password Reset Request',
          `${found?.full_name || usernameOrCode} (${role}) requested a password reset.`
        );
    }

    recordAuditEvent({
      req,
      adminId: targetAdminId,
      actor: {
        userId: null,
        name: found?.full_name || usernameOrCode,
        identifier: usernameOrCode,
        role,
      },
      actionType: 'ADDED',
      action: 'Submitted Password Reset Request',
      module: 'Authentication',
      details: `Password reset requested for "${usernameOrCode}" (${role}).`,
      afterData: { usernameOrCode, role, note },
    });

    res.json({
      success: true,
      message:
        'Your password reset request has been sent to the Super Sonic Computers Education Administrator.',
    });
  });

  // ==================== ADMIN PORTAL ROUTES ====================
  const adminRouter = Router();
  adminRouter.use(requireAuth, requireRole('admin'), attachAdminContext, apiRateLimiter);

  adminRouter.get('/metrics', requireSuperAdmin, (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      uptimeSeconds: Math.round(process.uptime()),
      server: serverMetrics,
      eventLoopLagMs: getEventLoopLagMs(),
      memoryMb: {
        rss: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsed: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
        heapTotal: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
      },
      cache: appCache.stats(),
      queues: {
        pdf: pdfJobQueue.stats(),
        background: backgroundJobQueue.stats(),
      },
      database: getDbHealth(),
    });
  });

  adminRouter.get('/dashboard', (req: AdminAuthedRequest, res) => {
    const ctx = req.adminContext!;
    const workspaceAdminId = getEffectiveAdminId(req);
    const nowMs = Date.now();
    reconcileScheduledTestsAndAttendance(nowMs);

    const canSeeAudit = hasAdminPermission(ctx, 'audit_logs', 'view');
    const cacheKey = `admin:dashboard:${workspaceAdminId}:${canSeeAudit ? 1 : 0}`;

    const payload = appCache.getOrCompute(cacheKey, 6_000, () => {
      const counts = sqlite
        .prepare(
          `SELECT
             (SELECT COUNT(*) FROM students WHERE admin_id = ?) as totalStudents,
             (SELECT COUNT(*) FROM teachers WHERE admin_id = ?) as totalTeachers,
             (SELECT COUNT(*) FROM questions WHERE admin_id = ?) as totalQuestions,
             (SELECT COUNT(*) FROM examinations WHERE admin_id = ?) as totalExams,
             (SELECT COUNT(*) FROM results WHERE admin_id = ?) as totalAttempts,
             (SELECT COALESCE(AVG(percentage), 0) FROM results WHERE admin_id = ?) as avgScore,
             (SELECT COUNT(*) FROM password_reset_requests WHERE status = 'pending' AND admin_id = ?) as pendingResets`
        )
        .get(
          workspaceAdminId,
          workspaceAdminId,
          workspaceAdminId,
          workspaceAdminId,
          workspaceAdminId,
          workspaceAdminId,
          workspaceAdminId
        ) as any;

      const subjectPerformance = sqlite
        .prepare(
          `SELECT sub.name as subjectName,
                  COUNT(r.id) as attempts,
                  ROUND(AVG(r.percentage), 1) as avgPercentage,
                  ROUND(AVG(r.accuracy), 1) as avgAccuracy
           FROM results r
           JOIN examinations e ON e.id = r.examination_id
           JOIN subjects sub ON sub.id = e.subject_id
           WHERE r.admin_id = ?
           GROUP BY sub.id
           ORDER BY avgPercentage DESC`
        )
        .all(workspaceAdminId);

      const examTrend = sqlite
        .prepare(
          `SELECT e.title as examTitle,
                  COUNT(r.id) as attempts,
                  ROUND(AVG(r.percentage), 1) as avgPercentage,
                  ROUND(MAX(r.percentage), 1) as topPercentage
           FROM examinations e
           LEFT JOIN results r ON r.examination_id = e.id AND r.admin_id = e.admin_id
           WHERE e.admin_id = ?
           GROUP BY e.id
           ORDER BY e.created_at ASC`
        )
        .all(workspaceAdminId);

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
           WHERE s.admin_id = ? AND r.admin_id = ?
           GROUP BY s.id
           ORDER BY avgPercentage DESC, avgAccuracy DESC
           LIMIT 8`
        )
        .all(workspaceAdminId, workspaceAdminId);

      const recentActivities = canSeeAudit
        ? sqlite
            .prepare(
              `SELECT id, actor_name as actorName, actor_role as actorRole, action, details, created_at as createdAt
               FROM activity_logs
               WHERE admin_id = ? OR (admin_id IS NULL AND actor_user_id = ?)
               ORDER BY id DESC
               LIMIT 12`
            )
            .all(workspaceAdminId, workspaceAdminId)
        : [];

      const allScheduledExams = buildAdminExaminationList(nowMs, {
        adminId: workspaceAdminId,
      });
      const schedulingSummary = {
        totalTests: allScheduledExams.length,
        activeCount: allScheduledExams.filter((e) => e.computedStatus === 'Active').length,
        scheduledCount: allScheduledExams.filter(
          (e) => e.computedStatus === 'Scheduled' || e.computedStatus === 'Published'
        ).length,
        lockedCount: allScheduledExams.filter((e) => e.computedStatus === 'Locked').length,
        totalAbsentMarked: allScheduledExams.reduce(
          (sum, e) => sum + Number(e.absentCount || 0),
          0
        ),
      };

      return {
        serverTimeIso: new Date(nowMs).toISOString(),
        workspaceAdminId,
        stats: {
          totalStudents: Number(counts.totalStudents || 0),
          totalTeachers: Number(counts.totalTeachers || 0),
          totalQuestions: Number(counts.totalQuestions || 0),
          totalExams: Number(counts.totalExams || 0),
          totalAttempts: Number(counts.totalAttempts || 0),
          averageScore: round2(Number(counts.avgScore || 0)),
          pendingResets: Number(counts.pendingResets || 0),
        },
        schedulingSummary,
        scheduledExams: allScheduledExams.slice(0, 6),
        subjectPerformance,
        examTrend,
        topStudents,
        recentActivities,
        leaderboardEnabled:
          getAdminSetting(workspaceAdminId, 'leaderboard_enabled', 'true') === 'true',
      };
    });

    res.json(payload);
  });

  // ---- Student Management ----
  adminRouter.get(
    '/students',
    requireAdminPermission('students', 'view'),
    (req: AdminAuthedRequest, res) => {
      const search = String(req.query.search || '').trim();
      const teacherId = req.query.teacherId ? Number(req.query.teacherId) : null;
      const status = String(req.query.status || 'all');
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = Math.min(100, Math.max(5, Number(req.query.limit || 20)));
      const offset = (page - 1) * limit;

      const where: string[] = ['1=1'];
      const params: any[] = [];

      const ownerFilter = getOwnershipSqlFilter(req, 's.admin_id');
      if (ownerFilter.clause) {
        where.push(ownerFilter.clause);
        params.push(...ownerFilter.params);
      }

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
                  s.created_by as createdBy, cu.full_name as createdByName,
                  s.updated_by as updatedBy, uu.full_name as updatedByName,
                  u.full_name as fullName, u.username, u.email, u.mobile, u.is_active as isActive,
                  tsa.teacher_id as teacherId, t.teacher_code as teacherCode, tu.full_name as teacherName,
                  COALESCE(rs.testsCompleted, 0) as testsCompleted,
                  COALESCE(rs.avgPercentage, 0) as avgPercentage,
                  (SELECT r.percentage FROM results r WHERE r.student_id = s.id ORDER BY r.created_at DESC LIMIT 1) as latestPercentage
           FROM students s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN users cu ON cu.id = s.created_by
           LEFT JOIN users uu ON uu.id = s.updated_by
           LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
           LEFT JOIN teachers t ON t.id = tsa.teacher_id
           LEFT JOIN users tu ON tu.id = t.user_id
           LEFT JOIN (
             SELECT student_id, COUNT(*) as testsCompleted, ROUND(AVG(percentage), 1) as avgPercentage
             FROM results
             GROUP BY student_id
           ) rs ON rs.student_id = s.id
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
    }
  );

  adminRouter.get('/students/next-code', requireAdminPermission('students', 'add'), (_req, res) => {
    const row = sqlite
      .prepare(`SELECT COALESCE(MAX(id), 0) as maxId FROM students`)
      .get() as { maxId: number };
    const nextCode = generateStudentCode(row.maxId + 1, 2026);
    res.json({ studentCode: nextCode });
  });

  adminRouter.post('/students', requireAdminPermission('students', 'add'), async (req: AdminAuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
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
    if (teacherId && !verifyTeacherInWorkspace(teacherId, workspaceAdminId)) {
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Cross-Workspace Teacher Assignment Blocked',
        module: 'Students',
        entityType: 'teacher',
        entityId: teacherId,
        details: `Blocked attempt to assign teacher #${teacherId} from outside workspace #${workspaceAdminId}.`,
        status: 'denied',
      });
      res.status(403).json({ error: 'Access denied: selected teacher does not belong to your workspace.' });
      return;
    }

    const nextSeq =
      ((sqlite.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM students`).get() as { m: number })
        .m || 0) + 1;
    const studentCode = rawCode || generateStudentCode(nextSeq, 2026);
    const username = rawUsername || studentCode;

    try {
      const passwordHash = await hashPasswordAsync(password);
      const createdAtIso = new Date().toISOString();
      let createdUserId = 0;
      let createdStudentId = 0;
      const tx = sqlite.transaction(() => {
        const uRes = sqlite
          .prepare(
            `INSERT INTO users (username, password_hash, role, full_name, email, mobile, created_at)
             VALUES (?, ?, 'student', ?, ?, ?, ?)`
          )
          .run(username, passwordHash, fullName, email, mobile, createdAtIso);
        createdUserId = Number(uRes.lastInsertRowid);

        const sRes = sqlite
          .prepare(
            `INSERT INTO students (user_id, student_code, course, created_by, updated_by, admin_id) VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            createdUserId,
            studentCode,
            course,
            req.session!.userId,
            req.session!.userId,
            workspaceAdminId
          );
        createdStudentId = Number(sRes.lastInsertRowid);

        if (teacherId) {
          sqlite
            .prepare(
              `INSERT INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
            )
            .run(teacherId, createdStudentId);
        }
      });
      runWithDbRetry(() => tx.immediate());
      notifyNewStudentUnlockedTests(createdUserId, course, createdAtIso, workspaceAdminId);
      invalidateAnalyticsCaches();

      recordAuditEvent({
        req,
        actionType: 'ADDED',
        action: 'Created Student',
        module: 'Students',
        entityType: 'student',
        entityId: createdStudentId,
        entityLabel: `${fullName} (${studentCode})`,
        details: `Added student "${fullName}" (${studentCode}) in ${course}.`,
        afterData: {
          studentId: createdStudentId,
          studentCode,
          username,
          fullName,
          course,
          email,
          mobile,
          assignedTeacherId: teacherId,
        },
      });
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

  // Bulk Student Registration via CSV Upload (multipart/form-data or raw CSV text)
  adminRouter.post(
    '/students/bulk',
    requireAdminPermission('students', 'add'),
    csvUpload.single('file'),
    async (req: AdminAuthedRequest, res) => {
      try {
        const workspaceAdminId = getEffectiveAdminId(req);
        let csvText = '';
        if (req.file && req.file.buffer) {
          csvText = req.file.buffer.toString('utf8');
        } else if (typeof req.body?.csvText === 'string') {
          csvText = req.body.csvText;
        }

        if (!csvText.trim()) {
          res.status(400).json({ error: 'Please upload a non-empty CSV file.' });
          return;
        }

        const defaultCourse = String(req.body?.defaultCourse || 'DCA').trim() || 'DCA';
        const defaultTeacherId = req.body?.defaultTeacherId
          ? Number(req.body.defaultTeacherId)
          : null;
        if (defaultTeacherId && !verifyTeacherInWorkspace(defaultTeacherId, workspaceAdminId)) {
          res.status(403).json({
            error: 'Access denied: default teacher does not belong to your workspace.',
          });
          return;
        }
        const skipInvalid =
          req.body?.skipInvalid === undefined ||
          req.body?.skipInvalid === true ||
          req.body?.skipInvalid === 'true';

        // Snapshot existing codes, usernames, and workspace teachers for accurate validation & lookup
        const existingStudentCodes = (
          sqlite.prepare(`SELECT student_code FROM students`).all() as Array<{
            student_code: string;
          }>
        ).map((r) => r.student_code);
        const existingUsernames = (
          sqlite.prepare(`SELECT username FROM users`).all() as Array<{
            username: string;
          }>
        ).map((r) => r.username);
        const maxStudentId = (
          sqlite
            .prepare(`SELECT COALESCE(MAX(id), 0) as m FROM students`)
            .get() as { m: number }
        ).m;

        const teachers = sqlite
          .prepare(
            `SELECT t.id, t.teacher_code as teacherCode, u.full_name as fullName
             FROM teachers t
             JOIN users u ON u.id = t.user_id
             WHERE t.admin_id = ?`
          )
          .all(workspaceAdminId) as Array<{ id: number; teacherCode: string; fullName: string }>;

        const teacherById = new Map<number, { id: number; fullName: string }>();
        const teacherByKey = new Map<string, { id: number; fullName: string }>();
        for (const t of teachers) {
          teacherById.set(t.id, { id: t.id, fullName: t.fullName });
          teacherByKey.set(t.teacherCode.trim().toLowerCase(), {
            id: t.id,
            fullName: t.fullName,
          });
          teacherByKey.set(t.fullName.trim().toLowerCase(), {
            id: t.id,
            fullName: t.fullName,
          });
          teacherByKey.set(String(t.id), { id: t.id, fullName: t.fullName });
        }

        const parsed = parseAndValidateStudentCsv(csvText, {
          defaultCourse,
          existingCodes: existingStudentCodes,
          existingUsernames: existingUsernames,
          startingSequence: maxStudentId + 1,
          year: 2026,
        });

        if (parsed.rows.length === 0) {
          res.status(400).json({
            error:
              'No student records found in the CSV. Make sure the file has a header row (e.g. Full Name, Course, Email, Mobile) and at least one student row.',
          });
          return;
        }
        if (parsed.rows.length > 500) {
          res.status(400).json({
            error: 'Maximum 500 student rows per CSV upload. Split larger files into batches.',
          });
          return;
        }

        const errorRecords: Array<{
          rowNumber: number;
          fullName: string;
          studentCode: string;
          errors: string[];
        }> = [];
        const validRows: Array<{
          rowNumber: number;
          fullName: string;
          course: string;
          email: string;
          mobile: string;
          studentCode: string;
          username: string;
          plainPassword: string;
          teacherId: number | null;
          teacherName: string | null;
        }> = [];

        for (const row of parsed.rows) {
          const rowErrors = [...row.errors];
          let resolvedTeacher: { id: number; fullName: string } | null = null;
          if (row.teacherRef) {
            const found = teacherByKey.get(row.teacherRef.trim().toLowerCase());
            if (found) {
              resolvedTeacher = found;
            } else {
              rowErrors.push(
                `Assigned teacher "${row.teacherRef}" was not found. Use a valid Teacher ID (e.g. TCH-1001) or teacher name.`
              );
            }
          } else if (defaultTeacherId && teacherById.has(defaultTeacherId)) {
            resolvedTeacher = teacherById.get(defaultTeacherId)!;
          }

          if (rowErrors.length > 0) {
            errorRecords.push({
              rowNumber: row.rowNumber,
              fullName: row.fullName || '(Missing Name)',
              studentCode: row.studentCode || '—',
              errors: rowErrors,
            });
            continue;
          }

          validRows.push({
            rowNumber: row.rowNumber,
            fullName: row.fullName,
            course: row.course,
            email: row.email,
            mobile: row.mobile,
            studentCode: row.studentCode,
            username: row.username,
            plainPassword: row.password || generateSecureStudentPassword(),
            teacherId: resolvedTeacher?.id ?? null,
            teacherName: resolvedTeacher?.fullName ?? null,
          });
        }

        if (!skipInvalid && errorRecords.length > 0) {
          res.status(400).json({
            error: `CSV contains ${errorRecords.length} invalid row(s). Fix errors or enable "Skip invalid rows" to import valid records.`,
            errors: errorRecords,
          });
          return;
        }

        if (validRows.length === 0) {
          res.status(400).json({
            error: 'No valid student rows to import. Review the validation errors below.',
            errors: errorRecords,
          });
          return;
        }

        // Hash all passwords asynchronously in bounded parallel chunks (never store plaintext)
        const hashedRows: Array<(typeof validRows)[number] & { passwordHash: string }> = [];
        const CHUNK_SIZE = 16;
        for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
          const chunk = validRows.slice(i, i + CHUNK_SIZE);
          const hashes = await Promise.all(
            chunk.map((item) => hashPasswordAsync(item.plainPassword))
          );
          chunk.forEach((item, idx) => {
            hashedRows.push({ ...item, passwordHash: hashes[idx] });
          });
        }

        const createdStudents: Array<{
          id: number;
          rowNumber: number;
          fullName: string;
          studentCode: string;
          username: string;
          password: string;
          course: string;
          email: string;
          mobile: string;
          teacherName: string | null;
        }> = [];

        const createdAtIso = new Date().toISOString();
        const createdUserCoursePairs: Array<{ userId: number; course: string }> = [];

        const insertUser = sqlite.prepare(
          `INSERT INTO users (username, password_hash, role, full_name, email, mobile, created_at)
           VALUES (?, ?, 'student', ?, ?, ?, ?)`
        );
        const insertStudent = sqlite.prepare(
          `INSERT INTO students (user_id, student_code, course, created_by, updated_by, admin_id) VALUES (?, ?, ?, ?, ?, ?)`
        );
        const insertAssign = sqlite.prepare(
          `INSERT INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
        );

        const tx = sqlite.transaction(() => {
          for (const item of hashedRows) {
            const uRes = insertUser.run(
              item.username,
              item.passwordHash,
              item.fullName,
              item.email,
              item.mobile,
              createdAtIso
            );
            const userId = Number(uRes.lastInsertRowid);
            const sRes = insertStudent.run(
              userId,
              item.studentCode,
              item.course,
              req.session!.userId,
              req.session!.userId,
              workspaceAdminId
            );
            const studentId = Number(sRes.lastInsertRowid);
            if (item.teacherId) {
              insertAssign.run(item.teacherId, studentId);
            }
            createdUserCoursePairs.push({ userId, course: item.course });
            createdStudents.push({
              id: studentId,
              rowNumber: item.rowNumber,
              fullName: item.fullName,
              studentCode: item.studentCode,
              username: item.username,
              password: item.plainPassword,
              course: item.course,
              email: item.email,
              mobile: item.mobile,
              teacherName: item.teacherName,
            });
          }
        });

        runWithDbRetry(() => tx.immediate());
        for (const pair of createdUserCoursePairs) {
          notifyNewStudentUnlockedTests(pair.userId, pair.course, createdAtIso, workspaceAdminId);
        }
        invalidateAnalyticsCaches();

        recordAuditEvent({
          req,
          actionType: 'ADDED',
          action: 'Bulk Imported Students',
          module: 'Students',
          details: `Registered ${createdStudents.length} student(s) via CSV (${errorRecords.length} skipped).`,
          afterData: {
            createdCount: createdStudents.length,
            skippedCount: errorRecords.length,
            defaultCourse,
            studentCodes: createdStudents.slice(0, 25).map((s) => s.studentCode),
          },
        });

        res.status(201).json({
          createdCount: createdStudents.length,
          skippedCount: errorRecords.length,
          totalProcessed: parsed.rows.length,
          createdStudents,
          errors: errorRecords,
        });
      } catch (err: any) {
        if (String(err?.message).includes('UNIQUE')) {
          res.status(409).json({
            error:
              'A duplicate Student ID or Username conflict occurred during import. Refresh and try again.',
          });
          return;
        }
        res.status(500).json({
          error: err?.message || 'Failed to process bulk CSV student import.',
        });
      }
    }
  );

  adminRouter.put('/students/:id', requireAdminPermission('students', 'edit'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const student = sqlite
      .prepare(
        `SELECT s.*, u.username, u.full_name, u.email, u.mobile, u.is_active,
                tsa.teacher_id as assigned_teacher_id
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         WHERE s.id = ?`
      )
      .get(id) as any;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, student.admin_id, 'Students', 'student', id)) {
      return;
    }

    const workspaceAdminId = getEffectiveAdminId(req);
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

    if (teacherId && !verifyTeacherInWorkspace(teacherId, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: selected teacher does not belong to your workspace.',
      });
      return;
    }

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
        .prepare(`UPDATE students SET course = ?, updated_by = ? WHERE id = ?`)
        .run(course, req.session!.userId, id);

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
    invalidateAnalyticsCaches();

    const updated = sqlite
      .prepare(
        `SELECT s.*, u.username, u.full_name, u.email, u.mobile, u.is_active,
                tsa.teacher_id as assigned_teacher_id
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         WHERE s.id = ?`
      )
      .get(id) as any;

    recordAuditEvent({
      req,
      actionType: 'EDITED',
      action: 'Updated Student',
      module: 'Students',
      entityType: 'student',
      entityId: id,
      entityLabel: `${updated?.full_name || student.full_name} (${student.student_code})`,
      details: `Updated profile/assignment for student ${student.student_code}.`,
      beforeData: {
        fullName: student.full_name,
        course: student.course,
        email: student.email || '',
        mobile: student.mobile || '',
        isActive: Boolean(student.is_active),
        assignedTeacherId: student.assigned_teacher_id ?? null,
      },
      afterData: {
        fullName: updated?.full_name ?? student.full_name,
        course: updated?.course ?? course,
        email: updated?.email ?? '',
        mobile: updated?.mobile ?? '',
        isActive: Boolean(updated?.is_active),
        assignedTeacherId: updated?.assigned_teacher_id ?? null,
      },
    });
    res.json({ success: true });
  });

  adminRouter.post('/students/:id/reset-password', requireAdminPermission('students', 'manage'), async (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '').trim();
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const student = sqlite
      .prepare(
        `SELECT s.user_id, s.student_code, s.admin_id, u.full_name FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
      )
      .get(id) as any;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, student.admin_id, 'Students', 'student', id)) {
      return;
    }
    const hashed = await hashPasswordAsync(newPassword);
    runWithDbRetry(() =>
      sqlite.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashed, student.user_id)
    );
    recordAuditEvent({
      req,
      actionType: 'RESET',
      action: 'Reset Student Password',
      module: 'Students',
      entityType: 'student',
      entityId: id,
      entityLabel: `${student.full_name} (${student.student_code})`,
      details: `Administrator reset login password for student ${student.student_code}.`,
      afterData: { studentCode: student.student_code, passwordReset: true },
    });
    res.json({ success: true });
  });

  adminRouter.delete('/students/:id', requireAdminPermission('students', 'delete'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const student = sqlite
      .prepare(`SELECT * FROM students WHERE id = ?`)
      .get(id) as any;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, student.admin_id, 'Students', 'student', id)) {
      return;
    }
    const userRow = sqlite
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(student.user_id) as any;
    const assignment = sqlite
      .prepare(`SELECT teacher_id FROM teacher_student_assignments WHERE student_id = ?`)
      .get(id) as { teacher_id: number } | undefined;
    const examAssigns = (
      sqlite
        .prepare(`SELECT examination_id FROM examination_assignments WHERE student_id = ?`)
        .all(id) as Array<{ examination_id: number }>
    ).map((r) => r.examination_id);

    sqlite.prepare(`DELETE FROM users WHERE id = ?`).run(student.user_id);
    invalidateAnalyticsCaches();

    const label = `${userRow?.full_name || student.student_code} (${student.student_code})`;
    archiveAndLogDeletion({
      req,
      entityType: 'student',
      entityId: id,
      entityLabel: label,
      module: 'Students',
      action: 'Deleted Student',
      details: `Deleted student account ${label} (${student.course}). Recoverable via Activity Logs.`,
      beforeData: {
        studentId: id,
        studentCode: student.student_code,
        username: userRow?.username,
        fullName: userRow?.full_name,
        course: student.course,
        email: userRow?.email || '',
        mobile: userRow?.mobile || '',
        isActive: Boolean(userRow?.is_active),
        assignedTeacherId: assignment?.teacher_id ?? null,
      },
      restorePayload: {
        user: userRow,
        student,
        teacherId: assignment?.teacher_id ?? null,
        examAssignmentIds: examAssigns,
      },
    });
    res.json({ success: true });
  });

  adminRouter.get(
    '/students/:id/profile',
    requireAnyAdminPermission([
      ['students', 'view'],
      ['results', 'view'],
      ['reports', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const id = Number(req.params.id);
      const stuOwner = sqlite.prepare(`SELECT admin_id FROM students WHERE id = ?`).get(id) as { admin_id: number | null } | undefined;
      if (!stuOwner) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }
      if (!enforceRecordOwnership(req, res, stuOwner.admin_id, 'Students', 'student', id)) {
        return;
      }
      const data = getStudentFullAnalytics(id);
      if (!data) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }
      res.json(data);
    }
  );

  // ---- Teacher Management ----
  adminRouter.get(
    '/teachers',
    requireAdminPermission('teachers', 'view'),
    (req: AdminAuthedRequest, res) => {
      const search = String(req.query.search || '').trim();
      const conditions: string[] = [];
      const params: any[] = [];
      const ownerFilter = getOwnershipSqlFilter(req, 't.admin_id');
      if (ownerFilter.clause) {
        conditions.push(ownerFilter.clause);
        params.push(...ownerFilter.params);
      }
      if (search) {
        conditions.push(`(u.full_name LIKE ? OR t.teacher_code LIKE ? OR t.department LIKE ? OR u.email LIKE ?)`);
        params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const rows = sqlite
        .prepare(
          `SELECT t.id, t.user_id as userId, t.teacher_code as teacherCode, t.department, t.created_at as createdAt,
                  t.created_by as createdBy, cu.full_name as createdByName,
                  t.updated_by as updatedBy, uu.full_name as updatedByName,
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
           LEFT JOIN users cu ON cu.id = t.created_by
           LEFT JOIN users uu ON uu.id = t.updated_by
           ${where}
           ORDER BY t.id DESC`
        )
        .all(...params) as any[];

      res.json({
        teachers: rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) })),
      });
    }
  );

  adminRouter.get('/teachers/next-code', requireAdminPermission('teachers', 'add'), (_req, res) => {
    const row = sqlite
      .prepare(`SELECT COALESCE(MAX(id), 0) as maxId FROM teachers`)
      .get() as { maxId: number };
    res.json({ teacherCode: generateTeacherCode(row.maxId + 1) });
  });

  adminRouter.post('/teachers', requireAdminPermission('teachers', 'add'), async (req: AdminAuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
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
      const passwordHash = await hashPasswordAsync(password);
      let teacherId = 0;
      const tx = sqlite.transaction(() => {
        const uRes = sqlite
          .prepare(
            `INSERT INTO users (username, password_hash, role, full_name, email, mobile)
             VALUES (?, ?, 'teacher', ?, ?, ?)`
          )
          .run(username, passwordHash, fullName, email, mobile);
        const tRes = sqlite
          .prepare(
            `INSERT INTO teachers (user_id, teacher_code, department, created_by, updated_by, admin_id) VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            Number(uRes.lastInsertRowid),
            teacherCode,
            department,
            req.session!.userId,
            req.session!.userId,
            workspaceAdminId
          );
        teacherId = Number(tRes.lastInsertRowid);
      });
      runWithDbRetry(() => tx.immediate());
      invalidateAnalyticsCaches();

      recordAuditEvent({
        req,
        actionType: 'ADDED',
        action: 'Created Teacher',
        module: 'Teachers',
        entityType: 'teacher',
        entityId: teacherId,
        entityLabel: `${fullName} (${teacherCode})`,
        details: `Created teacher account "${fullName}" (${teacherCode}) in ${department}.`,
        afterData: {
          teacherId,
          teacherCode,
          username,
          fullName,
          department,
          email,
          mobile,
        },
      });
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

  adminRouter.put('/teachers/:id', requireAdminPermission('teachers', 'edit'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const teacher = sqlite
      .prepare(
        `SELECT t.*, u.username, u.full_name, u.email, u.mobile, u.is_active
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(id) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, teacher.admin_id, 'Teachers', 'teacher', id)) {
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
        .prepare(`UPDATE teachers SET department = ?, updated_by = ? WHERE id = ?`)
        .run(department, req.session!.userId, id);
    });
    tx();
    invalidateAnalyticsCaches();

    const updated = sqlite
      .prepare(
        `SELECT t.*, u.full_name, u.email, u.mobile, u.is_active
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(id) as any;

    recordAuditEvent({
      req,
      actionType: 'EDITED',
      action: 'Updated Teacher',
      module: 'Teachers',
      entityType: 'teacher',
      entityId: id,
      entityLabel: `${updated?.full_name || teacher.full_name} (${teacher.teacher_code})`,
      details: `Updated profile details for teacher ${teacher.teacher_code}.`,
      beforeData: {
        fullName: teacher.full_name,
        department: teacher.department,
        email: teacher.email || '',
        mobile: teacher.mobile || '',
        isActive: Boolean(teacher.is_active),
      },
      afterData: {
        fullName: updated?.full_name ?? teacher.full_name,
        department: updated?.department ?? department,
        email: updated?.email ?? '',
        mobile: updated?.mobile ?? '',
        isActive: Boolean(updated?.is_active),
      },
    });
    res.json({ success: true });
  });

  adminRouter.post('/teachers/:id/reset-password', requireAdminPermission('teachers', 'manage'), async (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '').trim();
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const teacher = sqlite
      .prepare(
        `SELECT t.user_id, t.teacher_code, t.admin_id, u.full_name FROM teachers t JOIN users u ON u.id = t.user_id WHERE t.id = ?`
      )
      .get(id) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, teacher.admin_id, 'Teachers', 'teacher', id)) {
      return;
    }
    const hashed = await hashPasswordAsync(newPassword);
    runWithDbRetry(() =>
      sqlite.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashed, teacher.user_id)
    );
    recordAuditEvent({
      req,
      actionType: 'RESET',
      action: 'Reset Teacher Password',
      module: 'Teachers',
      entityType: 'teacher',
      entityId: id,
      entityLabel: `${teacher.full_name} (${teacher.teacher_code})`,
      details: `Administrator reset login password for teacher ${teacher.teacher_code}.`,
      afterData: { teacherCode: teacher.teacher_code, passwordReset: true },
    });
    res.json({ success: true });
  });

  adminRouter.put('/teachers/:id/assignments', requireAdminPermission('teachers', 'manage'), (req: AdminAuthedRequest, res) => {
    const teacherId = Number(req.params.id);
    const studentIds: number[] = Array.isArray(req.body?.studentIds)
      ? req.body.studentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    const teacher = sqlite
      .prepare(
        `SELECT t.id, t.teacher_code, t.admin_id, u.full_name FROM teachers t JOIN users u ON u.id = t.user_id WHERE t.id = ?`
      )
      .get(teacherId) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, teacher.admin_id, 'Teachers', 'teacher', teacherId)) {
      return;
    }
    const workspaceAdminId = getEffectiveAdminId(req);
    if (!verifyAllStudentsInWorkspace(studentIds, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: one or more selected students do not belong to your workspace.',
      });
      return;
    }

    const beforeStudentIds = (
      sqlite
        .prepare(`SELECT student_id FROM teacher_student_assignments WHERE teacher_id = ?`)
        .all(teacherId) as Array<{ student_id: number }>
    ).map((r) => r.student_id);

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
    invalidateAnalyticsCaches();

    recordAuditEvent({
      req,
      actionType: 'UPDATED',
      action: 'Updated Teacher Student Assignments',
      module: 'Teachers',
      entityType: 'teacher',
      entityId: teacherId,
      entityLabel: `${teacher.full_name} (${teacher.teacher_code})`,
      details: `Assigned ${studentIds.length} student(s) to ${teacher.teacher_code} (previously ${beforeStudentIds.length}).`,
      beforeData: { assignedStudentIds: beforeStudentIds, count: beforeStudentIds.length },
      afterData: { assignedStudentIds: studentIds, count: studentIds.length },
    });
    res.json({ success: true, count: studentIds.length });
  });

  adminRouter.delete('/teachers/:id', requireAdminPermission('teachers', 'delete'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const teacher = sqlite
      .prepare(`SELECT * FROM teachers WHERE id = ?`)
      .get(id) as any;
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, teacher.admin_id, 'Teachers', 'teacher', id)) {
      return;
    }
    const userRow = sqlite
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(teacher.user_id) as any;
    const assignedStudentIds = (
      sqlite
        .prepare(`SELECT student_id FROM teacher_student_assignments WHERE teacher_id = ?`)
        .all(id) as Array<{ student_id: number }>
    ).map((r) => r.student_id);
    const assignedSubjectIds = (
      sqlite
        .prepare(`SELECT subject_id FROM teacher_subject_assignments WHERE teacher_id = ?`)
        .all(id) as Array<{ subject_id: number }>
    ).map((r) => r.subject_id);

    sqlite.prepare(`DELETE FROM users WHERE id = ?`).run(teacher.user_id);
    invalidateAnalyticsCaches();

    const label = `${userRow?.full_name || teacher.teacher_code} (${teacher.teacher_code})`;
    archiveAndLogDeletion({
      req,
      entityType: 'teacher',
      entityId: id,
      entityLabel: label,
      module: 'Teachers',
      action: 'Deleted Teacher',
      details: `Deleted teacher account ${label} (${teacher.department}). Recoverable via Activity Logs.`,
      beforeData: {
        teacherId: id,
        teacherCode: teacher.teacher_code,
        username: userRow?.username,
        fullName: userRow?.full_name,
        department: teacher.department,
        email: userRow?.email || '',
        mobile: userRow?.mobile || '',
        assignedStudentsCount: assignedStudentIds.length,
        assignedSubjectsCount: assignedSubjectIds.length,
      },
      restorePayload: {
        user: userRow,
        teacher,
        assignedStudentIds,
        assignedSubjectIds,
      },
    });
    res.json({ success: true });
  });

  // ---- Subject Management Module & Question Bank + PDF OCR Extraction ----
  function getEnrichedSubjects(filters?: {
    status?: string;
    course?: string;
    search?: string;
    adminId?: number | null;
  }) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (filters?.adminId != null) {
      conditions.push(`s.admin_id = ?`);
      params.push(filters.adminId);
    }
    if (filters?.status && filters.status !== 'all') {
      conditions.push(`s.status = ?`);
      params.push(filters.status);
    }
    if (filters?.course && filters.course !== 'all') {
      conditions.push(`s.course = ? COLLATE NOCASE`);
      params.push(filters.course);
    }
    if (filters?.search) {
      conditions.push(
        `(s.name LIKE ? OR s.code LIKE ? OR s.description LIKE ? OR s.course LIKE ?)`
      );
      const q = `%${filters.search}%`;
      params.push(q, q, q, q);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const rows = sqlite
      .prepare(
        `SELECT s.id, s.name, s.code, s.description, s.course, s.icon_key as iconKey,
                s.status, s.created_at as createdAt, s.updated_at as updatedAt,
                s.created_by as createdBy, cu.full_name as createdByName,
                s.updated_by as updatedBy, uu.full_name as updatedByName,
                (SELECT COUNT(*) FROM questions q WHERE q.subject_id = s.id) as questionCount,
                (SELECT COUNT(DISTINCT q.chapter) FROM questions q WHERE q.subject_id = s.id) as chapterCount,
                (SELECT COUNT(DISTINCT q.topic) FROM questions q WHERE q.subject_id = s.id) as topicCount,
                (SELECT COUNT(*) FROM examinations e WHERE e.subject_id = s.id) as examCount,
                (SELECT COUNT(*) FROM results r
                   JOIN examinations e ON e.id = r.examination_id
                  WHERE e.subject_id = s.id) as resultCount
         FROM subjects s
         LEFT JOIN users cu ON cu.id = s.created_by
         LEFT JOIN users uu ON uu.id = s.updated_by
         ${whereClause}
         ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'inactive' THEN 1 ELSE 2 END, s.name ASC`
      )
      .all(...params) as any[];

    const assignments = (
      filters?.adminId != null
        ? sqlite
            .prepare(
              `SELECT tsa.subject_id as subjectId, t.id, t.teacher_code as teacherCode, u.full_name as fullName
               FROM teacher_subject_assignments tsa
               JOIN teachers t ON t.id = tsa.teacher_id
               JOIN users u ON u.id = t.user_id
               WHERE t.admin_id = ?
               ORDER BY u.full_name ASC`
            )
            .all(filters.adminId)
        : sqlite
            .prepare(
              `SELECT tsa.subject_id as subjectId, t.id, t.teacher_code as teacherCode, u.full_name as fullName
               FROM teacher_subject_assignments tsa
               JOIN teachers t ON t.id = tsa.teacher_id
               JOIN users u ON u.id = t.user_id
               ORDER BY u.full_name ASC`
            )
            .all()
    ) as Array<{
      subjectId: number;
      id: number;
      teacherCode: string;
      fullName: string;
    }>;

    const teacherMap = new Map<
      number,
      Array<{ id: number; teacherCode: string; fullName: string }>
    >();
    for (const a of assignments) {
      const list = teacherMap.get(a.subjectId) || [];
      list.push({ id: a.id, teacherCode: a.teacherCode, fullName: a.fullName });
      teacherMap.set(a.subjectId, list);
    }

    return rows.map((r) => {
      const assignedTeachers = teacherMap.get(r.id) || [];
      const evalDel = evaluateSubjectDeletion({
        questionCount: Number(r.questionCount || 0),
        examCount: Number(r.examCount || 0),
        resultCount: Number(r.resultCount || 0),
      });
      return {
        id: r.id,
        name: r.name,
        code: r.code,
        description: r.description || '',
        course: r.course || 'All Courses',
        iconKey: r.iconKey || 'monitor',
        status: (r.status || 'active') as SubjectStatus,
        assignedTeacherIds: assignedTeachers.map((t) => t.id),
        assignedTeachers,
        questionCount: Number(r.questionCount || 0),
        chapterCount: Number(r.chapterCount || 0),
        topicCount: Number(r.topicCount || 0),
        examCount: Number(r.examCount || 0),
        resultCount: Number(r.resultCount || 0),
        canHardDelete: evalDel.canHardDelete,
        createdBy: r.createdBy ?? null,
        createdByName: r.createdByName || null,
        updatedBy: r.updatedBy ?? null,
        updatedByName: r.updatedByName || null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });
  }

  adminRouter.get(
    '/subjects',
    requireAnyAdminPermission([
      ['subjects', 'view'],
      ['question_papers', 'view'],
      ['tests', 'view'],
      ['test_scheduling', 'view'],
      ['results', 'view'],
      ['reports', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      const status = String(req.query.status || 'all').trim();
      const course = String(req.query.course || 'all').trim();
      const search = String(req.query.search || '').trim();
      const subjects = getEnrichedSubjects({ status, course, search, adminId: workspaceAdminId });
      res.json({ subjects });
    }
  );

  adminRouter.post('/subjects', requireAdminPermission('subjects', 'add'), (req: AdminAuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
    const name = String(req.body?.name || '').trim();
    const rawCode = String(req.body?.code || '').trim().toUpperCase();
    const description = String(req.body?.description || '').trim();
    const course = String(req.body?.course || 'All Courses').trim() || 'All Courses';
    const iconKey = String(req.body?.iconKey || 'monitor').trim() || 'monitor';
    const rawStatus = String(req.body?.status || 'active').trim().toLowerCase();
    const status: SubjectStatus =
      rawStatus === 'inactive' || rawStatus === 'archived' ? rawStatus : 'active';
    const assignedTeacherIds: number[] = Array.isArray(req.body?.assignedTeacherIds)
      ? Array.from(
          new Set(
            req.body.assignedTeacherIds
              .map((id: any) => Number(id))
              .filter((id: number) => Number.isInteger(id) && id > 0)
          )
        )
      : req.body?.assignedTeacherId
      ? [Number(req.body.assignedTeacherId)].filter((id) => Number.isInteger(id) && id > 0)
      : [];

    if (!name) {
      res.status(400).json({ error: 'Subject name is required.' });
      return;
    }
    if (!verifyAllTeachersInWorkspace(assignedTeacherIds, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: one or more assigned teachers do not belong to your workspace.',
      });
      return;
    }

    const existingCodes = (
      sqlite
        .prepare(`SELECT code FROM subjects WHERE admin_id = ?`)
        .all(workspaceAdminId) as Array<{ code: string }>
    ).map((r) => r.code);
    const code = rawCode || generateSubjectCode(name, existingCodes);

    try {
      let subjectId = 0;
      const tx = sqlite.transaction(() => {
        const r = sqlite
          .prepare(
            `INSERT INTO subjects (name, code, description, course, icon_key, status, created_by, updated_by, created_at, updated_at, admin_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'), ?)`
          )
          .run(
            name,
            code,
            description,
            course,
            iconKey,
            status,
            req.session!.userId,
            req.session!.userId,
            workspaceAdminId
          );
        subjectId = Number(r.lastInsertRowid);

        if (assignedTeacherIds.length > 0) {
          const insertAssign = sqlite.prepare(
            `INSERT OR IGNORE INTO teacher_subject_assignments (teacher_id, subject_id) VALUES (?, ?)`
          );
          for (const tId of assignedTeacherIds) {
            insertAssign.run(tId, subjectId);
          }
        }
      });
      runWithDbRetry(() => tx.immediate());
      invalidateAnalyticsCaches();

      recordAuditEvent({
        req,
        actionType: 'ADDED',
        action: 'Created Subject',
        module: 'Subjects',
        entityType: 'subject',
        entityId: subjectId,
        entityLabel: `${name} (${code})`,
        details: `Added subject "${name}" (${code}) for ${course}.`,
        afterData: {
          subjectId,
          name,
          code,
          description,
          course,
          iconKey,
          status,
          assignedTeacherIds,
        },
      });

      const created = getEnrichedSubjects({ adminId: workspaceAdminId }).find(
        (s) => s.id === subjectId
      );
      res.status(201).json(
        created || { id: subjectId, name, code, description, course, iconKey, status }
      );
    } catch {
      res.status(409).json({ error: 'A subject with that name or code already exists in your workspace.' });
    }
  });

  adminRouter.put('/subjects/:id', requireAdminPermission('subjects', 'edit'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = sqlite
      .prepare(`SELECT * FROM subjects WHERE id = ?`)
      .get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, existing.admin_id, 'Subjects', 'subject', id)) {
      return;
    }
    const workspaceAdminId = getEffectiveAdminId(req);

    const beforeTeacherIds = (
      sqlite
        .prepare(`SELECT teacher_id FROM teacher_subject_assignments WHERE subject_id = ?`)
        .all(id) as Array<{ teacher_id: number }>
    ).map((r) => r.teacher_id);

    const name =
      req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
    const code =
      req.body?.code !== undefined
        ? String(req.body.code).trim().toUpperCase() || existing.code
        : existing.code;
    const description =
      req.body?.description !== undefined
        ? String(req.body.description).trim()
        : existing.description || '';
    const course =
      req.body?.course !== undefined
        ? String(req.body.course).trim() || 'All Courses'
        : existing.course || 'All Courses';
    const iconKey =
      req.body?.iconKey !== undefined
        ? String(req.body.iconKey).trim() || 'monitor'
        : existing.icon_key || 'monitor';
    const rawStatus =
      req.body?.status !== undefined
        ? String(req.body.status).trim().toLowerCase()
        : existing.status || 'active';
    const status: SubjectStatus =
      rawStatus === 'inactive' || rawStatus === 'archived' ? rawStatus : 'active';

    const hasTeacherAssignmentUpdate =
      req.body?.assignedTeacherIds !== undefined ||
      req.body?.assignedTeacherId !== undefined;
    const assignedTeacherIds: number[] = Array.isArray(req.body?.assignedTeacherIds)
      ? Array.from(
          new Set(
            req.body.assignedTeacherIds
              .map((tid: any) => Number(tid))
              .filter((tid: number) => Number.isInteger(tid) && tid > 0)
          )
        )
      : req.body?.assignedTeacherId
      ? [Number(req.body.assignedTeacherId)].filter(
          (tid) => Number.isInteger(tid) && tid > 0
        )
      : [];

    if (!name) {
      res.status(400).json({ error: 'Subject name cannot be empty.' });
      return;
    }
    if (hasTeacherAssignmentUpdate && !verifyAllTeachersInWorkspace(assignedTeacherIds, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: one or more assigned teachers do not belong to your workspace.',
      });
      return;
    }

    try {
      const tx = sqlite.transaction(() => {
        sqlite
          .prepare(
            `UPDATE subjects
             SET name = ?, code = ?, description = ?, course = ?, icon_key = ?, status = ?, updated_by = ?, updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(name, code, description, course, iconKey, status, req.session!.userId, id);

        if (hasTeacherAssignmentUpdate) {
          sqlite
            .prepare(`DELETE FROM teacher_subject_assignments WHERE subject_id = ?`)
            .run(id);
          const insertAssign = sqlite.prepare(
            `INSERT OR IGNORE INTO teacher_subject_assignments (teacher_id, subject_id) VALUES (?, ?)`
          );
          for (const tId of assignedTeacherIds) {
            insertAssign.run(tId, id);
          }
        }
      });
      runWithDbRetry(() => tx.immediate());
      invalidateAnalyticsCaches();
      appCache.invalidatePrefix('exam:bundle:');

      recordAuditEvent({
        req,
        actionType: 'EDITED',
        action: 'Updated Subject',
        module: 'Subjects',
        entityType: 'subject',
        entityId: id,
        entityLabel: `${name} (${code})`,
        details: `Updated subject "${name}" (${code}) · Status: ${status}.`,
        beforeData: {
          name: existing.name,
          code: existing.code,
          description: existing.description || '',
          course: existing.course || 'All Courses',
          iconKey: existing.icon_key || 'monitor',
          status: existing.status || 'active',
          assignedTeacherIds: beforeTeacherIds,
        },
        afterData: {
          name,
          code,
          description,
          course,
          iconKey,
          status,
          assignedTeacherIds: hasTeacherAssignmentUpdate ? assignedTeacherIds : beforeTeacherIds,
        },
      });

      const updated = getEnrichedSubjects({ adminId: workspaceAdminId }).find((s) => s.id === id);
      res.json({ subject: updated });
    } catch {
      res.status(409).json({ error: 'Another subject in your workspace already uses that name or code.' });
    }
  });

  adminRouter.delete('/subjects/:id', requireAdminPermission('subjects', 'delete'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = sqlite
      .prepare(`SELECT * FROM subjects WHERE id = ?`)
      .get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, existing.admin_id, 'Subjects', 'subject', id)) {
      return;
    }

    const counts = sqlite
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM questions WHERE subject_id = ?) as questionCount,
           (SELECT COUNT(*) FROM examinations WHERE subject_id = ?) as examCount,
           (SELECT COUNT(*) FROM results r JOIN examinations e ON e.id = r.examination_id WHERE e.subject_id = ?) as resultCount`
      )
      .get(id, id, id) as {
      questionCount: number;
      examCount: number;
      resultCount: number;
    };

    const evaluation = evaluateSubjectDeletion(counts);
    const confirmDeleteHistory =
      req.body?.confirmDeleteHistory === true ||
      String(req.query.confirmDeleteHistory || '').toLowerCase() === 'true';
    const confirmationCode = String(
      req.body?.confirmationCode || req.query.confirmationCode || ''
    )
      .trim()
      .toUpperCase();
    const expectedCode = String(existing.code || '').trim().toUpperCase();

    if (!evaluation.canHardDelete) {
      if (!confirmDeleteHistory || confirmationCode !== expectedCode) {
        res.status(409).json({
          error: evaluation.reason,
          hasHistoricalData: true,
          requiresExplicitConfirmation: true,
          expectedCode,
          counts,
        });
        return;
      }
    }

    const assignedTeacherIds = (
      sqlite
        .prepare(`SELECT teacher_id FROM teacher_subject_assignments WHERE subject_id = ?`)
        .all(id) as Array<{ teacher_id: number }>
    ).map((r) => r.teacher_id);

    const deleteTx = sqlite.transaction(() => {
      // Unlink optional references before deleting subject so orphan pointers never linger
      sqlite.prepare(`UPDATE question_banks SET subject_id = NULL WHERE subject_id = ?`).run(id);
      sqlite.prepare(`UPDATE html_imports SET subject_id = NULL WHERE subject_id = ?`).run(id);
      sqlite.prepare(`DELETE FROM subjects WHERE id = ?`).run(id);
    });
    runWithDbRetry(() => deleteTx.immediate());
    invalidateAnalyticsCaches();
    appCache.invalidatePrefix('exam:bundle:');

    const label = `${existing.name} (${existing.code})`;
    if (evaluation.canHardDelete) {
      archiveAndLogDeletion({
        req,
        entityType: 'subject',
        entityId: id,
        entityLabel: label,
        module: 'Subjects',
        action: 'Deleted Subject',
        details: `Deleted subject "${existing.name}" (${existing.code}). Recoverable via Activity Logs.`,
        beforeData: {
          subjectId: id,
          name: existing.name,
          code: existing.code,
          description: existing.description || '',
          course: existing.course || 'All Courses',
          status: existing.status || 'active',
          assignedTeacherIds,
        },
        restorePayload: {
          subject: existing,
          assignedTeacherIds,
        },
      });
    } else {
      recordAuditEvent({
        req,
        actionType: 'DELETED',
        action: 'Deleted Subject (Explicit Confirmation)',
        module: 'Subjects',
        entityType: 'subject',
        entityId: id,
        entityLabel: label,
        details: `Permanently deleted subject "${existing.name}" (${existing.code}) with explicit confirmation (${counts.questionCount} question(s), ${counts.examCount} exam(s), ${counts.resultCount} historical result(s)).`,
        beforeData: {
          subjectId: id,
          name: existing.name,
          code: existing.code,
          description: existing.description || '',
          course: existing.course || 'All Courses',
          status: existing.status || 'active',
          assignedTeacherIds,
          linkedCounts: counts,
        },
      });
    }
    res.json({ success: true, deletedWithHistory: !evaluation.canHardDelete, counts });
  });

  adminRouter.get(
    '/question-banks',
    requireAnyAdminPermission([
      ['question_papers', 'view'],
      ['tests', 'view'],
      ['test_scheduling', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      const rows = sqlite
        .prepare(
          `SELECT qb.id, qb.title, qb.file_name as fileName, qb.subject_id as subjectId,
                  s.name as subjectName, qb.created_at as createdAt,
                  (SELECT COUNT(*) FROM questions q WHERE q.bank_id = qb.id) as questionCount
           FROM question_banks qb
           LEFT JOIN subjects s ON s.id = qb.subject_id
           WHERE qb.admin_id = ?
           ORDER BY qb.id DESC`
        )
        .all(workspaceAdminId);
      res.json({ banks: rows });
    }
  );

  adminRouter.post(
    '/question-banks/extract-pdf',
    requireAdminPermission('question_papers', 'add'),
    pdfRateLimiter,
    upload.array('pdfs', 5),
    async (req: AdminAuthedRequest, res) => {
      try {
        const workspaceAdminId = getEffectiveAdminId(req);
        const files = (req.files as Express.Multer.File[]) || [];
        if (files.length === 0) {
          res.status(400).json({ error: 'Please select at least one PDF file to upload.' });
          return;
        }
        const defaultSubject = String(
          req.body?.defaultSubject || 'Computer Fundamentals'
        ).trim();
        const subjects = (
          sqlite
            .prepare(`SELECT name FROM subjects WHERE admin_id = ?`)
            .all(workspaceAdminId) as { name: string }[]
        ).map((s) => s.name);

        const { fileNames, allDrafts } = await pdfJobQueue.enqueue(
          `extract-pdf:${files.length}`,
          async () => {
            const drafts: any[] = [];
            const names: string[] = [];
            for (const file of files) {
              names.push(file.originalname);
              const extracted = await extractQuestionsFromPdfBuffer(
                file.buffer,
                file.originalname,
                defaultSubject,
                subjects
              );
              drafts.push(...extracted);
            }
            return { fileNames: names, allDrafts: drafts };
          }
        );

        recordAuditEvent({
          req,
          actionType: 'UPLOADED',
          action: 'Extracted Questions from PDF',
          module: 'Question Bank',
          details: `Uploaded ${fileNames.length} PDF file(s) (${fileNames.join(', ')}) and extracted ${allDrafts.length} draft question(s).`,
          afterData: {
            fileNames,
            defaultSubject,
            extractedCount: allDrafts.length,
          },
        });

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

  adminRouter.post(
    '/question-banks/extract-text',
    requireAdminPermission('question_papers', 'add'),
    pdfRateLimiter,
    async (req: AdminAuthedRequest, res) => {
      try {
        const workspaceAdminId = getEffectiveAdminId(req);
        const rawText = String(req.body?.rawText || '').trim();
        if (rawText.length < 20) {
          res.status(400).json({ error: 'Please paste question text (at least 20 characters).' });
          return;
        }
        const defaultSubject = String(
          req.body?.defaultSubject || 'Computer Fundamentals'
        ).trim();
        const subjects = (
          sqlite
            .prepare(`SELECT name FROM subjects WHERE admin_id = ?`)
            .all(workspaceAdminId) as { name: string }[]
        ).map((s) => s.name);

        const questions = await pdfJobQueue.enqueue('extract-text', () =>
          extractQuestionsFromRawText(rawText, defaultSubject, subjects)
        );
        res.json({ extractedCount: questions.length, questions });
      } catch (err: any) {
        res.status(422).json({
          error: err?.message || 'Failed to parse questions from text.',
        });
      }
    }
  );

  adminRouter.post('/question-banks/save', requireAdminPermission('question_papers', 'add'), (req: AdminAuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
    const bankTitle = String(req.body?.bankTitle || '').trim();
    const fileName = req.body?.fileName ? String(req.body.fileName).trim() : null;
    const canPublish = hasAdminPermission(req.adminContext!, 'question_papers', 'publish');
    const publishImmediately = Boolean(req.body?.publishImmediately ?? true) && canPublish;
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
        .prepare(`SELECT id FROM subjects WHERE admin_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`)
        .get(workspaceAdminId, clean) as { id: number } | undefined;
      if (existing) return existing.id;
      const code =
        clean
          .replace(/[^a-zA-Z0-9]/g, '')
          .slice(0, 4)
          .toUpperCase() +
        '-' +
        Math.floor(100 + Math.random() * 900);
      const r = sqlite
        .prepare(
          `INSERT INTO subjects (name, code, description, created_by, updated_by, admin_id) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          clean,
          code,
          `Auto-created subject for ${clean}`,
          req.session!.userId,
          req.session!.userId,
          workspaceAdminId
        );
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
          `INSERT INTO question_banks (title, file_name, subject_id, uploaded_by, admin_id) VALUES (?, ?, ?, ?, ?)`
        )
        .run(bankTitle, fileName, primarySubjectId, req.session!.userId, workspaceAdminId);
      bankId = Number(bRes.lastInsertRowid);

      const insQ = sqlite.prepare(
        `INSERT INTO questions (bank_id, subject_id, chapter, topic, difficulty, question_number, question_text, correct_option, explanation, is_published, created_by, updated_by, admin_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          publishImmediately && correct ? 1 : 0,
          req.session!.userId,
          req.session!.userId,
          workspaceAdminId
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

    recordAuditEvent({
      req,
      actionType: 'ADDED',
      action: 'Saved Question Bank',
      module: 'Question Bank',
      entityType: 'question_bank',
      entityId: bankId,
      entityLabel: bankTitle,
      details: `Saved ${savedIds.length} structured question(s) in "${bankTitle}"${fileName ? ` (${fileName})` : ''}.`,
      afterData: {
        bankId,
        bankTitle,
        fileName,
        savedCount: savedIds.length,
        publishImmediately,
      },
    });

    res.status(201).json({
      bankId,
      savedCount: savedIds.length,
      questionIds: savedIds,
    });
  });

  adminRouter.get(
    '/questions',
    requireAnyAdminPermission([
      ['question_papers', 'view'],
      ['tests', 'view'],
      ['test_scheduling', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
      const bankId = req.query.bankId ? Number(req.query.bankId) : null;
      const difficulty = String(req.query.difficulty || '');
      const published = String(req.query.published || 'all');
      const search = String(req.query.search || '').trim();
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200)));
      const offset = (page - 1) * limit;

      const where: string[] = ['1=1'];
      const params: any[] = [];

      const ownerFilter = getOwnershipSqlFilter(req, 'q.admin_id');
      if (ownerFilter.clause) {
        where.push(ownerFilter.clause);
        params.push(...ownerFilter.params);
      }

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

      const whereSql = where.join(' AND ');
      const total = (
        sqlite
          .prepare(`SELECT COUNT(*) as c FROM questions q WHERE ${whereSql}`)
          .get(...params) as { c: number }
      ).c;

      const rows = sqlite
        .prepare(
          `SELECT q.id, q.bank_id as bankId, qb.title as bankTitle, q.subject_id as subjectId,
                  s.name as subjectName, q.chapter, q.topic, q.difficulty,
                  q.question_number as questionNumber, q.question_text as questionText,
                  q.correct_option as correctOption, q.explanation, q.is_published as isPublished,
                  q.created_by as createdBy, cu.full_name as createdByName,
                  q.created_at as createdAt
           FROM questions q
           JOIN subjects s ON s.id = q.subject_id
           LEFT JOIN question_banks qb ON qb.id = q.bank_id
           LEFT JOIN users cu ON cu.id = q.created_by
           WHERE ${whereSql}
           ORDER BY q.id DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as any[];

      const optionsMap = fetchOptionsMap(rows.map((r) => r.id));

      res.json({
        questions: rows.map((r) => ({
          ...r,
          isPublished: Boolean(r.isPublished),
          options: optionsMap.get(r.id) || [],
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    }
  );

  adminRouter.post('/questions', requireAdminPermission('question_papers', 'add'), (req: AdminAuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
    const subjectId = Number(req.body?.subjectId);
    const bankId = req.body?.bankId ? Number(req.body.bankId) : null;
    const questionText = String(req.body?.questionText || '').trim();
    const options = req.body?.options || {};
    const correctOption = ['A', 'B', 'C', 'D'].includes(req.body?.correctOption)
      ? req.body.correctOption
      : null;

    if (!subjectId || !questionText) {
      res.status(400).json({ error: 'Subject and question text are required.' });
      return;
    }
    if (!verifySubjectInWorkspace(subjectId, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: selected subject does not belong to your workspace.',
      });
      return;
    }
    if (bankId && !verifyBankInWorkspace(bankId, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: selected question bank does not belong to your workspace.',
      });
      return;
    }

    const canPublish = hasAdminPermission(req.adminContext!, 'question_papers', 'publish');
    let qId = 0;
    const tx = sqlite.transaction(() => {
      const r = sqlite
        .prepare(
          `INSERT INTO questions (bank_id, subject_id, chapter, topic, difficulty, question_text, correct_option, explanation, is_published, created_by, updated_by, admin_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          bankId,
          subjectId,
          String(req.body?.chapter || 'General').trim(),
          String(req.body?.topic || 'Fundamentals').trim(),
          ['easy', 'medium', 'hard'].includes(req.body?.difficulty)
            ? req.body.difficulty
            : 'medium',
          questionText,
          correctOption,
          String(req.body?.explanation || '').trim(),
          req.body?.isPublished !== false && correctOption && canPublish ? 1 : 0,
          req.session!.userId,
          req.session!.userId,
          workspaceAdminId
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
    invalidateAnalyticsCaches();

    recordAuditEvent({
      req,
      actionType: 'ADDED',
      action: 'Created Question',
      module: 'Question Bank',
      entityType: 'question',
      entityId: qId,
      entityLabel: `Question #${qId}`,
      details: `Added new question #${qId} (${String(req.body?.chapter || 'General').trim()} · ${String(req.body?.topic || 'Fundamentals').trim()}).`,
      afterData: {
        questionId: qId,
        subjectId,
        chapter: String(req.body?.chapter || 'General').trim(),
        topic: String(req.body?.topic || 'Fundamentals').trim(),
        difficulty: ['easy', 'medium', 'hard'].includes(req.body?.difficulty)
          ? req.body.difficulty
          : 'medium',
        questionText,
        correctOption,
        isPublished: req.body?.isPublished !== false && Boolean(correctOption),
      },
    });

    res.status(201).json({ id: qId });
  });

  adminRouter.put('/questions/:id', requireAdminPermission('question_papers', 'edit'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = sqlite
      .prepare(`SELECT * FROM questions WHERE id = ?`)
      .get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, existing.admin_id, 'Question Papers', 'question', id)) {
      return;
    }
    const workspaceAdminId = getEffectiveAdminId(req);

    const beforeOpts = sqlite
      .prepare(`SELECT option_key, option_text FROM question_options WHERE question_id = ? ORDER BY option_key ASC`)
      .all(id) as Array<{ option_key: string; option_text: string }>;

    const correctOption =
      req.body?.correctOption === null || req.body?.correctOption === ''
        ? null
        : ['A', 'B', 'C', 'D'].includes(req.body?.correctOption)
        ? req.body.correctOption
        : existing.correct_option;

    const nextSubjectId = req.body?.subjectId ? Number(req.body.subjectId) : existing.subject_id;
    if (req.body?.subjectId && !verifySubjectInWorkspace(nextSubjectId, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: selected subject does not belong to your workspace.',
      });
      return;
    }
    const nextChapter = req.body?.chapter !== undefined ? String(req.body.chapter).trim() : existing.chapter;
    const nextTopic = req.body?.topic !== undefined ? String(req.body.topic).trim() : existing.topic;
    const nextDifficulty = ['easy', 'medium', 'hard'].includes(req.body?.difficulty)
      ? req.body.difficulty
      : existing.difficulty;
    const nextQuestionText = req.body?.questionText !== undefined
      ? String(req.body.questionText).trim()
      : existing.question_text;
    const nextExplanation = req.body?.explanation !== undefined
      ? String(req.body.explanation).trim()
      : existing.explanation;
    const nextIsPublished = req.body?.isPublished !== undefined
      ? req.body.isPublished
        ? 1
        : 0
      : existing.is_published;

    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `UPDATE questions
           SET subject_id = ?, chapter = ?, topic = ?, difficulty = ?,
               question_text = ?, correct_option = ?, explanation = ?, is_published = ?, updated_by = ?
           WHERE id = ?`
        )
        .run(
          nextSubjectId,
          nextChapter,
          nextTopic,
          nextDifficulty,
          nextQuestionText,
          correctOption,
          nextExplanation,
          nextIsPublished,
          req.session!.userId,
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
    appCache.invalidatePrefix('exam:bundle:');

    const afterOpts = sqlite
      .prepare(`SELECT option_key, option_text FROM question_options WHERE question_id = ? ORDER BY option_key ASC`)
      .all(id) as Array<{ option_key: string; option_text: string }>;

    recordAuditEvent({
      req,
      actionType: 'EDITED',
      action: 'Updated Question',
      module: 'Question Bank',
      entityType: 'question',
      entityId: id,
      entityLabel: `Question #${id}`,
      details: `Edited Question #${id} (${nextChapter} · ${nextTopic}).`,
      beforeData: {
        subjectId: existing.subject_id,
        chapter: existing.chapter,
        topic: existing.topic,
        difficulty: existing.difficulty,
        questionText: existing.question_text,
        correctOption: existing.correct_option,
        explanation: existing.explanation,
        isPublished: Boolean(existing.is_published),
        options: Object.fromEntries(beforeOpts.map((o) => [o.option_key, o.option_text])),
      },
      afterData: {
        subjectId: nextSubjectId,
        chapter: nextChapter,
        topic: nextTopic,
        difficulty: nextDifficulty,
        questionText: nextQuestionText,
        correctOption,
        explanation: nextExplanation,
        isPublished: Boolean(nextIsPublished),
        options: Object.fromEntries(afterOpts.map((o) => [o.option_key, o.option_text])),
      },
    });
    res.json({ success: true });
  });

  adminRouter.delete('/questions/:id', requireAdminPermission('question_papers', 'delete'), (req: AdminAuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = sqlite
      .prepare(`SELECT * FROM questions WHERE id = ?`)
      .get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, existing.admin_id, 'Question Papers', 'question', id)) {
      return;
    }
    const options = sqlite
      .prepare(`SELECT option_key, option_text FROM question_options WHERE question_id = ? ORDER BY option_key ASC`)
      .all(id) as Array<{ option_key: string; option_text: string }>;
    const explanationRow = sqlite
      .prepare(`SELECT * FROM question_explanations WHERE question_id = ?`)
      .get(id) as any;

    sqlite.prepare(`DELETE FROM questions WHERE id = ?`).run(id);
    appCache.invalidatePrefix('exam:bundle:');
    invalidateAnalyticsCaches();

    const label = `Question #${id}: ${String(existing.question_text || '').slice(0, 60)}`;
    archiveAndLogDeletion({
      req,
      entityType: 'question',
      entityId: id,
      entityLabel: label,
      module: 'Question Bank',
      action: 'Deleted Question',
      details: `Deleted Question #${id} (${existing.chapter} · ${existing.topic}). Recoverable via Activity Logs.`,
      beforeData: {
        questionId: id,
        subjectId: existing.subject_id,
        chapter: existing.chapter,
        topic: existing.topic,
        difficulty: existing.difficulty,
        questionText: existing.question_text,
        correctOption: existing.correct_option,
        options: Object.fromEntries(options.map((o) => [o.option_key, o.option_text])),
      },
      restorePayload: {
        question: existing,
        options,
        explanationRow: explanationRow || null,
      },
    });
    res.json({ success: true });
  });

  // ---- Examination & Test Scheduling Management ----
  adminRouter.get(
    '/exams',
    requireAnyAdminPermission([
      ['tests', 'view'],
      ['test_scheduling', 'view'],
      ['attendance', 'view'],
      ['results', 'view'],
      ['reports', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      const nowMs = Date.now();
      const exams = buildAdminExaminationList(nowMs, { adminId: workspaceAdminId });
      res.json({
        serverTimeIso: new Date(nowMs).toISOString(),
        exams,
      });
    }
  );

  adminRouter.get(
    '/exams/:id/attendance',
    requireAnyAdminPermission([
      ['attendance', 'view'],
      ['tests', 'view'],
      ['test_scheduling', 'view'],
      ['reports', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid examination ID.' });
        return;
      }
      const examOwner = sqlite
        .prepare(`SELECT admin_id FROM examinations WHERE id = ?`)
        .get(id) as { admin_id: number | null } | undefined;
      if (!examOwner) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (!enforceRecordOwnership(req, res, examOwner.admin_id, 'Test Attendance', 'examination', id)) {
        return;
      }
      const report = getExamAttendanceReport(id, Date.now(), getEffectiveAdminId(req));
      if (!report) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      res.json(report);
    }
  );

  adminRouter.post(
    '/exams',
    requireAnyAdminPermission([
      ['tests', 'add'],
      ['test_scheduling', 'add'],
    ]),
    (req: AdminAuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const subjectId = Number(req.body?.subjectId);
    const durationMinutes = Math.max(5, Math.min(240, Number(req.body?.durationMinutes || 30)));
    const marksPerQuestion = Math.max(0.25, Number(req.body?.marksPerQuestion || 1));
    const negativeMarking = Math.max(0, Number(req.body?.negativeMarking || 0));
    const entryWindowMinutes = DEFAULT_ENTRY_WINDOW_MINUTES;
    const enforceEntryWindow = req.body?.enforceEntryWindow === false ? 0 : 1;

    const nowMs = Date.now();
    const rawStartDate = String(req.body?.startDate || new Date(nowMs).toISOString());
    const startMs = parseIsoTimestampMs(rawStartDate, nowMs);
    const startDate = new Date(startMs).toISOString();

    const computedEndIso = computeScheduledEndIso(
      startDate,
      durationMinutes,
      entryWindowMinutes
    );
    const rawEndDate = req.body?.endDate ? String(req.body.endDate) : computedEndIso;
    const parsedEndMs = parseIsoTimestampMs(rawEndDate, Date.parse(computedEndIso));
    const endDate = new Date(
      Math.max(parsedEndMs, Date.parse(computedEndIso))
    ).toISOString();

    const assignmentType = ['all', 'course', 'selected'].includes(req.body?.assignmentType)
      ? (req.body.assignmentType as 'all' | 'course' | 'selected')
      : 'all';
    const targetCourse = req.body?.targetCourse
      ? String(req.body.targetCourse).trim()
      : null;
    const targetStudentIds: number[] = Array.isArray(req.body?.targetStudentIds)
      ? req.body.targetStudentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const questionIds: number[] = Array.isArray(req.body?.questionIds)
      ? req.body.questionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    const requestedScheduleStatus = String(req.body?.scheduleStatus || '').toLowerCase();
    let scheduleStatus: 'draft' | 'scheduled' | 'published';
    let isPublished: boolean;
    if (requestedScheduleStatus === 'scheduled') {
      // If scheduled start time is already now or past, publish immediately
      if (startMs <= nowMs) {
        scheduleStatus = 'published';
        isPublished = true;
      } else {
        scheduleStatus = 'scheduled';
        isPublished = false;
      }
    } else if (requestedScheduleStatus === 'draft') {
      scheduleStatus = 'draft';
      isPublished = false;
    } else {
      isPublished = Boolean(req.body?.isPublished ?? true);
      scheduleStatus = isPublished ? 'published' : 'draft';
    }

    const allowAnswerReview = Boolean(req.body?.allowAnswerReview ?? true);

    if (!title || !subjectId) {
      res.status(400).json({ error: 'Examination title and subject are required.' });
      return;
    }
    if (questionIds.length === 0) {
      res.status(400).json({ error: 'Please select at least one question for this examination.' });
      return;
    }
    if (assignmentType === 'selected' && targetStudentIds.length === 0) {
      res.status(400).json({ error: 'Please select at least one student for Selected Students availability.' });
      return;
    }
    if (!verifySubjectInWorkspace(subjectId, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: selected subject does not belong to your workspace.',
      });
      return;
    }
    if (!verifyAllQuestionsInWorkspace(questionIds, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: one or more selected questions do not belong to your workspace.',
      });
      return;
    }
    if (assignmentType === 'selected' && !verifyAllStudentsInWorkspace(targetStudentIds, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: one or more selected students do not belong to your workspace.',
      });
      return;
    }

    // Strict Integrity Check: block publishing or scheduling if any selected question lacks a verified answer key
    if (isPublished || scheduleStatus === 'scheduled') {
      const ph = questionIds.map(() => '?').join(',');
      const qCheckRows = sqlite
        .prepare(
          `SELECT id, question_number as questionNumber, correct_option as correctOption
           FROM questions WHERE id IN (${ph}) AND admin_id = ?`
        )
        .all(...questionIds, workspaceAdminId) as Array<{
        id: number;
        questionNumber: number | null;
        correctOption: OptionKey | null;
      }>;
      const keyCheck = validateExamAnswerKeysForPublish(qCheckRows);
      if (!keyCheck.canPublish) {
        res.status(400).json({
          error: `Cannot publish or schedule examination: ${keyCheck.missingCount} selected question(s) are missing verified answer keys. Verify all answer keys in Answer Key Manager or save as Draft first.`,
          missingNumbers: keyCheck.missingNumbers,
        });
        return;
      }
    }

    // Enforce publish permission if creating directly as published or scheduled
    const ctx = req.adminContext!;
    if (
      (isPublished || scheduleStatus === 'scheduled') &&
      !hasAdminPermission(ctx, 'tests', 'publish') &&
      !hasAdminPermission(ctx, 'test_scheduling', 'publish')
    ) {
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Unauthorized Test Publish Attempt Blocked',
        module: 'Test Scheduling',
        details: `Admin ${ctx.adminCode} attempted to publish/schedule "${title}" without publish permission.`,
        status: 'denied',
      });
      res.status(403).json({
        error: 'Access denied: you do not have Publish permission for Tests or Test Scheduling. Save as Draft instead.',
      });
      return;
    }

    const totalMarks = round2(questionIds.length * marksPerQuestion);
    let examId = 0;

    const tx = sqlite.transaction(() => {
      const r = sqlite
        .prepare(
          `INSERT INTO examinations (
             title, description, subject_id, duration_minutes, marks_per_question, total_marks,
             negative_marking, start_date, end_date, entry_window_minutes, enforce_entry_window,
             schedule_status, assignment_type, target_course, is_published, allow_answer_review, created_by, updated_by, admin_id
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          entryWindowMinutes,
          enforceEntryWindow,
          scheduleStatus,
          assignmentType,
          targetCourse,
          isPublished ? 1 : 0,
          allowAnswerReview ? 1 : 0,
          req.session!.userId,
          req.session!.userId,
          workspaceAdminId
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
    });

    runWithDbRetry(() => tx.immediate());
    invalidateAnalyticsCaches();

    // Dispatch bulk student notifications asynchronously so publishing to 500+ students returns instantly
    if (isPublished) {
      dispatchExamNotificationsAsync({
        examId,
        adminId: workspaceAdminId,
        title,
        durationMinutes,
        totalMarks,
        assignmentType,
        targetCourse,
        targetStudentIds,
        startDateIso: startDate,
        entryWindowMinutes,
      });
    }

    const entryDeadline = computeEntryDeadlineIso(startDate, entryWindowMinutes);
    recordAuditEvent({
      req,
      actionType: isPublished ? 'PUBLISHED' : 'ADDED',
      action:
        scheduleStatus === 'scheduled'
          ? 'Scheduled Examination'
          : isPublished
          ? 'Published Examination'
          : 'Created Draft Examination',
      module: 'Examinations',
      entityType: 'examination',
      entityId: examId,
      entityLabel: title,
      details: `${
        scheduleStatus === 'scheduled'
          ? 'Scheduled'
          : isPublished
          ? 'Published'
          : 'Created draft'
      } "${title}" with ${questionIds.length} question(s) (${durationMinutes} mins, ${totalMarks} marks, start: ${startDate}, entry cutoff: ${entryDeadline}).`,
      afterData: {
        examId,
        title,
        subjectId,
        durationMinutes,
        marksPerQuestion,
        totalMarks,
        negativeMarking,
        startDate,
        entryDeadline,
        endDate,
        entryWindowMinutes,
        scheduleStatus,
        assignmentType,
        targetCourse,
        questionCount: questionIds.length,
        isPublished,
        allowAnswerReview,
      },
    });

    res.status(201).json({ id: examId, totalMarks, startDate, entryDeadline, endDate, scheduleStatus });
  });

  adminRouter.put(
    '/exams/:id',
    requireAnyAdminPermission([
      ['tests', 'edit'],
      ['test_scheduling', 'edit'],
      ['tests', 'publish'],
      ['test_scheduling', 'publish'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = sqlite
        .prepare(`SELECT * FROM examinations WHERE id = ?`)
        .get(id) as any;
      if (!existing) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (!enforceRecordOwnership(req, res, existing.admin_id, 'Examinations', 'examination', id)) {
        return;
      }
      const workspaceAdminId = getEffectiveAdminId(req);
      const ctx = req.adminContext!;
      const wantsPublishChange =
        (req.body?.isPublished !== undefined && Boolean(req.body.isPublished) !== Boolean(existing.is_published)) ||
        (req.body?.scheduleStatus !== undefined && String(req.body.scheduleStatus) !== String(existing.schedule_status));
      if (
        wantsPublishChange &&
        !hasAdminPermission(ctx, 'tests', 'publish') &&
        !hasAdminPermission(ctx, 'test_scheduling', 'publish')
      ) {
        recordAuditEvent({
          req,
          actionType: 'UNAUTHORIZED',
          action: 'Unauthorized Test Publish/Schedule Change Blocked',
          module: 'Test Scheduling',
          entityType: 'examination',
          entityId: id,
          details: `Admin ${ctx.adminCode} attempted to change publish/schedule state on exam #${id} without publish permission.`,
          status: 'denied',
        });
        res.status(403).json({
          error: 'Access denied: Publish permission is required to publish, unpublish, or reschedule tests.',
        });
        return;
      }

    const nowMs = Date.now();
    const attemptCount = (
      sqlite
        .prepare(`SELECT COUNT(*) as c FROM student_examinations WHERE examination_id = ?`)
        .get(id) as { c: number }
    ).c;

    // Determine whether this update only toggles allowAnswerReview (always safe) or modifies schedule/publishing
    const bodyKeys = Object.keys(req.body || {});
    const isOnlyAnswerReviewToggle =
      bodyKeys.length === 1 && bodyKeys[0] === 'allowAnswerReview';

    const modifyCheck = canModifyTestBeforeStart({
      nowMs,
      startDate: existing.start_date,
      isPublished: Boolean(existing.is_published),
      scheduleStatus: existing.schedule_status,
      attemptCount,
    });

    const requestedPublish =
      req.body?.isPublished !== undefined ? Boolean(req.body.isPublished) : null;
    const isPublishingDraftOrScheduled =
      !existing.is_published &&
      existing.schedule_status !== 'cancelled' &&
      requestedPublish === true;

    if (!isOnlyAnswerReviewToggle && !isPublishingDraftOrScheduled && !modifyCheck.allowed) {
      res.status(409).json({
        error:
          modifyCheck.reason ||
          'This test can only be edited, rescheduled, or unpublished before it starts.',
      });
      return;
    }

    let nextScheduleStatus = String(
      req.body?.scheduleStatus || existing.schedule_status || (existing.is_published ? 'published' : 'draft')
    ).toLowerCase();
    let isPublished =
      req.body?.isPublished !== undefined
        ? req.body.isPublished
          ? 1
          : 0
        : existing.is_published;

    if (req.body?.scheduleStatus === 'scheduled') {
      isPublished = 0;
      nextScheduleStatus = 'scheduled';
    } else if (req.body?.scheduleStatus === 'published' || req.body?.isPublished === true) {
      isPublished = 1;
      nextScheduleStatus = 'published';
    } else if (req.body?.scheduleStatus === 'draft' || req.body?.isPublished === false) {
      isPublished = 0;
      nextScheduleStatus = req.body?.scheduleStatus === 'scheduled' ? 'scheduled' : 'draft';
    }

    const allowAnswerReview =
      req.body?.allowAnswerReview !== undefined
        ? req.body.allowAnswerReview
          ? 1
          : 0
        : existing.allow_answer_review;

    const nextTitle = req.body?.title ? String(req.body.title).trim() : existing.title;
    const nextDescription =
      req.body?.description !== undefined
        ? String(req.body.description).trim()
        : existing.description;
    const nextSubjectId = req.body?.subjectId
      ? Number(req.body.subjectId)
      : existing.subject_id;
    const nextDuration = req.body?.durationMinutes
      ? Math.max(5, Math.min(240, Number(req.body.durationMinutes)))
      : existing.duration_minutes;
    const nextMarksPerQ = req.body?.marksPerQuestion
      ? Math.max(0.25, Number(req.body.marksPerQuestion))
      : existing.marks_per_question;
    const nextNegMarking =
      req.body?.negativeMarking !== undefined
        ? Math.max(0, Number(req.body.negativeMarking))
        : existing.negative_marking;
    const nextEntryWindow = Math.max(
      1,
      Number(existing.entry_window_minutes || DEFAULT_ENTRY_WINDOW_MINUTES)
    );
    const nextStartDate = req.body?.startDate
      ? new Date(parseIsoTimestampMs(String(req.body.startDate), nowMs)).toISOString()
      : existing.start_date;

    const minEndIso = computeScheduledEndIso(nextStartDate, nextDuration, nextEntryWindow);
    const requestedEndMs = req.body?.endDate
      ? parseIsoTimestampMs(String(req.body.endDate), Date.parse(minEndIso))
      : Date.parse(minEndIso);
    const nextEndDate = new Date(
      Math.max(requestedEndMs, Date.parse(minEndIso))
    ).toISOString();

    const nextAssignmentType = ['all', 'course', 'selected'].includes(req.body?.assignmentType)
      ? (req.body.assignmentType as 'all' | 'course' | 'selected')
      : (existing.assignment_type as 'all' | 'course' | 'selected');
    const nextTargetCourse =
      req.body?.targetCourse !== undefined
        ? req.body.targetCourse
          ? String(req.body.targetCourse).trim()
          : null
        : existing.target_course;
    const incomingStudentIds: number[] | null = Array.isArray(req.body?.targetStudentIds)
      ? req.body.targetStudentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : null;
    const incomingQuestionIds: number[] | null = Array.isArray(req.body?.questionIds)
      ? req.body.questionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : null;

    if (incomingQuestionIds && incomingQuestionIds.length === 0) {
      res.status(400).json({ error: 'Please select at least one question for this examination.' });
      return;
    }
    if (
      nextAssignmentType === 'selected' &&
      incomingStudentIds !== null &&
      incomingStudentIds.length === 0
    ) {
      res.status(400).json({ error: 'Please select at least one student for Selected Students availability.' });
      return;
    }
    if (req.body?.subjectId && !verifySubjectInWorkspace(nextSubjectId, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: selected subject does not belong to your workspace.',
      });
      return;
    }
    if (incomingQuestionIds && !verifyAllQuestionsInWorkspace(incomingQuestionIds, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: one or more selected questions do not belong to your workspace.',
      });
      return;
    }
    if (incomingStudentIds && !verifyAllStudentsInWorkspace(incomingStudentIds, workspaceAdminId)) {
      res.status(403).json({
        error: 'Access denied: one or more selected students do not belong to your workspace.',
      });
      return;
    }

    // If scheduled start time is already now or in the past when setting to scheduled, auto-publish now
    if (nextScheduleStatus === 'scheduled' && Date.parse(nextStartDate) <= nowMs) {
      isPublished = 1;
      nextScheduleStatus = 'published';
    }

    if (isPublished === 1 || nextScheduleStatus === 'scheduled') {
      const qCheckRows = incomingQuestionIds
        ? (sqlite
            .prepare(
              `SELECT id, question_number as questionNumber, correct_option as correctOption
               FROM questions WHERE id IN (${incomingQuestionIds.map(() => '?').join(',')})`
            )
            .all(...incomingQuestionIds) as Array<{
            questionNumber: number | null;
            correctOption: OptionKey | null;
          }>)
        : (sqlite
            .prepare(
              `SELECT eq.question_order as questionNumber, q.correct_option as correctOption
               FROM examination_questions eq
               JOIN questions q ON q.id = eq.question_id
               WHERE eq.examination_id = ?
               ORDER BY eq.question_order ASC`
            )
            .all(id) as Array<{
            questionNumber: number;
            correctOption: OptionKey | null;
          }>);
      const keyCheck = validateExamAnswerKeysForPublish(qCheckRows);
      if (!keyCheck.canPublish) {
        res.status(400).json({
          error: `Cannot publish or schedule examination: ${keyCheck.missingCount} question(s) (Q${keyCheck.missingNumbers.slice(0, 10).join(', Q')}) lack verified answer keys.`,
          missingNumbers: keyCheck.missingNumbers,
        });
        return;
      }
    }

    const qCount = incomingQuestionIds
      ? incomingQuestionIds.length
      : (
          sqlite
            .prepare(`SELECT COUNT(*) as c FROM examination_questions WHERE examination_id = ?`)
            .get(id) as { c: number }
        ).c;
    const nextTotalMarks = round2(qCount * nextMarksPerQ);

    const updateTx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `UPDATE examinations
           SET title = ?, description = ?, subject_id = ?, duration_minutes = ?,
               marks_per_question = ?, total_marks = ?, negative_marking = ?,
               start_date = ?, end_date = ?, schedule_status = ?,
               assignment_type = ?, target_course = ?,
               is_published = ?, allow_answer_review = ?, updated_by = ?
           WHERE id = ?`
        )
        .run(
          nextTitle,
          nextDescription,
          nextSubjectId,
          nextDuration,
          nextMarksPerQ,
          nextTotalMarks,
          nextNegMarking,
          nextStartDate,
          nextEndDate,
          nextScheduleStatus,
          nextAssignmentType,
          nextTargetCourse,
          isPublished,
          allowAnswerReview,
          req.session!.userId,
          id
        );

      if (incomingQuestionIds) {
        sqlite.prepare(`DELETE FROM examination_questions WHERE examination_id = ?`).run(id);
        const insEQ = sqlite.prepare(
          `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
        );
        incomingQuestionIds.forEach((qId, idx) => insEQ.run(id, qId, idx + 1));
      }

      if (incomingStudentIds !== null) {
        sqlite.prepare(`DELETE FROM examination_assignments WHERE examination_id = ?`).run(id);
        if (nextAssignmentType === 'selected' && incomingStudentIds.length > 0) {
          const insEA = sqlite.prepare(
            `INSERT OR IGNORE INTO examination_assignments (examination_id, student_id) VALUES (?, ?)`
          );
          incomingStudentIds.forEach((sId) => insEA.run(id, sId));
        }
      }
    });

    runWithDbRetry(() => updateTx.immediate());
    invalidateAnalyticsCaches();
    appCache.invalidatePrefix('exam:bundle:');

    if (existing.is_published === 0 && isPublished === 1) {
      dispatchExamNotificationsAsync({
        examId: id,
        adminId: Number(existing.admin_id ?? workspaceAdminId),
        title: nextTitle,
        durationMinutes: nextDuration,
        totalMarks: nextTotalMarks,
        assignmentType: nextAssignmentType,
        targetCourse: nextTargetCourse,
        targetStudentIds: incomingStudentIds || undefined,
        startDateIso: nextStartDate,
        entryWindowMinutes: nextEntryWindow,
      });
    }

    const rescheduled = nextStartDate !== existing.start_date;
    recordAuditEvent({
      req,
      actionType: existing.is_published === 0 && isPublished === 1 ? 'PUBLISHED' : 'EDITED',
      action:
        existing.is_published === 0 && isPublished === 1
          ? 'Published Examination'
          : existing.is_published === 1 && isPublished === 0
          ? 'Unpublished Examination'
          : rescheduled
          ? 'Rescheduled Examination'
          : 'Updated Examination',
      module: 'Examinations',
      entityType: 'examination',
      entityId: id,
      entityLabel: nextTitle,
      details: `Updated examination "${nextTitle}" (Start: ${nextStartDate}, Duration: ${nextDuration} min, Status: ${nextScheduleStatus}).`,
      beforeData: {
        title: existing.title,
        description: existing.description || '',
        subjectId: existing.subject_id,
        durationMinutes: existing.duration_minutes,
        negativeMarking: existing.negative_marking,
        startDate: existing.start_date,
        endDate: existing.end_date,
        scheduleStatus: existing.schedule_status,
        isPublished: Boolean(existing.is_published),
        allowAnswerReview: Boolean(existing.allow_answer_review),
      },
      afterData: {
        title: nextTitle,
        description: nextDescription,
        subjectId: nextSubjectId,
        durationMinutes: nextDuration,
        negativeMarking: nextNegMarking,
        startDate: nextStartDate,
        endDate: nextEndDate,
        scheduleStatus: nextScheduleStatus,
        isPublished: Boolean(isPublished),
        allowAnswerReview: Boolean(allowAnswerReview),
      },
    });
    res.json({ success: true });
  });

  adminRouter.post(
    '/exams/:id/cancel',
    requireAnyAdminPermission([
      ['tests', 'manage'],
      ['test_scheduling', 'manage'],
      ['test_scheduling', 'edit'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = sqlite
        .prepare(`SELECT * FROM examinations WHERE id = ?`)
        .get(id) as any;
      if (!existing) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (!enforceRecordOwnership(req, res, existing.admin_id, 'Test Scheduling', 'examination', id)) {
        return;
      }

      const attemptCount = (
        sqlite
          .prepare(`SELECT COUNT(*) as c FROM student_examinations WHERE examination_id = ?`)
          .get(id) as { c: number }
      ).c;

      const modifyCheck = canModifyTestBeforeStart({
        nowMs: Date.now(),
        startDate: existing.start_date,
        isPublished: Boolean(existing.is_published),
        scheduleStatus: existing.schedule_status,
        attemptCount,
      });
      if (!modifyCheck.allowed) {
        res.status(409).json({
          error: modifyCheck.reason || 'Cannot cancel a test after it has started.',
        });
        return;
      }

      const cancelReason = String(req.body?.reason || 'Cancelled by Administrator before start').trim();
      const cancelledAt = new Date().toISOString();

      runWithDbRetry(() =>
        sqlite
          .prepare(
            `UPDATE examinations
             SET schedule_status = 'cancelled', is_published = 0, cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, updated_by = ?
             WHERE id = ?`
          )
          .run(cancelledAt, req.session!.userId, cancelReason, req.session!.userId, id)
      );

      invalidateAnalyticsCaches();
      appCache.invalidatePrefix('exam:bundle:');

      recordAuditEvent({
        req,
        actionType: 'UPDATED',
        action: 'Cancelled Scheduled Test',
        module: 'Examinations',
        entityType: 'examination',
        entityId: id,
        entityLabel: existing.title,
        details: `Cancelled scheduled test "${existing.title}" prior to start time. Reason: ${cancelReason}`,
        beforeData: {
          scheduleStatus: existing.schedule_status,
          isPublished: Boolean(existing.is_published),
          startDate: existing.start_date,
        },
        afterData: {
          scheduleStatus: 'cancelled',
          isPublished: false,
          cancelledAt,
          cancelReason,
        },
      });

      res.json({ success: true, cancelledAt });
    }
  );

  adminRouter.delete(
    '/exams/:id',
    requireAnyAdminPermission([
      ['tests', 'delete'],
      ['test_scheduling', 'delete'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const id = Number(req.params.id);
      const existing = sqlite
        .prepare(`SELECT * FROM examinations WHERE id = ?`)
        .get(id) as any;
      if (!existing) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (!enforceRecordOwnership(req, res, existing.admin_id, 'Examinations', 'examination', id)) {
        return;
      }
      const questions = sqlite
        .prepare(`SELECT question_id, question_order FROM examination_questions WHERE examination_id = ? ORDER BY question_order ASC`)
        .all(id) as Array<{ question_id: number; question_order: number }>;
      const assignedStudentIds = (
        sqlite
          .prepare(`SELECT student_id FROM examination_assignments WHERE examination_id = ?`)
          .all(id) as Array<{ student_id: number }>
      ).map((r) => r.student_id);

      sqlite.prepare(`DELETE FROM examinations WHERE id = ?`).run(id);
      invalidateAnalyticsCaches();
      appCache.invalidatePrefix('exam:bundle:');

      archiveAndLogDeletion({
        req,
        entityType: 'examination',
        entityId: id,
        entityLabel: existing.title,
        module: 'Examinations',
        action: 'Deleted Examination',
        details: `Deleted examination "${existing.title}" (${questions.length} question(s), ${existing.total_marks} marks). Recoverable via Activity Logs.`,
        beforeData: {
          examId: id,
          title: existing.title,
          subjectId: existing.subject_id,
          durationMinutes: existing.duration_minutes,
          totalMarks: existing.total_marks,
          questionCount: questions.length,
          isPublished: Boolean(existing.is_published),
        },
        restorePayload: {
          examination: existing,
          questions,
          assignedStudentIds,
        },
      });
      res.json({ success: true });
    }
  );

  // ---- Student Performance Monitoring & Results ----
  adminRouter.get(
    '/results',
    requireAnyAdminPermission([
      ['results', 'view'],
      ['reports', 'view'],
      ['attendance', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const studentName = String(req.query.studentName || '').trim();
      const studentCode = String(req.query.studentCode || '').trim();
      const teacherId = req.query.teacherId ? Number(req.query.teacherId) : null;
      const examId = req.query.examId ? Number(req.query.examId) : null;
      const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      const returnAll = req.query.all === 'true';
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = returnAll
        ? 5000
        : Math.min(200, Math.max(10, Number(req.query.limit || 100)));
      const offset = returnAll ? 0 : (page - 1) * limit;

      const where: string[] = ['1=1'];
      const params: any[] = [];

      const ownerFilter = getOwnershipSqlFilter(req, 'r.admin_id');
      if (ownerFilter.clause) {
        where.push(ownerFilter.clause);
        params.push(...ownerFilter.params);
      }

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

      const whereSql = where.join(' AND ');
      const total = (
        sqlite
          .prepare(
            `SELECT COUNT(*) as c
             FROM results r
             JOIN student_examinations se ON se.id = r.student_examination_id
             JOIN examinations e ON e.id = r.examination_id
             JOIN students s ON s.id = r.student_id
             JOIN users su ON su.id = s.user_id
             LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
             WHERE ${whereSql}`
          )
          .get(...params) as { c: number }
      ).c;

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
           WHERE ${whereSql}
           ORDER BY r.created_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as any[];

      res.json({
        results: rows.map((r) => ({
          ...r,
          allowAnswerReview: Boolean(r.allowAnswerReview),
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    }
  );

  adminRouter.get(
    '/results/:attemptId',
    requireAnyAdminPermission([
      ['results', 'view'],
      ['reports', 'view'],
      ['attendance', 'view'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const attemptId = Number(req.params.attemptId);
      const ownerRow = sqlite
        .prepare(
          `SELECT e.admin_id FROM student_examinations se JOIN examinations e ON e.id = se.examination_id WHERE se.id = ?`
        )
        .get(attemptId) as { admin_id: number | null } | undefined;
      if (!ownerRow) {
        res.status(404).json({ error: 'Examination result not found.' });
        return;
      }
      if (!enforceRecordOwnership(req, res, ownerRow.admin_id, 'Results', 'result', attemptId)) {
        return;
      }
      const report = getDetailedResultByAttemptId(attemptId, true);
      if (!report) {
        res.status(404).json({ error: 'Examination result not found.' });
        return;
      }
      res.json({ report });
    }
  );

  // ---- Password Requests & Settings (Activity Logs served by auditRoutes.ts) ----
  adminRouter.get(
    '/password-requests',
    requireAnyAdminPermission([
      ['settings', 'view'],
      ['students', 'manage'],
      ['teachers', 'manage'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      const requests = sqlite
        .prepare(
          `SELECT id, username_or_code as usernameOrCode, role, full_name as fullName, note, status, created_at as createdAt
           FROM password_reset_requests
           WHERE admin_id = ?
           ORDER BY id DESC LIMIT 50`
        )
        .all(workspaceAdminId);
      res.json({ requests });
    }
  );

  adminRouter.post(
    '/password-requests/:id/resolve',
    requireAnyAdminPermission([
      ['settings', 'manage'],
      ['students', 'manage'],
      ['teachers', 'manage'],
    ]),
    async (req: AdminAuthedRequest, res) => {
      const id = Number(req.params.id);
      const workspaceAdminId = getEffectiveAdminId(req);
      const newPassword = String(req.body?.newPassword || '').trim();
      const requestRow = sqlite
        .prepare(`SELECT * FROM password_reset_requests WHERE id = ?`)
        .get(id) as any;
      if (!requestRow) {
        res.status(404).json({ error: 'Request not found.' });
        return;
      }
      if (
        !enforceRecordOwnership(
          req,
          res,
          requestRow.admin_id,
          'Authentication',
          'password_reset_request',
          id
        )
      ) {
        return;
      }

      if (newPassword.length >= 6) {
        const targetUser = sqlite
          .prepare(
            `SELECT u.id,
                    COALESCE(s.admin_id, t.admin_id, CASE WHEN u.role = 'admin' THEN u.id ELSE NULL END) as owner_admin_id
             FROM users u
             LEFT JOIN students s ON s.user_id = u.id
             LEFT JOIN teachers t ON t.user_id = u.id
             WHERE u.username = ? COLLATE NOCASE OR s.student_code = ? COLLATE NOCASE OR t.teacher_code = ? COLLATE NOCASE
             LIMIT 1`
          )
          .get(
            requestRow.username_or_code,
            requestRow.username_or_code,
            requestRow.username_or_code
          ) as { id: number; owner_admin_id: number | null } | undefined;
        if (targetUser && Number(targetUser.owner_admin_id) === workspaceAdminId) {
          const hashed = await hashPasswordAsync(newPassword);
          runWithDbRetry(() =>
            sqlite.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashed, targetUser.id)
          );
        }
      }

      runWithDbRetry(() =>
        sqlite.prepare(`UPDATE password_reset_requests SET status = 'resolved' WHERE id = ?`).run(id)
      );
      invalidateAnalyticsCaches();
      recordAuditEvent({
        req,
        actionType: 'RESET',
        action: 'Resolved Password Reset Request',
        module: 'Authentication',
        entityType: 'password_reset_request',
        entityId: id,
        entityLabel: requestRow.username_or_code,
        details: `Resolved password reset request for ${requestRow.username_or_code}${newPassword.length >= 6 ? ' and assigned a new password' : ''}.`,
        beforeData: { status: requestRow.status, usernameOrCode: requestRow.username_or_code },
        afterData: { status: 'resolved', passwordChanged: newPassword.length >= 6 },
      });
      res.json({ success: true });
    }
  );

  function readWorkspaceSettings(workspaceAdminId: number) {
    const appRow = sqlite
      .prepare(`SELECT institute_name FROM admin_application_settings WHERE admin_id = ?`)
      .get(workspaceAdminId) as { institute_name?: string } | undefined;
    const instituteName =
      getAdminSetting(
        workspaceAdminId,
        'institute_name',
        appRow?.institute_name || 'SUPER SONIC COMPUTERS EDUCATION'
      ) || 'SUPER SONIC COMPUTERS EDUCATION';
    return {
      leaderboardEnabled:
        getAdminSetting(workspaceAdminId, 'leaderboard_enabled', 'true') === 'true',
      instituteName,
      defaultExamDuration: Number(
        getAdminSetting(workspaceAdminId, 'default_exam_duration', '30') || 30
      ),
      defaultMarksPerQuestion: Number(
        getAdminSetting(workspaceAdminId, 'default_marks_per_question', '1') || 1
      ),
      defaultNegativeMarking: Number(
        getAdminSetting(workspaceAdminId, 'default_negative_marking', '0') || 0
      ),
      defaultEntryWindowMinutes: Number(
        getAdminSetting(workspaceAdminId, 'default_entry_window_minutes', '10') || 10
      ),
      allowAnswerReviewDefault:
        getAdminSetting(workspaceAdminId, 'allow_answer_review_default', 'true') === 'true',
    };
  }

  adminRouter.get('/settings', requireAdminPermission('settings', 'view'), (req: AdminAuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
    res.json(readWorkspaceSettings(workspaceAdminId));
  });

  adminRouter.put(
    '/settings',
    requireAnyAdminPermission([
      ['settings', 'edit'],
      ['settings', 'manage'],
    ]),
    (req: AdminAuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      const before = readWorkspaceSettings(workspaceAdminId);

      if (req.body?.leaderboardEnabled !== undefined) {
        setAdminSetting(
          workspaceAdminId,
          'leaderboard_enabled',
          req.body.leaderboardEnabled ? 'true' : 'false'
        );
      }
      if (req.body?.instituteName !== undefined) {
        const cleanName = String(req.body.instituteName || '').trim().slice(0, 120);
        if (cleanName) {
          setAdminSetting(workspaceAdminId, 'institute_name', cleanName);
          sqlite
            .prepare(
              `UPDATE admin_application_settings SET institute_name = ?, updated_at = datetime('now'), updated_by = ? WHERE admin_id = ?`
            )
            .run(cleanName, req.session!.userId, workspaceAdminId);
          appCache.invalidate(`branding:config:${workspaceAdminId}`);
        }
      }
      if (req.body?.defaultExamDuration !== undefined) {
        const v = Math.max(5, Math.min(240, Math.round(Number(req.body.defaultExamDuration) || 30)));
        setAdminSetting(workspaceAdminId, 'default_exam_duration', String(v));
      }
      if (req.body?.defaultMarksPerQuestion !== undefined) {
        const v = Math.max(0.25, Math.min(100, Number(req.body.defaultMarksPerQuestion) || 1));
        setAdminSetting(workspaceAdminId, 'default_marks_per_question', String(v));
      }
      if (req.body?.defaultNegativeMarking !== undefined) {
        const v = Math.max(0, Math.min(25, Number(req.body.defaultNegativeMarking) || 0));
        setAdminSetting(workspaceAdminId, 'default_negative_marking', String(v));
      }
      if (req.body?.defaultEntryWindowMinutes !== undefined) {
        const v = Math.max(1, Math.min(120, Math.round(Number(req.body.defaultEntryWindowMinutes) || 10)));
        setAdminSetting(workspaceAdminId, 'default_entry_window_minutes', String(v));
      }
      if (req.body?.allowAnswerReviewDefault !== undefined) {
        setAdminSetting(
          workspaceAdminId,
          'allow_answer_review_default',
          req.body.allowAnswerReviewDefault ? 'true' : 'false'
        );
      }

      const after = readWorkspaceSettings(workspaceAdminId);
      invalidateAnalyticsCaches();
      recordAuditEvent({
        req,
        actionType: 'UPDATED',
        action: 'Updated Workspace Settings',
        module: 'Settings',
        entityType: 'settings',
        entityId: workspaceAdminId,
        entityLabel: `Workspace #${workspaceAdminId} Settings`,
        details: `Updated independent workspace settings (Institute: "${after.instituteName}", Leaderboard: ${after.leaderboardEnabled ? 'Enabled' : 'Disabled'}).`,
        beforeData: before,
        afterData: after,
      });
      res.json(after);
    }
  );

  router.use('/admin', adminRouter);

  // ==================== TEACHER PORTAL ROUTES ====================
  const teacherRouter = Router();
  teacherRouter.use(requireAuth, requireRole('teacher'), apiRateLimiter);

  teacherRouter.get('/dashboard', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;

    const payload = appCache.getOrCompute(`teacher:dashboard:${teacherId}`, 8_000, () => {
      const assignedStudents = sqlite
        .prepare(
          `SELECT s.id, s.student_code as studentCode, u.full_name as fullName, s.course,
                  COUNT(r.id) as testsCompleted,
                  COALESCE(ROUND(AVG(r.percentage), 1), 0) as avgPercentage
           FROM teacher_student_assignments tsa
           JOIN students s ON s.id = tsa.student_id
           JOIN users u ON u.id = s.user_id
           LEFT JOIN results r ON r.student_id = s.id
           WHERE tsa.teacher_id = ?
           GROUP BY s.id`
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
           ORDER BY r.created_at DESC
           LIMIT 10`
        )
        .all(teacherId);

      const subjectPerformance = sqlite
        .prepare(
          `SELECT sub.id as subjectId, sub.name as subjectName,
                  COUNT(r.id) as attempts,
                  ROUND(AVG(r.percentage), 1) as avgPercentage,
                  ROUND(AVG(r.accuracy), 1) as avgAccuracy
           FROM results r
           JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
           JOIN examinations e ON e.id = r.examination_id
           JOIN subjects sub ON sub.id = e.subject_id
           WHERE tsa.teacher_id = ?
           GROUP BY sub.id`
        )
        .all(teacherId) as Array<{
        subjectId: number;
        subjectName: string;
        attempts: number;
        avgPercentage: number;
        avgAccuracy: number;
      }>;

      const perfBySubjectId = new Map(subjectPerformance.map((p) => [p.subjectId, p]));

      const teacherAdminId = getTeacherWorkspaceAdminId(teacherId);
      const assignedSubjectRows = sqlite
        .prepare(
          `SELECT sub.id, sub.name, sub.code, sub.description, sub.course,
                  sub.icon_key as iconKey, sub.status,
                  (SELECT COUNT(*) FROM questions q WHERE q.subject_id = sub.id) as questionCount,
                  (SELECT COUNT(*) FROM examinations e WHERE e.subject_id = sub.id AND e.is_published = 1) as examCount,
                  CASE WHEN tsub.teacher_id IS NOT NULL THEN 1 ELSE 0 END as isDirectlyAssigned
           FROM subjects sub
           LEFT JOIN teacher_subject_assignments tsub
             ON tsub.subject_id = sub.id AND tsub.teacher_id = ?
           WHERE sub.admin_id = ?
             AND (
               tsub.teacher_id IS NOT NULL
               OR sub.id IN (
                 SELECT DISTINCT e.subject_id
                 FROM results r
                 JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
                 JOIN examinations e ON e.id = r.examination_id
                 WHERE tsa.teacher_id = ?
               )
             )
           ORDER BY isDirectlyAssigned DESC, sub.name ASC`
        )
        .all(teacherId, teacherAdminId, teacherId) as any[];

      const assignedSubjects = assignedSubjectRows.map((sub) => {
        const perf = perfBySubjectId.get(sub.id);
        const totalExpectedAttempts =
          Number(sub.examCount || 0) * assignedStudents.length;
        const completedAttempts = Number(perf?.attempts || 0);
        return {
          id: sub.id,
          name: sub.name,
          code: sub.code,
          description: sub.description || '',
          course: sub.course || 'All Courses',
          iconKey: sub.iconKey || 'monitor',
          status: (sub.status || 'active') as SubjectStatus,
          questionCount: Number(sub.questionCount || 0),
          examCount: Number(sub.examCount || 0),
          completedAttempts,
          pendingExams: Math.max(0, totalExpectedAttempts - completedAttempts),
          avgPercentage: Number(perf?.avgPercentage || 0),
          avgAccuracy: Number(perf?.avgAccuracy || 0),
          isDirectlyAssigned: Boolean(sub.isDirectlyAssigned),
        };
      });

      return {
        stats: {
          totalAssignedStudents: assignedStudents.length,
          testsCompleted,
          avgPerformance,
          requiringImprovementCount: studentsRequiringImprovement.length,
          assignedSubjectsCount: assignedSubjects.filter((s) => s.isDirectlyAssigned).length,
        },
        studentsRequiringImprovement,
        recentResults,
        subjectPerformance,
        assignedSubjects,
      };
    });

    res.json(payload);
  });

  teacherRouter.get('/students', (req: AuthedRequest, res) => {
    const teacherId = req.session!.teacherId!;
    const search = String(req.query.search || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));
    const offset = (page - 1) * limit;
    const whereSearch = search
      ? `AND (u.full_name LIKE ? OR s.student_code LIKE ? OR s.course LIKE ?)`
      : '';
    const params = search
      ? [teacherId, `%${search}%`, `%${search}%`, `%${search}%`]
      : [teacherId];

    const total = (
      sqlite
        .prepare(
          `SELECT COUNT(*) as c
           FROM teacher_student_assignments tsa
           JOIN students s ON s.id = tsa.student_id
           JOIN users u ON u.id = s.user_id
           WHERE tsa.teacher_id = ? ${whereSearch}`
        )
        .get(...params) as { c: number }
    ).c;

    const rows = sqlite
      .prepare(
        `SELECT s.id, s.user_id as userId, s.student_code as studentCode, s.course, s.created_at as createdAt,
                u.full_name as fullName, u.username, u.email, u.mobile, u.is_active as isActive,
                tsa.teacher_id as teacherId,
                COUNT(r.id) as testsCompleted,
                COALESCE(ROUND(AVG(r.percentage), 1), 0) as avgPercentage,
                (SELECT r2.percentage FROM results r2 WHERE r2.student_id = s.id ORDER BY r2.created_at DESC LIMIT 1) as latestPercentage
         FROM teacher_student_assignments tsa
         JOIN students s ON s.id = tsa.student_id
         JOIN users u ON u.id = s.user_id
         LEFT JOIN results r ON r.student_id = s.id
         WHERE tsa.teacher_id = ? ${whereSearch}
         GROUP BY s.id
         ORDER BY u.full_name ASC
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
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Unauthorized Student Profile Access Blocked',
        module: 'Security & Audit',
        entityType: 'student',
        entityId: studentId,
        details: `Teacher attempted to access unassigned student #${studentId}.`,
        status: 'denied',
      });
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
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Unauthorized Student Remark Blocked',
        module: 'Security & Audit',
        entityType: 'student',
        entityId: studentId,
        details: `Teacher attempted to post a remark for unassigned student #${studentId}.`,
        status: 'denied',
      });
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

    appCache.invalidate(`student:analytics:${studentId}`);

    const teacherUser = sqlite
      .prepare(`SELECT full_name FROM users WHERE id = ?`)
      .get(req.session!.userId) as { full_name: string };

    const targetStu = sqlite
      .prepare(`SELECT s.student_code, u.full_name FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
      .get(studentId) as { student_code: string; full_name: string } | undefined;

    recordAuditEvent({
      req,
      actionType: 'ADDED',
      action: 'Added Academic Remark',
      module: 'Results & Performance',
      entityType: 'student',
      entityId: studentId,
      entityLabel: targetStu ? `${targetStu.full_name} (${targetStu.student_code})` : `Student #${studentId}`,
      details: `Added private academic remark for ${targetStu ? `${targetStu.full_name} (${targetStu.student_code})` : `student #${studentId}`}.`,
      afterData: {
        remarkId: Number(r.lastInsertRowid),
        studentId,
        remark,
      },
    });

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
    const returnAll = req.query.all === 'true';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = returnAll
      ? 5000
      : Math.min(200, Math.max(10, Number(req.query.limit || 100)));
    const offset = returnAll ? 0 : (page - 1) * limit;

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

    const whereSql = where.join(' AND ');
    const total = (
      sqlite
        .prepare(
          `SELECT COUNT(*) as c
           FROM results r
           JOIN teacher_student_assignments tsa ON tsa.student_id = r.student_id
           JOIN examinations e ON e.id = r.examination_id
           JOIN students s ON s.id = r.student_id
           JOIN users su ON su.id = s.user_id
           WHERE ${whereSql}`
        )
        .get(...params) as { c: number }
    ).c;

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
         WHERE ${whereSql}
         ORDER BY r.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    const teacherAdminId = getTeacherWorkspaceAdminId(teacherId);
    const subjects = appCache.getOrCompute(`subjects:list:${teacherAdminId}`, 60_000, () =>
      sqlite
        .prepare(`SELECT id, name, code FROM subjects WHERE admin_id = ? ORDER BY name ASC`)
        .all(teacherAdminId)
    );

    res.json({
      results: rows,
      subjects,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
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
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Unauthorized Result Access Blocked',
        module: 'Security & Audit',
        entityType: 'result',
        entityId: attemptId,
        details: `Teacher attempted to view result attempt #${attemptId} for an unassigned student.`,
        status: 'denied',
      });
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
  studentRouter.use(requireAuth, requireRole('student'), apiRateLimiter);

  function getAssignedExamsForStudent(
    studentId: number,
    studentCourse: string,
    nowMs = Date.now(),
    studentAdminId?: number
  ) {
    // Reconcile scheduled auto-publish & 10-minute automatic absent marking strictly on server time
    reconcileScheduledTestsAndAttendance(nowMs);
    const ownerAdminId = studentAdminId ?? getStudentWorkspaceAdminId(studentId);

    const exams = sqlite
      .prepare(
        `SELECT e.id, e.title, e.description, e.subject_id as subjectId, sub.name as subjectName,
                e.duration_minutes as durationMinutes, e.marks_per_question as marksPerQuestion,
                e.total_marks as totalMarks, e.negative_marking as negativeMarking,
                e.start_date as startDate, e.end_date as endDate,
                e.entry_window_minutes as entryWindowMinutes,
                e.enforce_entry_window as enforceEntryWindow,
                e.schedule_status as scheduleStatus,
                e.assignment_type as assignmentType, e.target_course as targetCourse,
                e.allow_answer_review as allowAnswerReview,
                (SELECT COUNT(*) FROM examination_questions eq WHERE eq.examination_id = e.id) as questionCount,
                se.id as attemptId, se.status as attemptStatus, se.started_at as startedAt,
                se.submitted_at as submittedAt,
                ea.attendance_status as attendanceStatus,
                ea.marked_absent_at as markedAbsentAt,
                ea.lock_reason as lockReason,
                r.marks_obtained as marksObtained, r.percentage as percentage
         FROM examinations e
         JOIN subjects sub ON sub.id = e.subject_id
         LEFT JOIN student_examinations se ON se.examination_id = e.id AND se.student_id = ?
         LEFT JOIN exam_attendance ea ON ea.examination_id = e.id AND ea.student_id = ?
         LEFT JOIN results r ON r.student_examination_id = se.id
         WHERE e.admin_id = ?
           AND (e.is_published = 1 OR e.schedule_status = 'scheduled')
           AND e.schedule_status NOT IN ('draft', 'cancelled')
           AND (
             e.assignment_type = 'all'
             OR (e.assignment_type = 'course' AND e.target_course = ? COLLATE NOCASE)
             OR (e.assignment_type = 'selected' AND EXISTS (
                 SELECT 1 FROM examination_assignments asg WHERE asg.examination_id = e.id AND asg.student_id = ?
             ))
           )
         ORDER BY e.id DESC`
      )
      .all(studentId, studentId, ownerAdminId, studentCourse, studentId) as any[];

    const studentMeta = sqlite
      .prepare(
        `SELECT u.created_at as studentCreatedAt
         FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?`
      )
      .get(studentId) as { studentCreatedAt: string | null } | undefined;
    const studentCreatedAt = studentMeta?.studentCreatedAt || null;

    const nowIso = new Date(nowMs).toISOString();

    return exams.map((e) => {
      if (e.attemptStatus === 'in_progress' && e.startedAt) {
        const startedMs = new Date(e.startedAt).getTime();
        const expiresMs = startedMs + Number(e.durationMinutes) * 60 * 1000;
        if (nowMs >= expiresMs) {
          // Auto-finalize expired in-progress attempt cleanly
          finalizeAttempt(e.attemptId);
          e.attemptStatus = 'submitted';
        }
      }

      const access = evaluateStudentExamAccess({
        nowMs,
        isPublished: true,
        scheduleStatus: e.scheduleStatus,
        startDate: e.startDate,
        endDate: e.endDate,
        durationMinutes: e.durationMinutes,
        entryWindowMinutes: e.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES,
        enforceEntryWindow: Boolean(e.enforceEntryWindow ?? 1),
        attemptStatus: e.attemptStatus || null,
        startedAt: e.startedAt || null,
        attendanceStatus: e.attendanceStatus || null,
        studentCreatedAt,
        lockReason: e.lockReason || null,
      });

      if (access.shouldMarkAbsent) {
        markSingleStudentAbsentIfLocked(
          e.id,
          studentId,
          nowIso,
          access.lockMessage || ABSENT_LOCK_MESSAGE
        );
      }

      return {
        ...e,
        allowAnswerReview: Boolean(e.allowAnswerReview),
        enforceEntryWindow: Boolean(e.enforceEntryWindow ?? 1),
        entryWindowMinutes: e.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES,
        entryDeadline: access.entryDeadlineIso,
        entryRemainingSeconds: access.entryRemainingSeconds,
        startsInSeconds: access.startsInSeconds,
        isEntryLocked: access.isEntryLocked,
        isNewUserDayOneUnlock: access.isNewUserDayOneUnlock,
        dayOneUnlockDeadlineIso: access.dayOneUnlockDeadlineIso,
        lockMessage: access.lockMessage,
        status: access.status,
      };
    });
  }

  studentRouter.get('/dashboard', (req: AuthedRequest, res) => {
    const nowMs = Date.now();
    const studentId = req.session!.studentId!;
    const stuRow = sqlite
      .prepare(`SELECT course, admin_id FROM students WHERE id = ?`)
      .get(studentId) as { course: string; admin_id: number | null } | undefined;
    if (!stuRow) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }
    const studentAdminId = Number(stuRow.admin_id ?? getStudentWorkspaceAdminId(studentId));

    // Evaluate assigned exams first so any expired in-progress attempt auto-finalizes
    // and any missed 10-minute entry window marks the student ABSENT before analytics are computed.
    const exams = getAssignedExamsForStudent(studentId, stuRow.course, nowMs, studentAdminId);
    const analytics = getStudentFullAnalytics(studentId);
    if (!analytics) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }
    const availableCount = exams.filter(
      (e) => e.status === 'available' || e.status === 'in_progress'
    ).length;
    const absentCount = exams.filter((e) => e.status === 'absent').length;

    const notifications = sqlite
      .prepare(
        `SELECT id, title, message, type, is_read as isRead, created_at as createdAt
         FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 15`
      )
      .all(req.session!.userId) as any[];

    const leaderboardEnabled =
      getAdminSetting(studentAdminId, 'leaderboard_enabled', 'true') === 'true';
    const leaderboard = leaderboardEnabled
      ? appCache.getOrCompute(`student:leaderboard:${studentAdminId}`, 15_000, () =>
          sqlite
            .prepare(
              `SELECT s.id as studentId, s.student_code as studentCode, u.full_name as studentName,
                      s.course, COUNT(r.id) as testsCompleted, ROUND(AVG(r.percentage), 1) as avgPercentage
               FROM students s
               JOIN users u ON u.id = s.user_id
               JOIN results r ON r.student_id = s.id
               WHERE s.admin_id = ? AND r.admin_id = ?
               GROUP BY s.id
               ORDER BY avgPercentage DESC
               LIMIT 5`
            )
            .all(studentAdminId, studentAdminId)
        )
      : [];

    // Build subject-wise breakdown for Student Portal (scoped strictly to the student's owning Admin workspace)
    const allSubjects = sqlite
      .prepare(
        `SELECT s.id, s.name, s.code, s.description, s.course, s.icon_key as iconKey, s.status
         FROM subjects s
         WHERE s.admin_id = ?
         ORDER BY s.name ASC`
      )
      .all(studentAdminId) as Array<{
      id: number;
      name: string;
      code: string;
      description: string;
      course: string;
      iconKey: string;
      status: SubjectStatus;
    }>;

    const subTeachersRows = sqlite
      .prepare(
        `SELECT tsub.subject_id as subjectId, u.full_name as fullName
         FROM teacher_subject_assignments tsub
         JOIN teachers t ON t.id = tsub.teacher_id
         JOIN users u ON u.id = t.user_id
         WHERE t.admin_id = ?`
      )
      .all(studentAdminId) as Array<{ subjectId: number; fullName: string }>;

    const teachersBySubject = new Map<number, string[]>();
    for (const r of subTeachersRows) {
      const arr = teachersBySubject.get(r.subjectId) || [];
      arr.push(r.fullName);
      teachersBySubject.set(r.subjectId, arr);
    }

    const examSubjectIdMap = new Map<number, number>();
    for (const ex of exams) {
      examSubjectIdMap.set(ex.id, ex.subjectId);
    }

    const historyBySubject = new Map<string, any[]>();
    for (const h of analytics.history) {
      const key = String(h.subjectName || '').toLowerCase();
      const arr = historyBySubject.get(key) || [];
      arr.push(h);
      historyBySubject.set(key, arr);
    }

    const studentCourseLower = stuRow.course.trim().toLowerCase();
    const subjectOverview = allSubjects
      .filter((sub) => {
        const subCourse = (sub.course || 'All Courses').trim().toLowerCase();
        const matchesCourse =
          subCourse === 'all courses' || subCourse === studentCourseLower;
        const hasAssignedExam = exams.some((ex) => ex.subjectId === sub.id);
        const hasHistory =
          (historyBySubject.get(sub.name.toLowerCase()) || []).length > 0;
        if (sub.status === 'active') {
          return matchesCourse || hasAssignedExam || hasHistory;
        }
        // Preserve visibility of inactive/archived subjects ONLY when student has history
        return hasHistory;
      })
      .map((sub) => {
        const subExams = exams.filter((ex) => ex.subjectId === sub.id);
        const subHistory = historyBySubject.get(sub.name.toLowerCase()) || [];
        const completedExams = subHistory.length;
        const pendingExams = subExams.filter(
          (ex) => ex.status === 'available' || ex.status === 'in_progress'
        ).length;
        const avgMarks =
          completedExams > 0
            ? round2(
                subHistory.reduce((sum, h) => sum + Number(h.marksObtained || 0), 0) /
                  completedExams
              )
            : 0;
        const avgPercentage =
          completedExams > 0
            ? round2(
                subHistory.reduce((sum, h) => sum + Number(h.percentage || 0), 0) /
                  completedExams
              )
            : 0;
        const accuracy =
          completedExams > 0
            ? round2(
                subHistory.reduce((sum, h) => sum + Number(h.accuracy || 0), 0) /
                  completedExams
              )
            : 0;

        const progressTrend = [...subHistory]
          .reverse()
          .map((h, idx) => ({
            label: `Test ${idx + 1}`,
            examTitle: h.examTitle,
            percentage: Number(h.percentage || 0),
            accuracy: Number(h.accuracy || 0),
          }));

        return {
          id: sub.id,
          name: sub.name,
          code: sub.code,
          description: sub.description || '',
          course: sub.course || 'All Courses',
          iconKey: sub.iconKey || 'monitor',
          status: sub.status || 'active',
          assignedTeachers: teachersBySubject.get(sub.id) || [],
          completedExams,
          pendingExams,
          avgMarks,
          avgPercentage,
          accuracy,
          progressTrend,
        };
      });

    res.json({
      serverTimeIso: new Date(nowMs).toISOString(),
      profile: analytics.profile,
      stats: {
        availableExams: availableCount,
        completedExams: analytics.profile.testsCompleted,
        absentExams: absentCount,
        avgPercentage: analytics.profile.avgPercentage,
        avgAccuracy: analytics.profile.avgAccuracy,
        latestResult: analytics.history[0] || null,
      },
      exams,
      history: analytics.history,
      scoreTrend: analytics.scoreTrend,
      subjectPerformance: analytics.subjectPerformance,
      subjectOverview,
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
    const nowMs = Date.now();
    const studentId = req.session!.studentId!;
    const stu = sqlite
      .prepare(`SELECT course, admin_id FROM students WHERE id = ?`)
      .get(studentId) as { course: string; admin_id: number | null };
    const exams = getAssignedExamsForStudent(
      studentId,
      stu.course,
      nowMs,
      Number(stu.admin_id ?? getStudentWorkspaceAdminId(studentId))
    );
    res.json({ serverTimeIso: new Date(nowMs).toISOString(), exams });
  });

  studentRouter.post('/exams/:examId/start', (req: AuthedRequest, res) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const studentId = req.session!.studentId!;
    const examId = Number(req.params.examId);
    const stu = sqlite
      .prepare(
        `SELECT s.course, s.admin_id, u.created_at as studentCreatedAt
         FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?`
      )
      .get(studentId) as {
      course: string;
      admin_id: number | null;
      studentCreatedAt: string | null;
    };

    // Strict server-side reconciliation for this exam before validating entry
    reconcileScheduledTestsAndAttendance(nowMs, { examId });

    const assignedExams = getAssignedExamsForStudent(
      studentId,
      stu.course,
      nowMs,
      Number(stu.admin_id ?? getStudentWorkspaceAdminId(studentId))
    );
    const exam = assignedExams.find((e) => e.id === examId);
    if (!exam) {
      res.status(403).json({
        error: 'Access denied. This examination is not assigned to you, is unpublished, or was cancelled.',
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
    if (exam.status === 'cancelled') {
      res.status(403).json({
        error: 'This examination was cancelled by the Administrator.',
      });
      return;
    }
    if (exam.status === 'upcoming') {
      res.status(403).json({
        error: `This examination has not started yet. Scheduled start time: ${new Date(exam.startDate).toLocaleString()}.`,
      });
      return;
    }
    if (exam.status === 'absent' || exam.isEntryLocked) {
      const lockReason = exam.lockMessage || ABSENT_LOCK_MESSAGE;
      markSingleStudentAbsentIfLocked(examId, studentId, nowIso, lockReason);
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Blocked Late Exam Entry',
        module: 'Test Attendance',
        entityType: 'examination',
        entityId: examId,
        entityLabel: exam.title,
        details: `Blocked student from entering "${exam.title}" (status: ABSENT / LOCKED). Reason: ${lockReason}`,
        status: 'denied',
      });
      res.status(403).json({
        error: lockReason,
        code: 'ABSENT_LOCKED',
        locked: true,
      });
      return;
    }

    // Atomic concurrency-safe admission:
    // - If student already has an in_progress row (admitted on time or during Day-1 unlock), resume cleanly without lock interruption.
    // - Otherwise re-verify effective entry deadline (standard 10-min cutoff OR Day-2 lock for new users) inside the immediate transaction.
    let isNewAttempt = false;
    let blockedLateInTx = false;
    let txLockReason = ABSENT_LOCK_MESSAGE;
    const txResult = runWithDbRetry(() => {
      const tx = sqlite.transaction(() => {
        const existingAttempt = sqlite
          .prepare(
            `SELECT * FROM student_examinations WHERE examination_id = ? AND student_id = ?`
          )
          .get(examId, studentId) as any;

        if (existingAttempt) {
          return existingAttempt;
        }

        const existingAtt = sqlite
          .prepare(
            `SELECT attendance_status, lock_reason FROM exam_attendance WHERE examination_id = ? AND student_id = ?`
          )
          .get(examId, studentId) as { attendance_status: string; lock_reason: string | null } | undefined;

        const txNowMs = Date.now();
        const txNowIso = new Date(txNowMs).toISOString();
        const policy = computeStudentEntryPolicy({
          startDate: exam.startDate,
          entryWindowMinutes: Number(exam.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES),
          studentCreatedAt: stu.studentCreatedAt,
          fallbackNowMs: txNowMs,
        });

        const existingAbsentLocked =
          existingAtt?.attendance_status === 'absent' &&
          !(policy.isNewUserDayOneUnlock && txNowMs < policy.effectiveDeadlineMs);

        if (
          existingAbsentLocked ||
          (Boolean(exam.enforceEntryWindow ?? 1) && txNowMs >= policy.effectiveDeadlineMs)
        ) {
          txLockReason = existingAtt?.lock_reason || policy.lockMessage;
          sqlite
            .prepare(
              `INSERT OR IGNORE INTO exam_attendance (
                 examination_id, student_id, attendance_status, marked_absent_at, marked_by, lock_reason, created_at, updated_at
               )
               VALUES (?, ?, 'absent', ?, 'system', ?, ?, ?)`
            )
            .run(examId, studentId, txNowIso, txLockReason, txNowIso, txNowIso);
          blockedLateInTx = true;
          return null;
        }

        const ins = sqlite
          .prepare(
            `INSERT OR IGNORE INTO student_examinations (examination_id, student_id, status, started_at)
             VALUES (?, ?, 'in_progress', ?)`
          )
          .run(examId, studentId, txNowIso);
        isNewAttempt = ins.changes > 0;

        sqlite
          .prepare(
            `INSERT INTO exam_attendance (
               examination_id, student_id, attendance_status, joined_at, marked_by, created_at, updated_at
             )
             VALUES (?, ?, 'in_progress', ?, 'student', ?, ?)
             ON CONFLICT(examination_id, student_id) DO UPDATE SET
               attendance_status = CASE
                 WHEN exam_attendance.attendance_status = 'completed' THEN 'completed'
                 ELSE 'in_progress'
               END,
               joined_at = COALESCE(exam_attendance.joined_at, excluded.joined_at),
               marked_absent_at = CASE
                 WHEN exam_attendance.attendance_status = 'completed' THEN exam_attendance.marked_absent_at
                 ELSE NULL
               END,
               lock_reason = CASE
                 WHEN exam_attendance.attendance_status = 'completed' THEN exam_attendance.lock_reason
                 ELSE NULL
               END,
               updated_at = excluded.updated_at`
          )
          .run(examId, studentId, txNowIso, txNowIso, txNowIso);

        return sqlite
          .prepare(
            `SELECT * FROM student_examinations WHERE examination_id = ? AND student_id = ?`
          )
          .get(examId, studentId) as any;
      });
      return tx.immediate();
    });

    if (blockedLateInTx || !txResult) {
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Blocked Late Exam Entry',
        module: 'Test Attendance',
        entityType: 'examination',
        entityId: examId,
        entityLabel: exam.title,
        details: `Blocked student from entering "${exam.title}". Reason: ${txLockReason}`,
        status: 'denied',
      });
      res.status(403).json({
        error: txLockReason,
        code: 'ABSENT_LOCKED',
        locked: true,
      });
      return;
    }

    const attempt = txResult;

    if (isNewAttempt) {
      recordStudentAttendanceInProgress(examId, studentId, attempt.started_at);
      invalidateAnalyticsCaches(studentId);
      recordAuditEvent({
        req,
        actionType: 'ADDED',
        action: 'Started Examination',
        module: 'Test Attendance',
        entityType: 'examination',
        entityId: examId,
        entityLabel: exam.title,
        details: exam.isNewUserDayOneUnlock
          ? `Student admitted via Day 1 new-user unlock and started "${exam.title}" (${exam.durationMinutes} min).`
          : `Student admitted within 10-minute entry window and started "${exam.title}" (${exam.durationMinutes} min).`,
        afterData: {
          attemptId: attempt.id,
          examId,
          examTitle: exam.title,
          startedAt: attempt.started_at,
          attendanceStatus: 'in_progress',
        },
      });
    }

    if (attempt.status === 'submitted') {
      res.status(409).json({
        error: 'You have already submitted this examination.',
        attemptId: attempt.id,
      });
      return;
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

    // CRITICAL INTEGRITY RULE: Cached publicQuestions NEVER include correctOption or explanation!
    const bundle = getExamQuestionBundle(examId);
    const savedRows = sqlite
      .prepare(
        `SELECT question_id, selected_option, is_marked_for_review
         FROM student_answers
         WHERE student_examination_id = ?`
      )
      .all(attempt.id) as Array<{
      question_id: number;
      selected_option: OptionKey | null;
      is_marked_for_review: number;
    }>;
    const savedMap = new Map(savedRows.map((r) => [r.question_id, r]));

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
        questions: bundle.publicQuestions.map((q) => {
          const saved = savedMap.get(q.questionId);
          return {
            ...q,
            selectedOption: saved?.selected_option ?? null,
            isMarkedForReview: Boolean(saved?.is_marked_for_review),
          };
        }),
      },
    });
  });

  studentRouter.put('/exams/:examId/answers', (req: AuthedRequest, res) => {
    const studentId = req.session!.studentId!;
    const examId = Number(req.params.examId);
    const bundle = getExamQuestionBundle(examId);

    // Support both single-question save and batched multi-question sync
    const incomingList: Array<{
      questionId: number;
      selectedOption: OptionKey | null;
      isMarkedForReview?: number;
    }> = [];

    if (Array.isArray(req.body?.answers)) {
      for (const item of req.body.answers) {
        const qId = Number(item?.questionId);
        const rawOpt = item?.selectedOption;
        const opt =
          rawOpt === null || rawOpt === ''
            ? null
            : ['A', 'B', 'C', 'D'].includes(rawOpt)
            ? (rawOpt as OptionKey)
            : undefined;
        if (qId > 0 && opt !== undefined && bundle.questionIdSet.has(qId)) {
          incomingList.push({
            questionId: qId,
            selectedOption: opt,
            isMarkedForReview:
              item?.isMarkedForReview !== undefined
                ? item.isMarkedForReview
                  ? 1
                  : 0
                : undefined,
          });
        }
      }
      if (incomingList.length === 0) {
        res.status(400).json({ error: 'No valid answers provided.' });
        return;
      }
    } else {
      const questionId = Number(req.body?.questionId);
      const rawOption = req.body?.selectedOption;
      const selectedOption =
        rawOption === null || rawOption === ''
          ? null
          : ['A', 'B', 'C', 'D'].includes(rawOption)
          ? (rawOption as OptionKey)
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
      if (!bundle.questionIdSet.has(questionId)) {
        res.status(400).json({ error: 'Question does not belong to this examination.' });
        return;
      }
      incomingList.push({ questionId, selectedOption, isMarkedForReview });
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

    const upsertAnswerTx = sqlite.transaction(() => {
      const upsertWithMarked = sqlite.prepare(
        `INSERT INTO student_answers (student_examination_id, question_id, selected_option, is_marked_for_review, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(student_examination_id, question_id) DO UPDATE SET
           selected_option = excluded.selected_option,
           is_marked_for_review = excluded.is_marked_for_review,
           updated_at = datetime('now')`
      );
      const upsertKeepMarked = sqlite.prepare(
        `INSERT INTO student_answers (student_examination_id, question_id, selected_option, is_marked_for_review, updated_at)
         VALUES (?, ?, ?, 0, datetime('now'))
         ON CONFLICT(student_examination_id, question_id) DO UPDATE SET
           selected_option = excluded.selected_option,
           updated_at = datetime('now')`
      );
      for (const ans of incomingList) {
        if (ans.isMarkedForReview !== undefined) {
          upsertWithMarked.run(
            attempt.id,
            ans.questionId,
            ans.selectedOption,
            ans.isMarkedForReview
          );
        } else {
          upsertKeepMarked.run(attempt.id, ans.questionId, ans.selectedOption);
        }
      }
    });

    runWithDbRetry(() => upsertAnswerTx.immediate());
    res.json({ success: true, savedCount: incomingList.length, savedAt: new Date().toISOString() });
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

    // Parse optional batch of unsynced answers and pass into ONE atomic IMMEDIATE transaction
    const incomingBatch: Array<{
      questionId: number;
      selectedOption: OptionKey | null;
      isMarkedForReview?: boolean;
    }> = [];
    if (Array.isArray(req.body?.answers)) {
      for (const a of req.body.answers) {
        const qId = Number(a?.questionId);
        const opt = ['A', 'B', 'C', 'D'].includes(a?.selectedOption)
          ? (a.selectedOption as OptionKey)
          : null;
        if (qId > 0) {
          incomingBatch.push({
            questionId: qId,
            selectedOption: opt,
            isMarkedForReview: Boolean(a?.isMarkedForReview),
          });
        }
      }
    }

    const fullReport = finalizeAttemptAtomic(
      attempt.id,
      incomingBatch.length > 0 ? incomingBatch : undefined
    );
    if (!fullReport) {
      res.status(500).json({ error: 'Unable to evaluate examination.' });
      return;
    }

    recordAuditEvent({
      req,
      actionType: 'SUBMITTED',
      action: 'Submitted Examination',
      module: 'Results & Performance',
      entityType: 'result',
      entityId: attempt.id,
      entityLabel: fullReport.examTitle,
      details: `Submitted "${fullReport.examTitle}" — Score: ${fullReport.marksObtained}/${fullReport.totalMarks} (${fullReport.percentage}%, Accuracy: ${fullReport.accuracy}%).`,
      afterData: {
        attemptId: attempt.id,
        examId,
        examTitle: fullReport.examTitle,
        marksObtained: fullReport.marksObtained,
        totalMarks: fullReport.totalMarks,
        percentage: fullReport.percentage,
        accuracy: fullReport.accuracy,
        correctCount: fullReport.correctCount,
        incorrectCount: fullReport.incorrectCount,
        skippedCount: fullReport.skippedCount,
      },
    });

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
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Unauthorized Result Access Blocked',
        module: 'Security & Audit',
        entityType: 'result',
        entityId: attemptId,
        details: `Student attempted to view another student's examination result (attempt #${attemptId}).`,
        status: 'denied',
      });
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
  registerMultiAdminRoutes(router);
  registerBrandingRoutes(router);
  registerExamImportAndChatRoutes(router);
  registerAuditRoutes(router);

  return router;
}
