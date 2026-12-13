import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { ActivityLogRecord } from '../types';
import {
  coerceActionType,
  coerceActorRole,
  coerceAuditStatus,
  sanitizeActivityLogForFirestore,
  type FirestoreActivityLogDoc,
} from '../utils/firestoreAuditHelpers';

const COLLECTION_PATH = 'activityLogs';

function timestampToIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    try {
      return (value as Timestamp).toDate().toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

function mapSnapshotDoc(d: QueryDocumentSnapshot): FirestoreActivityLogDoc {
  const data = d.data();
  const createdAtIso = timestampToIso(data.createdAt);
  const occurredAt =
    typeof data.occurredAt === 'string' && data.occurredAt.trim()
      ? data.occurredAt
      : createdAtIso || new Date().toISOString();

  return {
    id: d.id,
    ownerId: String(data.ownerId || ''),
    sourceLogId: String(data.sourceLogId || d.id),
    actorName: String(data.actorName || 'System'),
    actorIdentifier: String(data.actorIdentifier || ''),
    actorRole: coerceActorRole(data.actorRole),
    actionType: coerceActionType(data.actionType),
    action: String(data.action || 'Activity Recorded'),
    module: String(data.module || 'System'),
    entityType: String(data.entityType || ''),
    entityLabel: String(data.entityLabel || ''),
    details: String(data.details || ''),
    status: coerceAuditStatus(data.status),
    ipAddress: String(data.ipAddress || 'Unknown'),
    deviceInfo: String(data.deviceInfo || 'Unknown Device'),
    occurredAt,
    beforeData:
      data.beforeData && typeof data.beforeData === 'object' && !Array.isArray(data.beforeData)
        ? (data.beforeData as Record<string, unknown>)
        : null,
    afterData:
      data.afterData && typeof data.afterData === 'object' && !Array.isArray(data.afterData)
        ? (data.afterData as Record<string, unknown>)
        : null,
    createdAtIso,
  };
}

function isMissingIndexError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err);
  return code === 'failed-precondition' || /requires an index/i.test(msg);
}

function buildIndexedQuery(
  ownerId: string,
  fromDate: string,
  toDate: string,
  maxDocs: number
) {
  const constraints: QueryConstraint[] = [where('ownerId', '==', ownerId)];
  if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
    constraints.push(where('occurredAt', '>=', `${fromDate}T00:00:00.000Z`));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    constraints.push(where('occurredAt', '<=', `${toDate}T23:59:59.999Z`));
  }
  constraints.push(orderBy('occurredAt', 'desc'));
  constraints.push(limit(Math.max(10, Math.min(500, maxDocs))));
  return query(collection(db, COLLECTION_PATH), ...constraints);
}

function buildFallbackQuery(ownerId: string, maxDocs: number) {
  return query(
    collection(db, COLLECTION_PATH),
    where('ownerId', '==', ownerId),
    limit(Math.max(10, Math.min(500, maxDocs)))
  );
}

function sortNewestFirst(rows: FirestoreActivityLogDoc[]): FirestoreActivityLogDoc[] {
  return [...rows].sort((a, b) =>
    (b.occurredAt || b.createdAtIso || '').localeCompare(a.occurredAt || a.createdAtIso || '')
  );
}

/**
 * Real-time Firestore listener for /activityLogs scoped strictly to the authenticated Admin's ownerId.
 * Falls back gracefully to single-field index query if composite index is still provisioning,
 * while surfacing permission or network failures via handleFirestoreError.
 */
export function subscribeFirestoreActivityLogs(
  ownerId: string,
  options: {
    fromDate?: string;
    toDate?: string;
    maxDocs?: number;
  },
  onData: (rows: FirestoreActivityLogDoc[], hasMore: boolean) => void,
  onFatalError: (err: Error) => void
): Unsubscribe {
  const fromDate = options.fromDate || '';
  const toDate = options.toDate || '';
  const maxDocs = Math.max(10, Math.min(500, options.maxDocs || 200));

  let activeUnsub: Unsubscribe | null = null;
  let cancelled = false;

  const attachFallback = () => {
    if (cancelled) return;
    const fallbackQ = buildFallbackQuery(ownerId, maxDocs);
    activeUnsub = onSnapshot(
      fallbackQ,
      (snap) => {
        if (cancelled) return;
        const rows = sortNewestFirst(snap.docs.map(mapSnapshotDoc));
        onData(rows, snap.docs.length >= maxDocs);
      },
      (err) => {
        if (cancelled) return;
        try {
          handleFirestoreError(err, OperationType.LIST, COLLECTION_PATH);
        } catch (wrapped) {
          onFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
  };

  const indexedQ = buildIndexedQuery(ownerId, fromDate, toDate, maxDocs);
  activeUnsub = onSnapshot(
    indexedQ,
    (snap) => {
      if (cancelled) return;
      const rows = snap.docs.map(mapSnapshotDoc);
      onData(rows, snap.docs.length >= maxDocs);
    },
    (err) => {
      if (cancelled) return;
      if (isMissingIndexError(err)) {
        attachFallback();
        return;
      }
      try {
        handleFirestoreError(err, OperationType.LIST, COLLECTION_PATH);
      } catch (wrapped) {
        onFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  return () => {
    cancelled = true;
    activeUnsub?.();
  };
}

/**
 * One-shot fetch of Firestore activity logs for explicit refresh or export.
 */
export async function fetchFirestoreActivityLogs(
  ownerId: string,
  options: { fromDate?: string; toDate?: string; maxDocs?: number } = {}
): Promise<FirestoreActivityLogDoc[]> {
  const fromDate = options.fromDate || '';
  const toDate = options.toDate || '';
  const maxDocs = Math.max(10, Math.min(500, options.maxDocs || 250));

  try {
    const snap = await getDocs(buildIndexedQuery(ownerId, fromDate, toDate, maxDocs));
    return snap.docs.map(mapSnapshotDoc);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        const fallbackSnap = await getDocs(buildFallbackQuery(ownerId, maxDocs));
        return sortNewestFirst(fallbackSnap.docs.map(mapSnapshotDoc));
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, COLLECTION_PATH);
      }
    }
    handleFirestoreError(err, OperationType.LIST, COLLECTION_PATH);
  }
}

/**
 * Writes a single immutable audit record to Firestore /activityLogs.
 */
export async function writeFirestoreActivityLog(
  ownerId: string,
  entry: Partial<ActivityLogRecord> & { sourceLogId?: string }
): Promise<string> {
  const { docId, payload } = sanitizeActivityLogForFirestore(ownerId, entry);
  const path = `${COLLECTION_PATH}/${docId}`;
  try {
    await setDoc(doc(db, COLLECTION_PATH, docId), {
      ...payload,
      createdAt: serverTimestamp(),
    });
    return docId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

/**
 * Idempotently syncs server audit records into Firestore /activityLogs.
 * Skips already-existing document IDs so immutable security rules (allow update: if false)
 * are strictly respected.
 */
export async function syncServerLogsToFirestore(
  ownerId: string,
  serverLogs: ActivityLogRecord[],
  existingDocIds: ReadonlySet<string>
): Promise<{ syncedCount: number; skippedCount: number }> {
  const toCreate: Array<{ docId: string; payload: ReturnType<typeof sanitizeActivityLogForFirestore>['payload'] }> = [];
  let skippedCount = 0;

  for (const row of serverLogs) {
    const sanitized = sanitizeActivityLogForFirestore(ownerId, {
      ...row,
      sourceLogId: `sql_${row.id}`,
    });
    if (existingDocIds.has(sanitized.docId)) {
      skippedCount++;
      continue;
    }
    toCreate.push(sanitized);
  }

  if (toCreate.length === 0) {
    return { syncedCount: 0, skippedCount };
  }

  // Firestore writeBatch supports up to 500 ops; chunk safely at 200
  const CHUNK_SIZE = 200;
  let syncedCount = 0;
  for (let i = 0; i < toCreate.length; i += CHUNK_SIZE) {
    const chunk = toCreate.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.set(doc(db, COLLECTION_PATH, item.docId), {
        ...item.payload,
        createdAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
      syncedCount += chunk.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, COLLECTION_PATH);
    }
  }

  return { syncedCount, skippedCount };
}
