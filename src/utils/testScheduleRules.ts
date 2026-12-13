export const DEFAULT_ENTRY_WINDOW_MINUTES = 10;

export const ABSENT_LOCK_MESSAGE =
  'You have been marked ABSENT. The test entry window has expired.';

export const NEW_USER_DAY2_LOCK_MESSAGE =
  'You have been marked ABSENT. You skipped this unlocked Day 1 test, so access was locked on Day 2.';

export type ExamScheduleStatus = 'draft' | 'scheduled' | 'published' | 'cancelled';

export type AdminTestStatus =
  | 'Scheduled'
  | 'Published'
  | 'Active'
  | 'Completed'
  | 'Locked'
  | 'Cancelled';

export type StudentTestStatus =
  | 'upcoming'
  | 'available'
  | 'in_progress'
  | 'completed'
  | 'absent'
  | 'cancelled';

export type StudentAttendanceStatus =
  | 'yet_to_attend'
  | 'in_progress'
  | 'completed'
  | 'absent';

export function parseIsoTimestampMs(iso: string | null | undefined, fallbackMs: number): number {
  if (!iso) return fallbackMs;
  const trimmed = String(iso).trim();
  if (!trimmed) return fallbackMs;
  // Normalize SQLite datetime('now') strings ("YYYY-MM-DD HH:MM:SS") explicitly as UTC
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

/**
 * Computes the strict entry deadline ISO timestamp (start time + 10 minutes by default).
 */
export function computeEntryDeadlineIso(
  startDateIso: string,
  entryWindowMinutes = DEFAULT_ENTRY_WINDOW_MINUTES
): string {
  const startMs = parseIsoTimestampMs(startDateIso, Date.now());
  const windowMin = Math.max(1, Number(entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES));
  return new Date(startMs + windowMin * 60_000).toISOString();
}

/**
 * Computes the start of the second calendar day (00:00:00.000 of Day 2) for a newly added user.
 * On Day 1 (same calendar day the user was added), previously locked published tests unlock;
 * if the user skips Day 1, access automatically locks starting at Day 2 00:00:00.
 */
export function computeNextDayUnlockDeadlineMs(studentCreatedMs: number): number {
  const created = new Date(studentCreatedMs);
  return new Date(
    created.getFullYear(),
    created.getMonth(),
    created.getDate() + 1,
    0,
    0,
    0,
    0
  ).getTime();
}

export interface StudentEntryPolicy {
  standardEntryDeadlineMs: number;
  standardEntryDeadlineIso: string;
  isNewUserDayOneUnlock: boolean;
  effectiveDeadlineMs: number;
  effectiveDeadlineIso: string;
  lockMessage: string;
}

/**
 * Determines whether a student qualifies for the Day-1 New-User Unlock on a previously locked test:
 * - If the student account was created AFTER the test's standard 10-minute entry deadline,
 *   the locked test automatically unlocks for that student through Day 1 and locks at Day 2 00:00:00.
 * - Existing students created before or during the original entry window follow the standard 10-minute cutoff.
 */
export function computeStudentEntryPolicy(params: {
  startDate: string;
  entryWindowMinutes?: number;
  studentCreatedAt?: string | null;
  fallbackNowMs?: number;
}): StudentEntryPolicy {
  const fallbackNow = params.fallbackNowMs ?? Date.now();
  const windowMin = Math.max(1, Number(params.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES));
  const startMs = parseIsoTimestampMs(params.startDate, fallbackNow);
  const standardEntryDeadlineMs = startMs + windowMin * 60_000;
  const standardEntryDeadlineIso = new Date(standardEntryDeadlineMs).toISOString();

  if (params.studentCreatedAt) {
    const studentCreatedMs = parseIsoTimestampMs(params.studentCreatedAt, NaN);
    if (Number.isFinite(studentCreatedMs) && studentCreatedMs > standardEntryDeadlineMs) {
      const dayTwoStartMs = computeNextDayUnlockDeadlineMs(studentCreatedMs);
      return {
        standardEntryDeadlineMs,
        standardEntryDeadlineIso,
        isNewUserDayOneUnlock: true,
        effectiveDeadlineMs: dayTwoStartMs,
        effectiveDeadlineIso: new Date(dayTwoStartMs).toISOString(),
        lockMessage: NEW_USER_DAY2_LOCK_MESSAGE,
      };
    }
  }

  return {
    standardEntryDeadlineMs,
    standardEntryDeadlineIso,
    isNewUserDayOneUnlock: false,
    effectiveDeadlineMs: standardEntryDeadlineMs,
    effectiveDeadlineIso: standardEntryDeadlineIso,
    lockMessage: ABSENT_LOCK_MESSAGE,
  };
}

/**
 * Computes the scheduled test end time ISO timestamp from start time and duration.
 */
export function computeScheduledEndIso(
  startDateIso: string,
  durationMinutes: number,
  entryWindowMinutes = DEFAULT_ENTRY_WINDOW_MINUTES
): string {
  const startMs = parseIsoTimestampMs(startDateIso, Date.now());
  const durationMs = Math.max(5, Number(durationMinutes || 30)) * 60_000;
  const windowMs = Math.max(1, Number(entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES)) * 60_000;
  // A student joining at the very last second of the entry window needs the full duration
  return new Date(startMs + windowMs + durationMs).toISOString();
}

export interface AdminTestStatusInput {
  nowMs: number;
  isPublished: boolean;
  scheduleStatus?: string | null;
  startDate: string;
  endDate?: string | null;
  durationMinutes: number;
  entryWindowMinutes?: number;
  enforceEntryWindow?: boolean;
  totalAssigned: number;
  inProgressCount: number;
  completedCount: number;
  absentCount: number;
}

/**
 * Deterministically evaluates the real-time Admin lifecycle status of a test
 * strictly using server time (`nowMs`).
 */
export function evaluateAdminTestStatus(input: AdminTestStatusInput): AdminTestStatus {
  const sched = String(input.scheduleStatus || (input.isPublished ? 'published' : 'draft')).toLowerCase();
  if (sched === 'cancelled') {
    return 'Cancelled';
  }

  const startMs = parseIsoTimestampMs(input.startDate, input.nowMs);
  const windowMin = Math.max(1, Number(input.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES));
  const entryDeadlineMs = startMs + windowMin * 60_000;
  const durationMs = Math.max(5, Number(input.durationMinutes || 30)) * 60_000;
  const explicitEndMs = input.endDate ? parseIsoTimestampMs(input.endDate, startMs + durationMs) : startMs + durationMs;
  const effectiveEndMs = Math.max(explicitEndMs, entryDeadlineMs + durationMs);
  const enforceWindow = input.enforceEntryWindow !== false;

  if (!input.isPublished) {
    return 'Scheduled';
  }

  // Published ahead of scheduled start time
  if (input.nowMs < startMs) {
    return sched === 'scheduled' ? 'Scheduled' : 'Published';
  }

  // Entry window is currently open OR at least one admitted student is actively taking the test
  if (enforceWindow) {
    if (input.nowMs < entryDeadlineMs || input.inProgressCount > 0) {
      return 'Active';
    }

    // Past the 10-minute entry cutoff and nobody is currently in_progress
    const allAccountedFor =
      input.totalAssigned > 0 &&
      input.completedCount + input.absentCount >= input.totalAssigned;

    if (input.completedCount > 0 && (input.nowMs >= effectiveEndMs || allAccountedFor)) {
      return 'Completed';
    }

    if (input.nowMs >= effectiveEndMs && input.completedCount > 0) {
      return 'Completed';
    }

    // Entry window closed and either nobody joined or exam is locked against new entrants
    return 'Locked';
  }

  // Legacy open-window exams (when enforceEntryWindow is explicitly false)
  if (input.nowMs > explicitEndMs && input.inProgressCount === 0) {
    return input.completedCount > 0 ? 'Completed' : 'Locked';
  }
  return 'Active';
}

export interface StudentExamAccessInput {
  nowMs: number;
  isPublished: boolean;
  scheduleStatus?: string | null;
  startDate: string;
  endDate?: string | null;
  durationMinutes: number;
  entryWindowMinutes?: number;
  enforceEntryWindow?: boolean;
  attemptStatus?: 'in_progress' | 'submitted' | null;
  startedAt?: string | null;
  attendanceStatus?: string | null;
  studentCreatedAt?: string | null;
  lockReason?: string | null;
}

export interface StudentExamAccessResult {
  status: StudentTestStatus;
  canStart: boolean;
  canResume: boolean;
  isEntryLocked: boolean;
  shouldMarkAbsent: boolean;
  isNewUserDayOneUnlock: boolean;
  dayOneUnlockDeadlineIso: string | null;
  entryDeadlineIso: string;
  entryRemainingSeconds: number;
  startsInSeconds: number;
  lockMessage: string | null;
}

/**
 * Evaluates a student's access state for an assigned examination strictly using server time.
 * - Active admitted students (`in_progress`) are NEVER locked out when the entry window closes.
 * - Existing students who miss the 10-minute window are automatically marked ABSENT and locked out.
 * - New users added AFTER a test was already locked receive Day-1 unlocked access; if they skip Day 1,
 *   the test automatically locks and marks them ABSENT starting on Day 2 (00:00:00).
 */
export function evaluateStudentExamAccess(
  input: StudentExamAccessInput
): StudentExamAccessResult {
  const sched = String(input.scheduleStatus || (input.isPublished ? 'published' : 'draft')).toLowerCase();
  const windowMin = Math.max(1, Number(input.entryWindowMinutes || DEFAULT_ENTRY_WINDOW_MINUTES));
  const startMs = parseIsoTimestampMs(input.startDate, input.nowMs);
  const enforceWindow = input.enforceEntryWindow !== false;

  const policy = computeStudentEntryPolicy({
    startDate: input.startDate,
    entryWindowMinutes: windowMin,
    studentCreatedAt: input.studentCreatedAt,
    fallbackNowMs: input.nowMs,
  });

  const entryDeadlineIso = policy.effectiveDeadlineIso;
  const dayOneUnlockDeadlineIso = policy.isNewUserDayOneUnlock
    ? policy.effectiveDeadlineIso
    : null;

  if (sched === 'cancelled') {
    return {
      status: 'cancelled',
      canStart: false,
      canResume: false,
      isEntryLocked: true,
      shouldMarkAbsent: false,
      isNewUserDayOneUnlock: false,
      dayOneUnlockDeadlineIso: null,
      entryDeadlineIso,
      entryRemainingSeconds: 0,
      startsInSeconds: 0,
      lockMessage: 'This examination was cancelled by the Administrator.',
    };
  }

  if (input.attemptStatus === 'submitted') {
    return {
      status: 'completed',
      canStart: false,
      canResume: false,
      isEntryLocked: false,
      shouldMarkAbsent: false,
      isNewUserDayOneUnlock: false,
      dayOneUnlockDeadlineIso: null,
      entryDeadlineIso,
      entryRemainingSeconds: 0,
      startsInSeconds: 0,
      lockMessage: null,
    };
  }

  // Admitted student: NEVER interrupt or lock out merely because the entry window or Day 1 expired!
  if (input.attemptStatus === 'in_progress' && input.startedAt) {
    const startedMs = parseIsoTimestampMs(input.startedAt, input.nowMs);
    const expiresMs = startedMs + Math.max(5, Number(input.durationMinutes || 30)) * 60_000;
    if (input.nowMs < expiresMs) {
      return {
        status: 'in_progress',
        canStart: false,
        canResume: true,
        isEntryLocked: false,
        shouldMarkAbsent: false,
        isNewUserDayOneUnlock: policy.isNewUserDayOneUnlock,
        dayOneUnlockDeadlineIso,
        entryDeadlineIso,
        entryRemainingSeconds: 0,
        startsInSeconds: 0,
        lockMessage: null,
      };
    }
    return {
      status: 'completed',
      canStart: false,
      canResume: false,
      isEntryLocked: false,
      shouldMarkAbsent: false,
      isNewUserDayOneUnlock: false,
      dayOneUnlockDeadlineIso: null,
      entryDeadlineIso,
      entryRemainingSeconds: 0,
      startsInSeconds: 0,
      lockMessage: null,
    };
  }

  // Student has NOT started yet
  if (input.nowMs < startMs) {
    return {
      status: 'upcoming',
      canStart: false,
      canResume: false,
      isEntryLocked: false,
      shouldMarkAbsent: false,
      isNewUserDayOneUnlock: false,
      dayOneUnlockDeadlineIso: null,
      entryDeadlineIso: policy.standardEntryDeadlineIso,
      entryRemainingSeconds: windowMin * 60,
      startsInSeconds: Math.max(0, Math.ceil((startMs - input.nowMs) / 1000)),
      lockMessage: null,
    };
  }

  // If already persisted as absent (unless currently still inside a valid Day-1 new-user window)
  if (
    input.attendanceStatus === 'absent' &&
    !(policy.isNewUserDayOneUnlock && input.nowMs < policy.effectiveDeadlineMs)
  ) {
    return {
      status: 'absent',
      canStart: false,
      canResume: false,
      isEntryLocked: true,
      shouldMarkAbsent: false,
      isNewUserDayOneUnlock: policy.isNewUserDayOneUnlock,
      dayOneUnlockDeadlineIso,
      entryDeadlineIso,
      entryRemainingSeconds: 0,
      startsInSeconds: 0,
      lockMessage: input.lockReason || policy.lockMessage,
    };
  }

  if (enforceWindow) {
    if (input.nowMs >= policy.effectiveDeadlineMs) {
      return {
        status: 'absent',
        canStart: false,
        canResume: false,
        isEntryLocked: true,
        shouldMarkAbsent: true,
        isNewUserDayOneUnlock: policy.isNewUserDayOneUnlock,
        dayOneUnlockDeadlineIso,
        entryDeadlineIso,
        entryRemainingSeconds: 0,
        startsInSeconds: 0,
        lockMessage: policy.lockMessage,
      };
    }

    return {
      status: 'available',
      canStart: true,
      canResume: false,
      isEntryLocked: false,
      shouldMarkAbsent: false,
      isNewUserDayOneUnlock: policy.isNewUserDayOneUnlock,
      dayOneUnlockDeadlineIso,
      entryDeadlineIso,
      entryRemainingSeconds: Math.max(
        0,
        Math.floor((policy.effectiveDeadlineMs - input.nowMs) / 1000)
      ),
      startsInSeconds: 0,
      lockMessage: null,
    };
  }

  // Fallback for legacy open-window exams
  const endMs = input.endDate
    ? parseIsoTimestampMs(input.endDate, input.nowMs + 86400_000)
    : input.nowMs + 86400_000;
  const openEffectiveEndMs =
    policy.isNewUserDayOneUnlock && policy.effectiveDeadlineMs > endMs
      ? policy.effectiveDeadlineMs
      : endMs;
  if (input.nowMs > openEffectiveEndMs) {
    return {
      status: 'absent',
      canStart: false,
      canResume: false,
      isEntryLocked: true,
      shouldMarkAbsent: true,
      isNewUserDayOneUnlock: policy.isNewUserDayOneUnlock,
      dayOneUnlockDeadlineIso,
      entryDeadlineIso: new Date(openEffectiveEndMs).toISOString(),
      entryRemainingSeconds: 0,
      startsInSeconds: 0,
      lockMessage: policy.lockMessage,
    };
  }

  return {
    status: 'available',
    canStart: true,
    canResume: false,
    isEntryLocked: false,
    shouldMarkAbsent: false,
    isNewUserDayOneUnlock: policy.isNewUserDayOneUnlock && input.nowMs > endMs,
    dayOneUnlockDeadlineIso:
      policy.isNewUserDayOneUnlock && input.nowMs > endMs
        ? policy.effectiveDeadlineIso
        : null,
    entryDeadlineIso: new Date(openEffectiveEndMs).toISOString(),
    entryRemainingSeconds: Math.max(0, Math.floor((openEffectiveEndMs - input.nowMs) / 1000)),
    startsInSeconds: 0,
    lockMessage: null,
  };
}

/**
 * Checks whether an admin is allowed to edit, reschedule, cancel, or unpublish a test.
 * Allowed before the test starts (or anytime for unpublished drafts / scheduled tests with 0 attempts).
 */
export function canModifyTestBeforeStart(params: {
  nowMs: number;
  startDate: string;
  isPublished: boolean;
  scheduleStatus?: string | null;
  attemptCount: number;
}): { allowed: boolean; reason?: string } {
  const sched = String(params.scheduleStatus || (params.isPublished ? 'published' : 'draft')).toLowerCase();
  if (sched === 'cancelled') {
    return { allowed: false, reason: 'This test has already been cancelled.' };
  }
  if (params.attemptCount > 0) {
    return {
      allowed: false,
      reason: 'Cannot reschedule, cancel, or unpublish a test once students have started attempting it.',
    };
  }
  const startMs = parseIsoTimestampMs(params.startDate, params.nowMs);
  if (params.isPublished && params.nowMs >= startMs) {
    return {
      allowed: false,
      reason: 'Cannot reschedule, cancel, or unpublish a published test after its scheduled start time has passed.',
    };
  }
  return { allowed: true };
}

/**
 * Formats seconds into a crisp tabular MM:SS or HH:MM:SS string.
 */
export function formatCountdownClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}
