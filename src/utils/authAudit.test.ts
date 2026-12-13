import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFailedLoginAuditPayload } from './authAudit.ts';
import { sanitizeActivityLogForFirestore } from './firestoreAuditHelpers.ts';

test('buildFailedLoginAuditPayload captures exact timestamp, matched user ID, and student code on wrong password', () => {
  const ts = '2026-11-29T08:15:30.123Z';
  const payload = buildFailedLoginAuditPayload({
    portal: 'student',
    authMethod: 'password',
    attemptedIdentifier: '  SSC-2026-001  ',
    reason: 'invalid_password',
    matchedUser: {
      id: 42,
      username: 'ananya.d',
      fullName: 'Ananya Deshmukh',
      role: 'student',
      code: 'SSC-2026-001',
    },
    timestamp: ts,
    httpStatus: 401,
  });

  assert.equal(payload.actionType, 'LOGIN_FAILED');
  assert.equal(payload.status, 'failed');
  assert.equal(payload.module, 'Authentication');
  assert.equal(payload.createdAt, ts);
  assert.equal(payload.actor.userId, 42);
  assert.equal(payload.actor.identifier, 'SSC-2026-001');
  assert.equal(payload.actor.role, 'student');
  assert.equal(payload.entityId, 42);
  assert.equal(payload.afterData.timestamp, ts);
  assert.equal(payload.afterData.attemptedIdentifier, 'SSC-2026-001');
  assert.equal(payload.afterData.matchedUserId, 42);
  assert.equal(payload.afterData.matchedUserIdentifier, 'SSC-2026-001');
  assert.equal(payload.afterData.reason, 'invalid_password');
  assert.equal('password' in payload.afterData, false);
});

test('buildFailedLoginAuditPayload captures unknown account identifier and normalizes control chars', () => {
  const ts = '2026-11-29T08:16:00.000Z';
  const payload = buildFailedLoginAuditPayload({
    portal: 'teacher',
    authMethod: 'password',
    attemptedIdentifier: 'ghost_user\n\tinjection',
    reason: 'unknown_account',
    timestamp: ts,
    httpStatus: 401,
  });

  assert.equal(payload.actor.userId, null);
  assert.equal(payload.actor.identifier, 'ghost_user injection');
  assert.equal(payload.actor.role, 'teacher');
  assert.equal(payload.afterData.accountFound, false);
  assert.equal(payload.afterData.matchedUserId, null);
  assert.equal(payload.afterData.timestamp, ts);
});

test('buildFailedLoginAuditPayload logs rate-limited and Google OAuth failures cleanly and passes Firestore sanitization', () => {
  const rateLimited = buildFailedLoginAuditPayload({
    portal: 'admin',
    authMethod: 'password',
    attemptedIdentifier: 'admin',
    reason: 'rate_limited',
    retryAfterSeconds: 45,
    attemptCount: 26,
    httpStatus: 429,
  });

  assert.equal(rateLimited.actionType, 'LOGIN_FAILED');
  assert.equal(rateLimited.status, 'denied');
  assert.equal(rateLimited.afterData.retryAfterSeconds, 45);
  assert.equal(rateLimited.afterData.attemptCount, 26);

  const googleDenied = buildFailedLoginAuditPayload({
    portal: 'admin',
    authMethod: 'google_oauth',
    attemptedIdentifier: 'intruder@example.com',
    reason: 'unauthorized_google_account',
    httpStatus: 403,
  });

  assert.equal(googleDenied.actionType, 'UNAUTHORIZED');
  assert.equal(googleDenied.status, 'denied');
  assert.equal(googleDenied.actor.identifier, 'intruder@example.com');

  // Verify Firestore blueprint/rules sanitizer preserves timestamp, identifier, and afterData map cleanly
  const fsDoc = sanitizeActivityLogForFirestore('admin_uid_123', {
    id: 901,
    actorName: rateLimited.actor.name,
    actorIdentifier: rateLimited.actor.identifier,
    actorRole: rateLimited.actor.role,
    actionType: rateLimited.actionType,
    action: rateLimited.action,
    module: rateLimited.module,
    entityType: rateLimited.entityType,
    entityLabel: rateLimited.entityLabel,
    details: rateLimited.details,
    status: rateLimited.status,
    afterData: rateLimited.afterData,
    createdAt: rateLimited.createdAt,
  });

  assert.equal(fsDoc.payload.actionType, 'LOGIN_FAILED');
  assert.equal(fsDoc.payload.actorIdentifier, 'admin');
  assert.equal(fsDoc.payload.occurredAt, rateLimited.createdAt);
  assert.equal(fsDoc.payload.afterData?.reason, 'rate_limited');
  assert.equal(fsDoc.payload.afterData?.attemptedIdentifier, 'admin');
});
