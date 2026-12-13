import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

interface FirestoreIndexFile {
  indexes: Array<{
    collectionGroup: string;
    queryScope: string;
    fields: Array<{ fieldPath: string; order: string }>;
  }>;
  fieldOverrides: unknown[];
}

test('firestore.indexes.json defines all required compound indexes matching blueprint collections', () => {
  const indexPath = path.resolve(process.cwd(), 'firestore.indexes.json');
  const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

  const indexConfig = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as FirestoreIndexFile;
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    firestore: Record<string, unknown>;
  };

  const blueprintCollections = new Set(
    Object.keys(blueprint.firestore).map((p) => p.replace(/^\//, '').split('/')[0])
  );

  assert.ok(Array.isArray(indexConfig.indexes));
  assert.ok(indexConfig.indexes.length >= 4);

  for (const idx of indexConfig.indexes) {
    assert.ok(
      blueprintCollections.has(idx.collectionGroup),
      `Index collectionGroup "${idx.collectionGroup}" must exist in firebase-blueprint.json`
    );
    assert.equal(idx.queryScope, 'COLLECTION');
    assert.ok(idx.fields.length >= 2, 'Compound index must define at least 2 fields');
  }

  const signatures = indexConfig.indexes.map(
    (i) => `${i.collectionGroup}:${i.fields.map((f) => `${f.fieldPath}:${f.order}`).join(',')}`
  );
  assert.ok(signatures.includes('instituteSnapshots:ownerId:ASCENDING,syncedAt:DESCENDING'));
  assert.ok(signatures.includes('announcements:audience:ASCENDING,createdAt:DESCENDING'));
  assert.ok(signatures.includes('announcements:authorId:ASCENDING,createdAt:DESCENDING'));
  assert.ok(signatures.includes('admins:role:ASCENDING,createdAt:DESCENDING'));
  assert.ok(signatures.includes('activityLogs:ownerId:ASCENDING,occurredAt:DESCENDING'));
  assert.ok(signatures.includes('activityLogs:ownerId:ASCENDING,createdAt:DESCENDING'));
});
