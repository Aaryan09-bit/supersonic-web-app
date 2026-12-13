import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeAuditSnapshot,
  extractClientIp,
  parseDeviceInfo,
  computeAuditDiff,
  buildFormattedJsonDiffLines,
  escapeCsvCell,
  formatAuditLogsCsv,
} from './auditTrail.ts';

describe('auditTrail utilities', () => {
  it('redacts passwords, hashes, and tokens recursively without mutating non-sensitive fields', () => {
    const raw = {
      fullName: 'Aarav Patel',
      password: 'PlainPassword123',
      password_hash: 'scrypt$salt$hash',
      nested: {
        idToken: 'eyJhbGciOi...',
        course: 'ADCA',
        apiKey: 'secret-value',
      },
      binaryBlob: new Uint8Array(2048),
    };

    const sanitized = sanitizeAuditSnapshot(raw) as Record<string, any>;
    assert.equal(sanitized.fullName, 'Aarav Patel');
    assert.equal(sanitized.password, '[REDACTED]');
    assert.equal(sanitized.password_hash, '[REDACTED]');
    assert.equal(sanitized.nested.idToken, '[REDACTED]');
    assert.equal(sanitized.nested.apiKey, '[REDACTED]');
    assert.equal(sanitized.nested.course, 'ADCA');
    assert.equal(sanitized.binaryBlob, '[Binary 2.0 KB]');
  });

  it('extracts clean IPv4 and loopback IP addresses from proxy headers', () => {
    assert.equal(extractClientIp('203.0.113.42, 10.0.0.1', '::1'), '203.0.113.42');
    assert.equal(extractClientIp(undefined, '::ffff:192.168.1.25'), '192.168.1.25');
    assert.equal(extractClientIp(undefined, '::1'), '127.0.0.1');
    assert.equal(extractClientIp('', ''), 'Unknown');
  });

  it('parses browser, OS, and form factor from User-Agent strings', () => {
    assert.equal(
      parseDeviceInfo(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
      ),
      'Chrome on Windows (Desktop)'
    );
    assert.equal(
      parseDeviceInfo(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
      ),
      'Safari on iOS (Mobile)'
    );
    assert.equal(parseDeviceInfo('curl/8.5.0'), 'API Client (curl)');
  });

  it('computes field-by-field before/after diff with modified fields prioritized first', () => {
    const diff = computeAuditDiff(
      { fullName: 'Aarav Patel', course: 'DCA', email: 'old@example.com' },
      { fullName: 'Aarav Patel', course: 'ADCA', mobile: '9876543210' }
    );

    const byField = Object.fromEntries(diff.map((d) => [d.field, d]));
    assert.equal(byField.course.changeType, 'modified');
    assert.equal(byField.course.beforeValue, 'DCA');
    assert.equal(byField.course.afterValue, 'ADCA');
    assert.equal(byField.mobile.changeType, 'added');
    assert.equal(byField.email.changeType, 'removed');
    assert.equal(byField.fullName.changeType, 'unchanged');
    assert.equal(diff[0].changeType, 'modified');
  });

  it('neutralizes CSV formula injection and formats RFC-4180 output', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
    assert.equal(escapeCsvCell('+123456'), "'+123456");
    assert.equal(escapeCsvCell('Hello, "World"'), '"Hello, ""World"""');

    const csv = formatAuditLogsCsv([
      {
        id: 101,
        createdAt: '2026-11-28T10:15:30.000Z',
        actorName: 'Institute Administrator',
        actorIdentifier: 'admin',
        actorRole: 'admin',
        actionType: 'DELETED',
        action: 'Deleted Subject',
        module: 'Subjects',
        entityLabel: 'Old Course',
        details: '=HYPERLINK("http://evil.test")',
        status: 'success',
        ipAddress: '127.0.0.1',
        deviceInfo: 'Chrome on Windows (Desktop)',
        beforeData: { name: 'Old Course' },
        afterData: null,
      },
    ]);
    assert.ok(csv.includes("'=HYPERLINK"));
    assert.ok(csv.includes('DELETED'));
    assert.ok(csv.includes('Subjects'));
  });

  it('builds aligned formatted JSON diff lines highlighting added, removed, and changed keys', () => {
    const diff = buildFormattedJsonDiffLines(
      { name: 'Python Lab', totalLessons: 12, deprecatedFlag: true },
      { name: 'Python & AI Lab', totalLessons: 12, classLevel: 'Advanced' }
    );

    assert.equal(diff.hasAnyData, true);
    assert.equal(diff.changedKeys, 1);
    assert.equal(diff.addedKeys, 1);
    assert.equal(diff.removedKeys, 1);
    assert.equal(diff.unchangedKeys, 1);
    assert.equal(diff.leftLines.length, diff.rightLines.length);

    const changedLeft = diff.leftLines.find((l) => l.keyName === 'name');
    const changedRight = diff.rightLines.find((l) => l.keyName === 'name');
    assert.equal(changedLeft?.status, 'changed');
    assert.equal(changedRight?.status, 'changed');

    const removedLeft = diff.leftLines.find((l) => l.keyName === 'deprecatedFlag');
    const removedRight = diff.rightLines.find((l) => l.keyName === 'deprecatedFlag');
    assert.equal(removedLeft?.status, 'removed');
    assert.equal(removedRight?.status, 'empty');

    const addedLeft = diff.leftLines.find((l) => l.keyName === 'classLevel');
    const addedRight = diff.rightLines.find((l) => l.keyName === 'classLevel');
    assert.equal(addedLeft?.status, 'empty');
    assert.equal(addedRight?.status, 'added');

    const changedOnly = buildFormattedJsonDiffLines(
      { name: 'Python Lab', totalLessons: 12 },
      { name: 'Python & AI Lab', totalLessons: 12 },
      { changedOnly: true }
    );
    assert.equal(
      changedOnly.leftLines.some((l) => l.keyName === 'totalLessons'),
      false
    );
    assert.equal(
      changedOnly.leftLines.some((l) => l.keyName === 'name'),
      true
    );
  });
});
