import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
) as {
  entities: Record<string, { properties: Record<string, { maxLength?: number; enum?: string[] }>; required?: string[] }>;
  firestore: Record<string, unknown>;
};

test('firestore.rules enforces global default-deny and preserves every blueprint collection', () => {
  assert.match(rulesSource, /rules_version = '2';/);
  assert.match(rulesSource, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  for (const colPath of Object.keys(blueprint.firestore)) {
    const colName = colPath.replace(/^\//, '').split('/')[0];
    assert.ok(
      rulesSource.includes(`match /${colName}/{`),
      `firestore.rules must declare a match block for /${colName}`
    );
  }
});

test('activityLogs rules enforce Dirty Dozen immutability, verified admin, strict keys, and owner-scoped list', () => {
  const activityBlockMatch = rulesSource.match(/match \/activityLogs\/\{logId\}\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(activityBlockMatch, 'activityLogs match block must exist');
  const block = activityBlockMatch[1];

  // Dirty Dozen #1, #2, #3: Verified admin & owner-scoped reads
  assert.match(rulesSource, /request\.auth\.token\.email_verified == true/);
  assert.match(block, /allow get:\s*if isAdmin\(\) && isValidId\(logId\) && resource\.data\.ownerId == request\.auth\.uid;/);
  assert.match(block, /allow list:\s*if isAdmin\(\) && resource\.data\.ownerId == request\.auth\.uid;/);

  // Dirty Dozen #4, #5, #6, #7: Strict create gate with server timestamp & ID validation
  assert.match(block, /allow create:\s*if isSignedIn\(\)\s*&& isValidId\(logId\)\s*&& isValidActivityLog\(incoming\(\)\)\s*&& incoming\(\)\.createdAt == request\.time\s*&& isAdmin\(\);/);

  // Dirty Dozen #11 & #12: Strict immutability (no update or delete)
  assert.match(block, /allow update:\s*if false;/);
  assert.match(block, /allow delete:\s*if false;/);
});

test('isValidActivityLog enforces every required key, maxLength, and enum declared in firebase-blueprint.json', () => {
  const schema = blueprint.entities.ActivityAuditLog;
  assert.ok(schema, 'ActivityAuditLog schema must exist in firebase-blueprint.json');
  const helperMatch = rulesSource.match(/function isValidActivityLog\(data\)\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(helperMatch, 'isValidActivityLog helper must exist');
  const helper = helperMatch[1];

  // Required keys appear in both hasAll and hasOnly (anti-shadow-field)
  for (const key of schema.required || []) {
    assert.ok(helper.includes(`'${key}'`), `isValidActivityLog must validate required key "${key}"`);
  }
  assert.match(helper, /data\.keys\(\)\.hasAll\(/);
  assert.match(helper, /data\.keys\(\)\.hasOnly\(/);
  assert.match(helper, /data\.ownerId == request\.auth\.uid/);

  // Every maxLength constraint from blueprint is synchronized verbatim
  for (const [prop, def] of Object.entries(schema.properties)) {
    if (typeof def.maxLength === 'number' && prop !== 'ownerId') {
      assert.ok(
        helper.includes(`data.${prop}.size() <= ${def.maxLength}`),
        `isValidActivityLog must enforce data.${prop}.size() <= ${def.maxLength}`
      );
    }
    if (Array.isArray(def.enum)) {
      for (const val of def.enum) {
        assert.ok(helper.includes(`'${val}'`), `isValidActivityLog must allow enum "${val}" for ${prop}`);
      }
    }
  }
});
