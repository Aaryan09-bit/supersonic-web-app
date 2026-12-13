import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABSENT_LOCK_MESSAGE,
  NEW_USER_DAY2_LOCK_MESSAGE,
  canModifyTestBeforeStart,
  computeEntryDeadlineIso,
  computeNextDayUnlockDeadlineMs,
  computeStudentEntryPolicy,
  evaluateAdminTestStatus,
  evaluateStudentExamAccess,
  formatCountdownClock,
  parseIsoTimestampMs,
} from './testScheduleRules';

const BASE_START = '2026-12-01T10:00:00.000Z';
const BASE_START_MS = Date.parse(BASE_START);
const MINUTE = 60_000;

test('computeEntryDeadlineIso adds exactly 10 minutes to scheduled start time', () => {
  assert.equal(computeEntryDeadlineIso(BASE_START, 10), '2026-12-01T10:10:00.000Z');
});

test('10-minute entry window allows start between 10:00 and 10:09:59 and locks as ABSENT at 10:10:00', () => {
  // 09:55 AM -> upcoming
  const before = evaluateStudentExamAccess({
    nowMs: BASE_START_MS - 5 * MINUTE,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
  });
  assert.equal(before.status, 'upcoming');
  assert.equal(before.canStart, false);
  assert.equal(before.isEntryLocked, false);
  assert.equal(before.startsInSeconds, 300);

  // 10:00 AM -> available (600s left in entry window)
  const atStart = evaluateStudentExamAccess({
    nowMs: BASE_START_MS,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
  });
  assert.equal(atStart.status, 'available');
  assert.equal(atStart.canStart, true);
  assert.equal(atStart.entryRemainingSeconds, 600);
  assert.equal(atStart.shouldMarkAbsent, false);

  // 10:09:59 AM -> still available (1s left)
  const lastSecond = evaluateStudentExamAccess({
    nowMs: BASE_START_MS + 10 * MINUTE - 1000,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
  });
  assert.equal(lastSecond.status, 'available');
  assert.equal(lastSecond.canStart, true);
  assert.equal(lastSecond.entryRemainingSeconds, 1);

  // 10:10:00 AM -> automatically ABSENT and LOCKED
  const atCutoff = evaluateStudentExamAccess({
    nowMs: BASE_START_MS + 10 * MINUTE,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
  });
  assert.equal(atCutoff.status, 'absent');
  assert.equal(atCutoff.canStart, false);
  assert.equal(atCutoff.canResume, false);
  assert.equal(atCutoff.isEntryLocked, true);
  assert.equal(atCutoff.shouldMarkAbsent, true);
  assert.equal(atCutoff.lockMessage, ABSENT_LOCK_MESSAGE);
});

test('admitted student in_progress is NOT locked or interrupted after 10-minute entry window closes', () => {
  // Student joined at 10:08 AM (within 10-min window) for a 30-min exam (ends 10:38 AM)
  const joinedAt = new Date(BASE_START_MS + 8 * MINUTE).toISOString();

  // At 10:25 AM (well past the 10:10 AM entry cutoff), student MUST still be allowed to continue/resume!
  const midExam = evaluateStudentExamAccess({
    nowMs: BASE_START_MS + 25 * MINUTE,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    attemptStatus: 'in_progress',
    startedAt: joinedAt,
    attendanceStatus: 'in_progress',
  });
  assert.equal(midExam.status, 'in_progress');
  assert.equal(midExam.canResume, true);
  assert.equal(midExam.isEntryLocked, false);
  assert.equal(midExam.lockMessage, null);

  // At 10:38 AM (30 mins after joining), individual exam timer expires -> completed
  const afterDuration = evaluateStudentExamAccess({
    nowMs: BASE_START_MS + 38 * MINUTE,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    attemptStatus: 'in_progress',
    startedAt: joinedAt,
    attendanceStatus: 'in_progress',
  });
  assert.equal(afterDuration.status, 'completed');
  assert.equal(afterDuration.canResume, false);
});

test('evaluateAdminTestStatus covers Scheduled, Published, Active, Locked, Completed, and Cancelled', () => {
  // 1. Scheduled (not yet published, waiting for start time)
  assert.equal(
    evaluateAdminTestStatus({
      nowMs: BASE_START_MS - 30 * MINUTE,
      isPublished: false,
      scheduleStatus: 'scheduled',
      startDate: BASE_START,
      durationMinutes: 30,
      totalAssigned: 20,
      inProgressCount: 0,
      completedCount: 0,
      absentCount: 0,
    }),
    'Scheduled'
  );

  // 2. Published (published ahead of start time)
  assert.equal(
    evaluateAdminTestStatus({
      nowMs: BASE_START_MS - 15 * MINUTE,
      isPublished: true,
      scheduleStatus: 'published',
      startDate: BASE_START,
      durationMinutes: 30,
      totalAssigned: 20,
      inProgressCount: 0,
      completedCount: 0,
      absentCount: 0,
    }),
    'Published'
  );

  // 3. Active (inside 10-min entry window)
  assert.equal(
    evaluateAdminTestStatus({
      nowMs: BASE_START_MS + 4 * MINUTE,
      isPublished: true,
      scheduleStatus: 'published',
      startDate: BASE_START,
      durationMinutes: 30,
      totalAssigned: 20,
      inProgressCount: 8,
      completedCount: 0,
      absentCount: 0,
    }),
    'Active'
  );

  // 4. Active even after 10-min cutoff while admitted students are still in_progress
  assert.equal(
    evaluateAdminTestStatus({
      nowMs: BASE_START_MS + 15 * MINUTE,
      isPublished: true,
      scheduleStatus: 'published',
      startDate: BASE_START,
      durationMinutes: 30,
      totalAssigned: 20,
      inProgressCount: 12,
      completedCount: 2,
      absentCount: 6,
    }),
    'Active'
  );

  // 5. Locked (after 10-min cutoff, nobody joined / 0 completed, 0 in_progress)
  assert.equal(
    evaluateAdminTestStatus({
      nowMs: BASE_START_MS + 12 * MINUTE,
      isPublished: true,
      scheduleStatus: 'published',
      startDate: BASE_START,
      durationMinutes: 30,
      totalAssigned: 20,
      inProgressCount: 0,
      completedCount: 0,
      absentCount: 20,
    }),
    'Locked'
  );

  // 6. Completed (after 10-min cutoff, all attending students submitted and remaining marked absent)
  assert.equal(
    evaluateAdminTestStatus({
      nowMs: BASE_START_MS + 25 * MINUTE,
      isPublished: true,
      scheduleStatus: 'published',
      startDate: BASE_START,
      durationMinutes: 30,
      totalAssigned: 20,
      inProgressCount: 0,
      completedCount: 14,
      absentCount: 6,
    }),
    'Completed'
  );

  // 7. Cancelled
  assert.equal(
    evaluateAdminTestStatus({
      nowMs: BASE_START_MS - 10 * MINUTE,
      isPublished: false,
      scheduleStatus: 'cancelled',
      startDate: BASE_START,
      durationMinutes: 30,
      totalAssigned: 20,
      inProgressCount: 0,
      completedCount: 0,
      absentCount: 0,
    }),
    'Cancelled'
  );
});

test('canModifyTestBeforeStart allows editing/cancelling before start and blocks once started', () => {
  assert.equal(
    canModifyTestBeforeStart({
      nowMs: BASE_START_MS - 5 * MINUTE,
      startDate: BASE_START,
      isPublished: true,
      scheduleStatus: 'published',
      attemptCount: 0,
    }).allowed,
    true
  );

  assert.equal(
    canModifyTestBeforeStart({
      nowMs: BASE_START_MS + 1 * MINUTE,
      startDate: BASE_START,
      isPublished: true,
      scheduleStatus: 'published',
      attemptCount: 0,
    }).allowed,
    false
  );

  assert.equal(
    canModifyTestBeforeStart({
      nowMs: BASE_START_MS - 5 * MINUTE,
      startDate: BASE_START,
      isPublished: true,
      scheduleStatus: 'published',
      attemptCount: 1,
    }).allowed,
    false
  );
});

test('formatCountdownClock formats MM:SS and HH:MM:SS cleanly', () => {
  assert.equal(formatCountdownClock(599), '09:59');
  assert.equal(formatCountdownClock(0), '00:00');
  assert.equal(formatCountdownClock(3665), '01:01:05');
});

test('new user added after a test locked gets Day-1 unlock and locks on Day 2 if skipped', () => {
  // Exam started Dec 1 10:00 UTC and locked at 10:10 UTC
  const existingStudentCreatedAt = '2026-11-20T09:00:00.000Z';
  const newUserDay1CreatedDate = new Date(2026, 11, 4, 9, 30, 0, 0); // Dec 4, 09:30 local
  const newUserDay1CreatedIso = newUserDay1CreatedDate.toISOString();
  const day1AfternoonMs = new Date(2026, 11, 4, 15, 0, 0, 0).getTime();
  const day1LastSecondMs = new Date(2026, 11, 4, 23, 59, 59, 0).getTime();
  const day2StartMs = computeNextDayUnlockDeadlineMs(newUserDay1CreatedDate.getTime());

  // 1. Existing student remains permanently LOCKED / ABSENT on Dec 4
  const existingAccess = evaluateStudentExamAccess({
    nowMs: day1AfternoonMs,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    studentCreatedAt: existingStudentCreatedAt,
  });
  assert.equal(existingAccess.status, 'absent');
  assert.equal(existingAccess.canStart, false);
  assert.equal(existingAccess.isEntryLocked, true);
  assert.equal(existingAccess.isNewUserDayOneUnlock, false);
  assert.equal(existingAccess.lockMessage, ABSENT_LOCK_MESSAGE);

  // 2. New user on Day 1 afternoon -> UNLOCKED and AVAILABLE
  const newDay1Access = evaluateStudentExamAccess({
    nowMs: day1AfternoonMs,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    studentCreatedAt: newUserDay1CreatedIso,
  });
  assert.equal(newDay1Access.status, 'available');
  assert.equal(newDay1Access.canStart, true);
  assert.equal(newDay1Access.isEntryLocked, false);
  assert.equal(newDay1Access.shouldMarkAbsent, false);
  assert.equal(newDay1Access.isNewUserDayOneUnlock, true);
  assert.equal(newDay1Access.dayOneUnlockDeadlineIso, new Date(day2StartMs).toISOString());
  assert.ok(newDay1Access.entryRemainingSeconds > 0);

  // 3. New user at 23:59:59 of Day 1 -> still unlocked (1s left)
  const lastSecDay1 = evaluateStudentExamAccess({
    nowMs: day1LastSecondMs,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    studentCreatedAt: newUserDay1CreatedIso,
  });
  assert.equal(lastSecDay1.status, 'available');
  assert.equal(lastSecDay1.canStart, true);

  // 4. New user skips Day 1 -> at Day 2 00:00:00, automatically LOCKED & ABSENT
  const day2Skipped = evaluateStudentExamAccess({
    nowMs: day2StartMs,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    studentCreatedAt: newUserDay1CreatedIso,
  });
  assert.equal(day2Skipped.status, 'absent');
  assert.equal(day2Skipped.canStart, false);
  assert.equal(day2Skipped.isEntryLocked, true);
  assert.equal(day2Skipped.shouldMarkAbsent, true);
  assert.equal(day2Skipped.lockMessage, NEW_USER_DAY2_LOCK_MESSAGE);

  // 5. New user who started on Day 1 (23:50) is NOT interrupted on Day 2 (00:05)
  const startedLateDay1 = new Date(2026, 11, 4, 23, 50, 0, 0).toISOString();
  const inProgressOnDay2 = evaluateStudentExamAccess({
    nowMs: day2StartMs + 5 * MINUTE,
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    attemptStatus: 'in_progress',
    startedAt: startedLateDay1,
    attendanceStatus: 'in_progress',
    studentCreatedAt: newUserDay1CreatedIso,
  });
  assert.equal(inProgressOnDay2.status, 'in_progress');
  assert.equal(inProgressOnDay2.canResume, true);
  assert.equal(inProgressOnDay2.isEntryLocked, false);

  // 6. Another brand-new user added on Day 2 gets their OWN fresh Day-1 unlock while User 1 stays locked
  const secondNewUserCreatedIso = new Date(2026, 11, 5, 10, 0, 0, 0).toISOString();
  const secondUserOnDec5 = evaluateStudentExamAccess({
    nowMs: new Date(2026, 11, 5, 11, 0, 0, 0).getTime(),
    isPublished: true,
    scheduleStatus: 'published',
    startDate: BASE_START,
    durationMinutes: 30,
    entryWindowMinutes: 10,
    studentCreatedAt: secondNewUserCreatedIso,
  });
  assert.equal(secondUserOnDec5.status, 'available');
  assert.equal(secondUserOnDec5.canStart, true);
  assert.equal(secondUserOnDec5.isNewUserDayOneUnlock, true);
});

test('parseIsoTimestampMs normalizes SQLite UTC datetime strings consistently with ISO-8601', () => {
  assert.equal(
    parseIsoTimestampMs('2026-12-04 08:30:00', 0),
    Date.parse('2026-12-04T08:30:00.000Z')
  );
  const policy = computeStudentEntryPolicy({
    startDate: '2026-12-01T10:00:00.000Z',
    entryWindowMinutes: 10,
    studentCreatedAt: '2026-12-04 08:30:00',
  });
  assert.equal(policy.isNewUserDayOneUnlock, true);
});
