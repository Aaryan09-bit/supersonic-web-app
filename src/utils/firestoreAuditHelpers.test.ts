import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFirestoreAuditDocId,
  filterAndPaginateFirestoreLogs,
  FIRESTORE_AUDIT_ID_PATTERN,
  FIRESTORE_AUDIT_LIMITS,
  sanitizeActivityLogForFirestore,
  type FirestoreActivityLogDoc,
} from './firestoreAuditHelpers.ts';

function makeDoc(overrides: Partial<FirestoreActivityLogDoc> = {}): FirestoreActivityLogDoc {
  return {
    id: 'sql_1',
    ownerId: 'admin_uid_1',
    sourceLogId: 'sql_1',
    actorName: 'Principal Admin',
    actorIdentifier: 'admin',
    actorRole: 'admin',
    actionType: 'ADDED',
    action: 'Created Subject',
    module: 'Subjects',
    entityType: 'subject',
    entityLabel: 'Python Lab',
    details: 'Added subject Python Lab',
    status: 'success',
    ipAddress: '192.168.1.10',
    deviceInfo: 'Chrome on Windows',
    occurredAt: '2026-11-28T10:00:00.000Z',
    beforeData: null,
    afterData: null,
    createdAtIso: '2026-11-28T10:00:01.000Z',
    ...overrides,
  };
}

test('sanitizeActivityLogForFirestore enforces blueprint maxLengths, enums, regex IDs, and snapshot bounds', () => {
  const oversizedMap: Record<string, unknown> = { passwordHash: 'secret_hash_value' };
  for (let i = 0; i < 55; i++) {
    oversizedMap[`field_${i}`] = `value_${i}`;
  }

  const { docId, payload } = sanitizeActivityLogForFirestore('uid_admin-1', {
    sourceLogId: '../bad id!@# 123',
    actorName: 'A'.repeat(300),
    actorIdentifier: 'ID'.repeat(100),
    actorRole: 'superhacker' as any,
    actionType: 'DROP_TABLE' as any,
    action: 'X'.repeat(300),
    module: 'M'.repeat(120),
    entityType: 'E'.repeat(120),
    entityLabel: 'L'.repeat(400),
    details: 'D'.repeat(2500),
    status: 'weird' as any,
    ipAddress: '9'.repeat(100),
    deviceInfo: 'U'.repeat(300),
    createdAt: 'not-a-valid-date',
    beforeData: oversizedMap,
    afterData: { name: 'Updated', token: 'should-be-redacted' },
  });

  assert.match(docId, FIRESTORE_AUDIT_ID_PATTERN);
  assert.ok(docId.length <= FIRESTORE_AUDIT_LIMITS.sourceLogId);
  assert.equal(payload.actorName.length, FIRESTORE_AUDIT_LIMITS.actorName);
  assert.equal(payload.details.length, FIRESTORE_AUDIT_LIMITS.details);
  assert.equal(payload.actorRole, 'anonymous');
  assert.equal(payload.actionType, 'UPDATED');
  assert.equal(payload.status, 'success');
  assert.ok(payload.occurredAt.endsWith('Z'));
  assert.ok(payload.beforeData && Object.keys(payload.beforeData).length <= 40);
  assert.equal(payload.beforeData?.passwordHash, '[REDACTED]');
  assert.equal(payload.afterData?.token, '[REDACTED]');
  assert.equal(payload.afterData?.name, 'Updated');
});

test('buildFirestoreAuditDocId normalizes arbitrary strings to safe Firestore document IDs', () => {
  const id = buildFirestoreAuditDocId('sql/99:test value!');
  assert.match(id, FIRESTORE_AUDIT_ID_PATTERN);
  assert.equal(id, 'sql_99_test_value');
});

test('filterAndPaginateFirestoreLogs applies search, date range, facets, and table pagination accurately', () => {
  const logs: FirestoreActivityLogDoc[] = [
    makeDoc({
      id: 'sql_5',
      actorName: 'Aarav Sharma',
      actorRole: 'student',
      actionType: 'LOGIN_FAILED',
      action: 'Failed Login',
      module: 'Authentication',
      status: 'failed',
      occurredAt: '2026-11-28T14:30:00.000Z',
    }),
    makeDoc({
      id: 'sql_4',
      actorName: 'Meera Joshi',
      actorRole: 'teacher',
      actionType: 'EDITED',
      action: 'Updated Question',
      module: 'Question Bank',
      occurredAt: '2026-11-27T09:15:00.000Z',
    }),
    makeDoc({
      id: 'sql_3',
      actorName: 'Principal Admin',
      actorRole: 'admin',
      actionType: 'DELETED',
      action: 'Deleted Subject',
      module: 'Subjects',
      entityLabel: 'Tally Prime GST',
      occurredAt: '2026-11-25T16:45:00.000Z',
    }),
    makeDoc({
      id: 'sql_2',
      actorName: 'Principal Admin',
      actorRole: 'admin',
      actionType: 'ADDED',
      action: 'Created Exam',
      module: 'Examinations',
      occurredAt: '2026-11-20T08:00:00.000Z',
    }),
  ];

  // Date range filter
  const dateFiltered = filterAndPaginateFirestoreLogs(logs, {
    search: '',
    fromDate: '2026-11-25',
    toDate: '2026-11-27',
    role: 'all',
    actionType: 'all',
    module: 'all',
    page: 1,
    pageSize: 10,
    todayIso: '2026-11-28',
  });
  assert.equal(dateFiltered.totalFiltered, 2);
  assert.deepEqual(
    dateFiltered.items.map((l) => l.id),
    ['sql_4', 'sql_3']
  );
  assert.equal(dateFiltered.stats.todayCount, 1);
  assert.equal(dateFiltered.stats.deletedCount, 1);
  assert.equal(dateFiltered.stats.securityAlertsCount, 1);

  // Search filter
  const searched = filterAndPaginateFirestoreLogs(logs, {
    search: 'tally prime',
    fromDate: '',
    toDate: '',
    role: 'all',
    actionType: 'all',
    module: 'all',
    page: 1,
    pageSize: 10,
  });
  assert.equal(searched.totalFiltered, 1);
  assert.equal(searched.items[0].id, 'sql_3');

  // Pagination & out-of-range page clamping
  const page2 = filterAndPaginateFirestoreLogs(logs, {
    search: '',
    fromDate: '',
    toDate: '',
    role: 'all',
    actionType: 'all',
    module: 'all',
    page: 2,
    pageSize: 2,
  });
  assert.equal(page2.totalPages, 2);
  assert.equal(page2.startIndex, 3);
  assert.equal(page2.endIndex, 4);
  assert.deepEqual(
    page2.items.map((l) => l.id),
    ['sql_3', 'sql_2']
  );

  const clamped = filterAndPaginateFirestoreLogs(logs, {
    search: '',
    fromDate: '',
    toDate: '',
    role: 'all',
    actionType: 'all',
    module: 'all',
    page: 99,
    pageSize: 2,
  });
  assert.equal(clamped.page, 2);
});
