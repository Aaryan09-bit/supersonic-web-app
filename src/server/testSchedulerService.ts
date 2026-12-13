import { sqlite, runWithDbRetry } from './db.ts';
import { appCache } from './cache.ts';
import { backgroundJobQueue } from './jobQueue.ts';
import { recordAuditEvent } from './auditService.ts';
import {
  ABSENT_LOCK_MESSAGE,
  DEFAULT_ENTRY_WINDOW_MINUTES,
  canModifyTestBeforeStart,
  computeEntryDeadlineIso,
  computeStudentEntryPolicy,
  evaluateAdminTestStatus,
  parseIsoTimestampMs,
} from '../utils/testScheduleRules.ts';
import type {
  ExamAttendanceReportResponse,
  ExamAttendanceStudentRow,
  ExamScheduleStatus,
  ExaminationRecord,
  StudentAttendanceStatus,
} from '../types.ts';

let schedulerTimer: NodeJS.Timeout | null = null;
let reconcileRunning = false;

export interface ReconcileResult {
  autoPublishedCount: number;
  newlyMarkedAbsentCount: number;
  processedExams: number;
}

/**
 * Dispatches assignment notifications asynchronously, strictly isolated to the owning Admin's students.
 */
export function dispatchExamNotificationsAsync(params: {
  examId: number;
  adminId: number;
  title: string;
  durationMinutes: number;
  totalMarks: number;
  assignmentType: 'all' | 'course' | 'selected';
  targetCourse: string | null;
  targetStudentIds?: number[];
  startDateIso: string;
  entryWindowMinutes?: number;
}) {
  const windowMin = Math.max(
    1,
    Number(params.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES)
  );
  backgroundJobQueue.dispatch(`notify-exam-${params.examId}-${Date.now()}`, async () => {
    let userIds: number[] = [];
    if (params.assignmentType === 'all') {
      userIds = (
        sqlite
          .prepare(
            `SELECT s.user_id FROM students s
             JOIN users u ON u.id = s.user_id
             WHERE u.is_active = 1 AND s.admin_id = ?`
          )
          .all(params.adminId) as { user_id: number }[]
      ).map((u) => u.user_id);
    } else if (params.assignmentType === 'course' && params.targetCourse) {
      userIds = (
        sqlite
          .prepare(
            `SELECT s.user_id FROM students s
             JOIN users u ON u.id = s.user_id
             WHERE u.is_active = 1 AND s.admin_id = ? AND s.course = ? COLLATE NOCASE`
          )
          .all(params.adminId, params.targetCourse) as { user_id: number }[]
      ).map((u) => u.user_id);
    } else if (params.assignmentType === 'selected') {
      const targetIds =
        params.targetStudentIds && params.targetStudentIds.length > 0
          ? params.targetStudentIds
          : (
              sqlite
                .prepare(
                  `SELECT student_id FROM examination_assignments WHERE examination_id = ?`
                )
                .all(params.examId) as { student_id: number }[]
            ).map((r) => r.student_id);
      if (targetIds.length > 0) {
        const placeholders = targetIds.map(() => '?').join(',');
        userIds = (
          sqlite
            .prepare(
              `SELECT s.user_id FROM students s
               JOIN users u ON u.id = s.user_id
               WHERE u.is_active = 1 AND s.admin_id = ? AND s.id IN (${placeholders})`
            )
            .all(params.adminId, ...targetIds) as { user_id: number }[]
        ).map((u) => u.user_id);
      }
    }
    if (userIds.length === 0) return;

    const startReadable = new Date(params.startDateIso).toLocaleString();
    const insN = sqlite.prepare(
      `INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, 'exam_assigned')`
    );
    const batchNotify = sqlite.transaction((ids: number[]) => {
      for (const uId of ids) {
        insN.run(
          uId,
          'Examination Scheduled & Published',
          `"${params.title}" (${params.durationMinutes} mins, ${params.totalMarks} marks) starts at ${startReadable}. Entry window closes strictly ${windowMin} minutes after start.`
        );
      }
    });
    runWithDbRetry(() => batchNotify(userIds));
  });
}

/**
 * Queries all active assigned students for a given examination strictly within the exam's admin workspace.
 */
function queryAssignedStudentsForExam(exam: {
  id: number;
  admin_id: number;
  assignment_type: string;
  target_course: string | null;
}): Array<{
  studentId: number;
  studentCode: string;
  studentName: string;
  course: string;
  teacherName: string | null;
  studentCreatedAt: string | null;
}> {
  if (exam.assignment_type === 'all') {
    return sqlite
      .prepare(
        `SELECT s.id as studentId, s.student_code as studentCode, u.full_name as studentName,
                s.course, tu.full_name as teacherName, u.created_at as studentCreatedAt
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         LEFT JOIN teachers t ON t.id = tsa.teacher_id
         LEFT JOIN users tu ON tu.id = t.user_id
         WHERE u.is_active = 1 AND s.admin_id = ?
         ORDER BY s.student_code ASC`
      )
      .all(exam.admin_id) as any[];
  }
  if (exam.assignment_type === 'course' && exam.target_course) {
    return sqlite
      .prepare(
        `SELECT s.id as studentId, s.student_code as studentCode, u.full_name as studentName,
                s.course, tu.full_name as teacherName, u.created_at as studentCreatedAt
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
         LEFT JOIN teachers t ON t.id = tsa.teacher_id
         LEFT JOIN users tu ON tu.id = t.user_id
         WHERE u.is_active = 1 AND s.admin_id = ? AND s.course = ? COLLATE NOCASE
         ORDER BY s.student_code ASC`
      )
      .all(exam.admin_id, exam.target_course) as any[];
  }
  return sqlite
    .prepare(
      `SELECT s.id as studentId, s.student_code as studentCode, u.full_name as studentName,
              s.course, tu.full_name as teacherName, u.created_at as studentCreatedAt
       FROM examination_assignments ea
       JOIN students s ON s.id = ea.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN teacher_student_assignments tsa ON tsa.student_id = s.id
       LEFT JOIN teachers t ON t.id = tsa.teacher_id
       LEFT JOIN users tu ON tu.id = t.user_id
       WHERE ea.examination_id = ? AND s.admin_id = ? AND u.is_active = 1
       ORDER BY s.student_code ASC`
    )
    .all(exam.id, exam.admin_id) as any[];
}

/**
 * Atomically marks non-attending assigned students (strictly within the exam's admin workspace) as ABSENT
 * once their effective entry deadline expires.
 */
function markNonAttendingStudentsAbsentForExam(
  exam: {
    id: number;
    admin_id: number;
    title: string;
    assignment_type: string;
    target_course: string | null;
    start_date: string;
    entry_window_minutes: number;
  },
  nowMs: number,
  nowIso: string
): number {
  let standardAbsentCount = 0;
  let dayTwoAbsentCount = 0;

  const tx = sqlite.transaction(() => {
    let candidates: Array<{ studentId: number; studentCreatedAt: string | null }> = [];
    if (exam.assignment_type === 'all') {
      candidates = sqlite
        .prepare(
          `SELECT s.id as studentId, u.created_at as studentCreatedAt
           FROM students s
           JOIN users u ON u.id = s.user_id
           WHERE u.is_active = 1
             AND s.admin_id = ?
             AND NOT EXISTS (
               SELECT 1 FROM student_examinations se
               WHERE se.examination_id = ? AND se.student_id = s.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM exam_attendance ea
               WHERE ea.examination_id = ? AND ea.student_id = s.id
             )`
        )
        .all(exam.admin_id, exam.id, exam.id) as Array<{
        studentId: number;
        studentCreatedAt: string | null;
      }>;
    } else if (exam.assignment_type === 'course' && exam.target_course) {
      candidates = sqlite
        .prepare(
          `SELECT s.id as studentId, u.created_at as studentCreatedAt
           FROM students s
           JOIN users u ON u.id = s.user_id
           WHERE u.is_active = 1
             AND s.admin_id = ?
             AND s.course = ? COLLATE NOCASE
             AND NOT EXISTS (
               SELECT 1 FROM student_examinations se
               WHERE se.examination_id = ? AND se.student_id = s.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM exam_attendance ea
               WHERE ea.examination_id = ? AND ea.student_id = s.id
             )`
        )
        .all(exam.admin_id, exam.target_course, exam.id, exam.id) as Array<{
        studentId: number;
        studentCreatedAt: string | null;
      }>;
    } else {
      candidates = sqlite
        .prepare(
          `SELECT s.id as studentId, u.created_at as studentCreatedAt
           FROM examination_assignments asg
           JOIN students s ON s.id = asg.student_id
           JOIN users u ON u.id = s.user_id
           WHERE asg.examination_id = ?
             AND s.admin_id = ?
             AND u.is_active = 1
             AND NOT EXISTS (
               SELECT 1 FROM student_examinations se
               WHERE se.examination_id = ? AND se.student_id = s.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM exam_attendance ea
               WHERE ea.examination_id = ? AND ea.student_id = s.id
             )`
        )
        .all(exam.id, exam.admin_id, exam.id, exam.id) as Array<{
        studentId: number;
        studentCreatedAt: string | null;
      }>;
    }

    if (candidates.length === 0) return 0;

    const insertAbsentStmt = sqlite.prepare(
      `INSERT OR IGNORE INTO exam_attendance (
         examination_id, student_id, attendance_status, marked_absent_at, marked_by, lock_reason, created_at, updated_at
       )
       VALUES (?, ?, 'absent', ?, 'system', ?, ?, ?)`
    );

    let totalChanges = 0;
    for (const candidate of candidates) {
      const policy = computeStudentEntryPolicy({
        startDate: exam.start_date,
        entryWindowMinutes: exam.entry_window_minutes || DEFAULT_ENTRY_WINDOW_MINUTES,
        studentCreatedAt: candidate.studentCreatedAt,
        fallbackNowMs: nowMs,
      });

      if (nowMs >= policy.effectiveDeadlineMs) {
        const res = insertAbsentStmt.run(
          exam.id,
          candidate.studentId,
          nowIso,
          policy.lockMessage,
          nowIso,
          nowIso
        );
        if (res.changes > 0) {
          totalChanges += res.changes;
          if (policy.isNewUserDayOneUnlock) {
            dayTwoAbsentCount += res.changes;
          } else {
            standardAbsentCount += res.changes;
          }
        }
      }
    }

    return totalChanges;
  });

  const newlyAbsent = runWithDbRetry(() => tx.immediate());

  if (newlyAbsent > 0) {
    const entryDeadlineIso = computeEntryDeadlineIso(
      exam.start_date,
      exam.entry_window_minutes || DEFAULT_ENTRY_WINDOW_MINUTES
    );
    const reasonSummary =
      dayTwoAbsentCount > 0 && standardAbsentCount > 0
        ? `${standardAbsentCount} missed the ${exam.entry_window_minutes || DEFAULT_ENTRY_WINDOW_MINUTES}-minute entry window and ${dayTwoAbsentCount} skipped their Day 1 new-user unlock (locked on Day 2)`
        : dayTwoAbsentCount > 0
        ? `${dayTwoAbsentCount} new user(s) skipped their unlocked Day 1 test (automatically locked on Day 2)`
        : `${standardAbsentCount} missed the ${exam.entry_window_minutes || DEFAULT_ENTRY_WINDOW_MINUTES}-minute entry window`;

    recordAuditEvent({
      adminId: exam.admin_id,
      actor: {
        userId: null,
        name: 'Automated Attendance System',
        identifier: 'system-scheduler',
        role: 'system',
      },
      actionType: 'UPDATED',
      action: 'Automatic Absent Marking & Entry Lock',
      module: 'Test Attendance',
      entityType: 'examination',
      entityId: exam.id,
      entityLabel: exam.title,
      details: `Automatically marked ${newlyAbsent} non-attending student(s) as ABSENT and locked entry for "${exam.title}" (${reasonSummary}).`,
      afterData: {
        examId: exam.id,
        examTitle: exam.title,
        newlyMarkedAbsentCount: newlyAbsent,
        standardAbsentCount,
        dayTwoAbsentCount,
        entryDeadline: entryDeadlineIso,
        enforcedAt: nowIso,
      },
      createdAt: nowIso,
    });
  }

  return newlyAbsent;
}

/**
 * Reconciles all scheduled tests and 10-minute attendance locks strictly using server time,
 * respecting each examination's owning admin_id workspace.
 */
export function reconcileScheduledTestsAndAttendance(
  nowMs = Date.now(),
  opts?: { examId?: number }
): ReconcileResult {
  if (reconcileRunning && !opts?.examId) {
    return { autoPublishedCount: 0, newlyMarkedAbsentCount: 0, processedExams: 0 };
  }

  const isTopLevelSweep = !opts?.examId;
  if (isTopLevelSweep) reconcileRunning = true;

  const nowIso = new Date(nowMs).toISOString();
  let autoPublishedCount = 0;
  let newlyMarkedAbsentCount = 0;
  let processedExams = 0;

  try {
    const dueScheduled = (
      opts?.examId
        ? sqlite
            .prepare(
              `SELECT id, admin_id, title, duration_minutes, total_marks, assignment_type, target_course, start_date, entry_window_minutes
               FROM examinations
               WHERE id = ? AND schedule_status = 'scheduled' AND is_published = 0`
            )
            .all(opts.examId)
        : sqlite
            .prepare(
              `SELECT id, admin_id, title, duration_minutes, total_marks, assignment_type, target_course, start_date, entry_window_minutes
               FROM examinations
               WHERE schedule_status = 'scheduled' AND is_published = 0`
            )
            .all()
    ) as Array<{
      id: number;
      admin_id: number;
      title: string;
      duration_minutes: number;
      total_marks: number;
      assignment_type: 'all' | 'course' | 'selected';
      target_course: string | null;
      start_date: string;
      entry_window_minutes: number;
    }>;

    for (const ex of dueScheduled) {
      const startMs = parseIsoTimestampMs(ex.start_date, nowMs + 1);
      if (nowMs >= startMs) {
        const updated = runWithDbRetry(() =>
          sqlite
            .prepare(
              `UPDATE examinations
               SET is_published = 1, schedule_status = 'published'
               WHERE id = ? AND schedule_status = 'scheduled' AND is_published = 0`
            )
            .run(ex.id)
        );
        if (updated.changes > 0) {
          autoPublishedCount++;
          dispatchExamNotificationsAsync({
            examId: ex.id,
            adminId: ex.admin_id,
            title: ex.title,
            durationMinutes: ex.duration_minutes,
            totalMarks: ex.total_marks,
            assignmentType: ex.assignment_type,
            targetCourse: ex.target_course,
            startDateIso: ex.start_date,
            entryWindowMinutes: ex.entry_window_minutes,
          });
          recordAuditEvent({
            adminId: ex.admin_id,
            actor: {
              userId: null,
              name: 'Automated Test Scheduler',
              identifier: 'system-scheduler',
              role: 'system',
            },
            actionType: 'PUBLISHED',
            action: 'Auto-Published Scheduled Test',
            module: 'Examinations',
            entityType: 'examination',
            entityId: ex.id,
            entityLabel: ex.title,
            details: `Automatically published scheduled test "${ex.title}" at scheduled start time (${ex.start_date}).`,
            beforeData: { scheduleStatus: 'scheduled', isPublished: false },
            afterData: { scheduleStatus: 'published', isPublished: true, publishedAt: nowIso },
            createdAt: nowIso,
          });
        }
      }
    }

    const activeExams = (
      opts?.examId
        ? sqlite
            .prepare(
              `SELECT id, admin_id, title, assignment_type, target_course, start_date, entry_window_minutes, enforce_entry_window
               FROM examinations
               WHERE id = ? AND is_published = 1 AND schedule_status != 'cancelled' AND enforce_entry_window = 1`
            )
            .all(opts.examId)
        : sqlite
            .prepare(
              `SELECT id, admin_id, title, assignment_type, target_course, start_date, entry_window_minutes, enforce_entry_window
               FROM examinations
               WHERE is_published = 1 AND schedule_status != 'cancelled' AND enforce_entry_window = 1`
            )
            .all()
    ) as Array<{
      id: number;
      admin_id: number;
      title: string;
      assignment_type: string;
      target_course: string | null;
      start_date: string;
      entry_window_minutes: number;
      enforce_entry_window: number;
    }>;

    for (const ex of activeExams) {
      processedExams++;
      const startMs = parseIsoTimestampMs(ex.start_date, nowMs + 1);
      const windowMin = Math.max(
        1,
        Number(ex.entry_window_minutes || DEFAULT_ENTRY_WINDOW_MINUTES)
      );
      const entryDeadlineMs = startMs + windowMin * 60_000;
      if (nowMs >= entryDeadlineMs) {
        newlyMarkedAbsentCount += markNonAttendingStudentsAbsentForExam(ex, nowMs, nowIso);
      }
    }

    if (autoPublishedCount > 0 || newlyMarkedAbsentCount > 0) {
      appCache.invalidatePrefix('admin:');
      appCache.invalidatePrefix('teacher:');
      appCache.invalidatePrefix('student:');
    }
  } catch (err) {
    console.error('[TestScheduler] Reconciliation warning:', err);
  } finally {
    if (isTopLevelSweep) reconcileRunning = false;
  }

  return { autoPublishedCount, newlyMarkedAbsentCount, processedExams };
}

export function recordStudentAttendanceInProgress(
  examId: number,
  studentId: number,
  joinedIso: string
) {
  runWithDbRetry(() =>
    sqlite
      .prepare(
        `INSERT INTO exam_attendance (
           examination_id, student_id, attendance_status, joined_at, marked_by, created_at, updated_at
         )
         VALUES (?, ?, 'in_progress', ?, 'student', ?, ?)
         ON CONFLICT(examination_id, student_id) DO UPDATE SET
           attendance_status = CASE
             WHEN exam_attendance.attendance_status = 'absent' THEN 'absent'
             WHEN exam_attendance.attendance_status = 'completed' THEN 'completed'
             ELSE 'in_progress'
           END,
           joined_at = COALESCE(exam_attendance.joined_at, excluded.joined_at),
           updated_at = excluded.updated_at`
      )
      .run(examId, studentId, joinedIso, joinedIso, joinedIso)
  );
}

export function recordStudentAttendanceCompleted(
  examId: number,
  studentId: number,
  submittedIso: string
) {
  runWithDbRetry(() =>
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
      .run(examId, studentId, submittedIso, submittedIso, submittedIso)
  );
}

export function markSingleStudentAbsentIfLocked(
  examId: number,
  studentId: number,
  nowIso: string,
  lockReason: string = ABSENT_LOCK_MESSAGE
): boolean {
  const res = runWithDbRetry(() =>
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO exam_attendance (
           examination_id, student_id, attendance_status, marked_absent_at, marked_by, lock_reason, created_at, updated_at
         )
         SELECT ?, ?, 'absent', ?, 'system', ?, ?, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM student_examinations WHERE examination_id = ? AND student_id = ?
         )`
      )
      .run(
        examId,
        studentId,
        nowIso,
        lockReason || ABSENT_LOCK_MESSAGE,
        nowIso,
        nowIso,
        examId,
        studentId
      )
  );
  return res.changes > 0;
}

/**
 * Notifies a newly registered student if any previously locked assigned tests
 * in their owning Admin's workspace have been automatically unlocked for Day 1.
 */
export function notifyNewStudentUnlockedTests(
  userId: number,
  course: string,
  studentCreatedIso: string,
  adminId: number
): number {
  const createdMs = parseIsoTimestampMs(studentCreatedIso, Date.now());
  const publishedExams = sqlite
    .prepare(
      `SELECT id, title, start_date, entry_window_minutes
       FROM examinations
       WHERE admin_id = ?
         AND is_published = 1
         AND schedule_status != 'cancelled'
         AND enforce_entry_window = 1
         AND (
           assignment_type = 'all'
           OR (assignment_type = 'course' AND target_course = ? COLLATE NOCASE)
         )
       ORDER BY id DESC`
    )
    .all(adminId, course) as Array<{
    id: number;
    title: string;
    start_date: string;
    entry_window_minutes: number;
  }>;

  const unlockedExams: Array<{ title: string; deadlineIso: string }> = [];
  for (const ex of publishedExams) {
    const policy = computeStudentEntryPolicy({
      startDate: ex.start_date,
      entryWindowMinutes: ex.entry_window_minutes || DEFAULT_ENTRY_WINDOW_MINUTES,
      studentCreatedAt: studentCreatedIso,
      fallbackNowMs: createdMs,
    });
    if (policy.isNewUserDayOneUnlock && createdMs < policy.effectiveDeadlineMs) {
      unlockedExams.push({ title: ex.title, deadlineIso: policy.effectiveDeadlineIso });
    }
  }

  if (unlockedExams.length === 0) return 0;

  const previewTitles = unlockedExams
    .slice(0, 3)
    .map((e) => `"${e.title}"`)
    .join(', ');
  const moreSuffix =
    unlockedExams.length > 3 ? ` and ${unlockedExams.length - 3} more` : '';
  const deadlineReadable = new Date(unlockedExams[0].deadlineIso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  runWithDbRetry(() =>
    sqlite
      .prepare(
        `INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, 'exam_assigned')`
      )
      .run(
        userId,
        'Day 1 Test Access Unlocked',
        `Welcome! ${unlockedExams.length} previously locked test${unlockedExams.length === 1 ? '' : 's'} (${previewTitles}${moreSuffix}) ${unlockedExams.length === 1 ? 'has' : 'have'} been unlocked for you today (Day 1). Start before Day 2 (${deadlineReadable}) or access will automatically lock.`
      )
  );

  return unlockedExams.length;
}

/**
 * Computes enriched attendance counts, status, and modification guards for Admin examinations
 * strictly isolated per workspace admin_id.
 */
export function buildAdminExaminationList(
  nowMs = Date.now(),
  options?: { adminId?: number | null; ownerUserId?: number | null }
): ExaminationRecord[] {
  reconcileScheduledTestsAndAttendance(nowMs);

  const scopedAdminId = options?.adminId ?? options?.ownerUserId ?? null;
  const ownerFilterSql = scopedAdminId != null ? 'WHERE e.admin_id = ?' : '';
  const queryParams = scopedAdminId != null ? [scopedAdminId] : [];

  const rows = sqlite
    .prepare(
      `SELECT e.id, e.admin_id as adminId, e.title, e.description, e.subject_id as subjectId, sub.name as subjectName,
              e.duration_minutes as durationMinutes, e.marks_per_question as marksPerQuestion,
              e.total_marks as totalMarks, e.negative_marking as negativeMarking,
              e.start_date as startDate, e.end_date as endDate,
              e.entry_window_minutes as entryWindowMinutes,
              e.enforce_entry_window as enforceEntryWindow,
              e.schedule_status as scheduleStatus,
              e.cancelled_at as cancelledAt,
              e.cancel_reason as cancelReason,
              e.assignment_type as assignmentType, e.target_course as targetCourse,
              e.is_published as isPublished, e.allow_answer_review as allowAnswerReview,
              e.created_by as createdBy, cu.full_name as createdByName,
              e.updated_by as updatedBy, uu.full_name as updatedByName,
              e.created_at as createdAt,
              (SELECT COUNT(*) FROM examination_questions eq WHERE eq.examination_id = e.id) as questionCount,
              (SELECT COUNT(*) FROM results r WHERE r.examination_id = e.id) as attemptCount,
              COALESCE((SELECT ROUND(AVG(r.percentage), 1) FROM results r WHERE r.examination_id = e.id), 0) as avgPercentage
       FROM examinations e
       JOIN subjects sub ON sub.id = e.subject_id
       LEFT JOIN users cu ON cu.id = e.created_by
       LEFT JOIN users uu ON uu.id = e.updated_by
       ${ownerFilterSql}
       ORDER BY e.id DESC`
    )
    .all(...queryParams) as any[];

  if (rows.length === 0) return [];

  // Aggregate active student totals grouped by admin_id for strict workspace accuracy
  const totalStudentsByAdmin = new Map<number, number>();
  for (const r of sqlite
    .prepare(
      `SELECT s.admin_id as adminId, COUNT(*) as c
       FROM students s JOIN users u ON u.id = s.user_id
       WHERE u.is_active = 1
       GROUP BY s.admin_id`
    )
    .all() as Array<{ adminId: number; c: number }>) {
    totalStudentsByAdmin.set(Number(r.adminId), Number(r.c));
  }

  const courseCountsByAdmin = new Map<string, number>();
  for (const r of sqlite
    .prepare(
      `SELECT s.admin_id as adminId, LOWER(s.course) as courseLower, COUNT(*) as c
       FROM students s JOIN users u ON u.id = s.user_id
       WHERE u.is_active = 1
       GROUP BY s.admin_id, LOWER(s.course)`
    )
    .all() as Array<{ adminId: number; courseLower: string; c: number }>) {
    courseCountsByAdmin.set(`${r.adminId}:${r.courseLower}`, Number(r.c));
  }

  const selectedAssignMap = new Map<number, number[]>();
  for (const r of sqlite
    .prepare(
      `SELECT ea.examination_id, ea.student_id
       FROM examination_assignments ea
       JOIN examinations e ON e.id = ea.examination_id
       JOIN students s ON s.id = ea.student_id AND s.admin_id = e.admin_id
       JOIN users u ON u.id = s.user_id
       WHERE u.is_active = 1`
    )
    .all() as Array<{ examination_id: number; student_id: number }>) {
    const arr = selectedAssignMap.get(r.examination_id) || [];
    arr.push(r.student_id);
    selectedAssignMap.set(r.examination_id, arr);
  }

  const questionIdMap = new Map<number, number[]>();
  for (const r of sqlite
    .prepare(
      `SELECT examination_id, question_id FROM examination_questions ORDER BY examination_id ASC, question_order ASC`
    )
    .all() as Array<{ examination_id: number; question_id: number }>) {
    const arr = questionIdMap.get(r.examination_id) || [];
    arr.push(r.question_id);
    questionIdMap.set(r.examination_id, arr);
  }

  const attemptCountsMap = new Map<number, { inProgress: number; completed: number }>();
  for (const r of sqlite
    .prepare(
      `SELECT examination_id,
              SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) as inProgress,
              SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) as completed
       FROM student_examinations
       GROUP BY examination_id`
    )
    .all() as Array<{ examination_id: number; inProgress: number; completed: number }>) {
    attemptCountsMap.set(r.examination_id, {
      inProgress: Number(r.inProgress || 0),
      completed: Number(r.completed || 0),
    });
  }

  const absentCountsMap = new Map<number, number>();
  for (const r of sqlite
    .prepare(
      `SELECT examination_id, COUNT(*) as c
       FROM exam_attendance
       WHERE attendance_status = 'absent'
       GROUP BY examination_id`
    )
    .all() as Array<{ examination_id: number; c: number }>) {
    absentCountsMap.set(r.examination_id, Number(r.c || 0));
  }

  return rows.map((r) => {
    const examAdminId = Number(r.adminId);
    const targetStudentIds = selectedAssignMap.get(r.id) || [];
    const totalAssigned =
      r.assignmentType === 'all'
        ? totalStudentsByAdmin.get(examAdminId) || 0
        : r.assignmentType === 'course'
        ? courseCountsByAdmin.get(
            `${examAdminId}:${String(r.targetCourse || '').trim().toLowerCase()}`
          ) || 0
        : targetStudentIds.length;

    const attempts = attemptCountsMap.get(r.id) || { inProgress: 0, completed: 0 };
    const inProgressCount = attempts.inProgress;
    const completedCount = attempts.completed;
    const attemptedCount = inProgressCount + completedCount;
    const absentCount = absentCountsMap.get(r.id) || 0;
    const yetToAttendCount = Math.max(0, totalAssigned - attemptedCount - absentCount);

    const entryWindowMinutes = Math.max(
      1,
      Number(r.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES)
    );
    const enforceEntryWindow = Boolean(r.enforceEntryWindow ?? 1);
    const isPublished = Boolean(r.isPublished);
    const scheduleStatus = (r.scheduleStatus ||
      (isPublished ? 'published' : 'draft')) as ExamScheduleStatus;

    const computedStatus = evaluateAdminTestStatus({
      nowMs,
      isPublished,
      scheduleStatus,
      startDate: r.startDate,
      endDate: r.endDate,
      durationMinutes: r.durationMinutes,
      entryWindowMinutes,
      enforceEntryWindow,
      totalAssigned,
      inProgressCount,
      completedCount,
      absentCount,
    });

    const modifyCheck = canModifyTestBeforeStart({
      nowMs,
      startDate: r.startDate,
      isPublished,
      scheduleStatus,
      attemptCount: attemptedCount,
    });

    return {
      ...r,
      isPublished,
      allowAnswerReview: Boolean(r.allowAnswerReview),
      entryWindowMinutes,
      entryDeadline: computeEntryDeadlineIso(r.startDate, entryWindowMinutes),
      enforceEntryWindow,
      scheduleStatus,
      computedStatus,
      targetStudentIds,
      questionIds: questionIdMap.get(r.id) || [],
      totalAssigned,
      attemptedCount,
      inProgressCount,
      completedCount,
      absentCount,
      yetToAttendCount,
      canModifyBeforeStart: modifyCheck.allowed,
    } as ExaminationRecord;
  });
}

/**
 * Builds the detailed per-student attendance and performance report for a single scheduled test,
 * strictly isolated to the examination's owning admin workspace.
 */
export function getExamAttendanceReport(
  examId: number,
  nowMs = Date.now(),
  expectedAdminId?: number
): ExamAttendanceReportResponse | null {
  reconcileScheduledTestsAndAttendance(nowMs, { examId });

  const examOwnerRow = sqlite
    .prepare(`SELECT admin_id FROM examinations WHERE id = ?`)
    .get(examId) as { admin_id: number } | undefined;
  if (!examOwnerRow) return null;
  if (expectedAdminId !== undefined && Number(examOwnerRow.admin_id) !== expectedAdminId) {
    return null;
  }

  const examAdminId = Number(examOwnerRow.admin_id);
  const examList = buildAdminExaminationList(nowMs, { adminId: examAdminId });
  const exam = examList.find((e) => e.id === examId);
  if (!exam) return null;

  const assignedStudents = queryAssignedStudentsForExam({
    id: exam.id,
    admin_id: examAdminId,
    assignment_type: exam.assignmentType,
    target_course: exam.targetCourse,
  });

  const attemptRows = sqlite
    .prepare(
      `SELECT se.id as attemptId, se.student_id as studentId, se.status,
              se.started_at as startedAt, se.submitted_at as submittedAt,
              se.time_taken_seconds as timeTakenSeconds,
              r.marks_obtained as marksObtained, r.total_marks as totalMarks,
              r.percentage, r.accuracy
       FROM student_examinations se
       LEFT JOIN results r ON r.student_examination_id = se.id
       WHERE se.examination_id = ?`
    )
    .all(examId) as Array<{
    attemptId: number;
    studentId: number;
    status: 'in_progress' | 'submitted';
    startedAt: string;
    submittedAt: string | null;
    timeTakenSeconds: number;
    marksObtained: number | null;
    totalMarks: number | null;
    percentage: number | null;
    accuracy: number | null;
  }>;
  const attemptMap = new Map(attemptRows.map((a) => [a.studentId, a]));

  const attendanceRows = sqlite
    .prepare(
      `SELECT student_id as studentId, attendance_status as attendanceStatus,
              joined_at as joinedAt, marked_absent_at as markedAbsentAt,
              lock_reason as lockReason
       FROM exam_attendance
       WHERE examination_id = ?`
    )
    .all(examId) as Array<{
    studentId: number;
    attendanceStatus: string;
    joinedAt: string | null;
    markedAbsentAt: string | null;
    lockReason: string | null;
  }>;
  const attendanceMap = new Map(attendanceRows.map((a) => [a.studentId, a]));

  const students: ExamAttendanceStudentRow[] = assignedStudents.map((stu) => {
    const attempt = attemptMap.get(stu.studentId);
    const att = attendanceMap.get(stu.studentId);
    const policy = computeStudentEntryPolicy({
      startDate: exam.startDate,
      entryWindowMinutes: exam.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES,
      studentCreatedAt: stu.studentCreatedAt,
      fallbackNowMs: nowMs,
    });

    let attendanceStatus: StudentAttendanceStatus = 'yet_to_attend';
    if (attempt?.status === 'submitted') {
      attendanceStatus = 'completed';
    } else if (attempt?.status === 'in_progress') {
      attendanceStatus = 'in_progress';
    } else if (
      att?.attendanceStatus === 'absent' &&
      !(policy.isNewUserDayOneUnlock && nowMs < policy.effectiveDeadlineMs)
    ) {
      attendanceStatus = 'absent';
    }

    const isActiveDayOneUnlock = Boolean(
      attendanceStatus === 'yet_to_attend' &&
        policy.isNewUserDayOneUnlock &&
        nowMs < policy.effectiveDeadlineMs
    );

    return {
      studentId: stu.studentId,
      studentCode: stu.studentCode,
      studentName: stu.studentName,
      course: stu.course,
      teacherName: stu.teacherName || null,
      attendanceStatus,
      joinedAt: attempt?.startedAt || att?.joinedAt || null,
      markedAbsentAt: attendanceStatus === 'absent' ? att?.markedAbsentAt || null : null,
      submittedAt: attempt?.submittedAt || null,
      attemptId: attempt?.attemptId || null,
      marksObtained: attempt?.marksObtained ?? null,
      totalMarks: attempt?.totalMarks ?? exam.totalMarks,
      percentage: attempt?.percentage ?? null,
      accuracy: attempt?.accuracy ?? null,
      timeTakenSeconds: attempt?.timeTakenSeconds ?? null,
      lockReason:
        attendanceStatus === 'absent'
          ? att?.lockReason || policy.lockMessage
          : null,
      isNewUserDayOneUnlock: isActiveDayOneUnlock,
      dayOneUnlockDeadlineIso: policy.isNewUserDayOneUnlock
        ? policy.effectiveDeadlineIso
        : null,
    };
  });

  const completedRows = students.filter((s) => s.attendanceStatus === 'completed');
  const inProgressRows = students.filter((s) => s.attendanceStatus === 'in_progress');
  const absentRows = students.filter((s) => s.attendanceStatus === 'absent');
  const yetRows = students.filter((s) => s.attendanceStatus === 'yet_to_attend');
  const avgPercentage =
    completedRows.length > 0
      ? Number(
          (
            completedRows.reduce((sum, r) => sum + Number(r.percentage || 0), 0) /
            completedRows.length
          ).toFixed(1)
        )
      : 0;

  return {
    serverTimeIso: new Date(nowMs).toISOString(),
    exam,
    summary: {
      totalAssigned: students.length,
      attemptedCount: completedRows.length + inProgressRows.length,
      inProgressCount: inProgressRows.length,
      completedCount: completedRows.length,
      absentCount: absentRows.length,
      yetToAttendCount: yetRows.length,
      avgPercentage,
    },
    students,
  };
}

export function startTestSchedulerDaemon(intervalMs = 15_000) {
  if (schedulerTimer) return;
  reconcileScheduledTestsAndAttendance(Date.now());
  schedulerTimer = setInterval(() => {
    reconcileScheduledTestsAndAttendance(Date.now());
  }, intervalMs);
  schedulerTimer.unref();
}

export function stopTestSchedulerDaemon() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
