import type { ActivityLogRecord } from '../types';
import { sanitizeAuditSnapshot } from './auditTrail.ts';

export type FirestoreActorRole = 'admin' | 'teacher' | 'student' | 'anonymous';
export type FirestoreAuditStatus = 'success' | 'failed' | 'denied';
export type FirestoreActionType =
  | 'ADDED'
  | 'EDITED'
  | 'UPDATED'
  | 'DELETED'
  | 'RESTORED'
  | 'PUBLISHED'
  | 'UPLOADED'
  | 'SUBMITTED'
  | 'LOGIN'
  | 'LOGIN_FAILED'
  | 'UNAUTHORIZED'
  | 'RESET';

/**
 * Exact validation constants synchronized verbatim with firebase-blueprint.json
 * and firestore.rules (isValidActivityLog).
 */
export const FIRESTORE_AUDIT_LIMITS = {
  ownerId: 128,
  sourceLogId: 64,
  actorName: 120,
  actorIdentifier: 120,
  action: 160,
  module: 80,
  entityType: 80,
  entityLabel: 200,
  details: 1000,
  ipAddress: 64,
  deviceInfo: 160,
  occurredAt: 40,
} as const;

export const FIRESTORE_AUDIT_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const VALID_ACTOR_ROLES: readonly FirestoreActorRole[] = [
  'admin',
  'teacher',
  'student',
  'anonymous',
] as const;

export const VALID_ACTION_TYPES: readonly FirestoreActionType[] = [
  'ADDED',
  'EDITED',
  'UPDATED',
  'DELETED',
  'RESTORED',
  'PUBLISHED',
  'UPLOADED',
  'SUBMITTED',
  'LOGIN',
  'LOGIN_FAILED',
  'UNAUTHORIZED',
  'RESET',
] as const;

export const VALID_AUDIT_STATUSES: readonly FirestoreAuditStatus[] = [
  'success',
  'failed',
  'denied',
] as const;

export interface FirestoreActivityLogDoc {
  id: string;
  ownerId: string;
  sourceLogId: string;
  actorName: string;
  actorIdentifier: string;
  actorRole: FirestoreActorRole;
  actionType: FirestoreActionType;
  action: string;
  module: string;
  entityType: string;
  entityLabel: string;
  details: string;
  status: FirestoreAuditStatus;
  ipAddress: string;
  deviceInfo: string;
  occurredAt: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  createdAtIso: string | null;
}

export interface SanitizedFirestoreActivityPayload {
  ownerId: string;
  sourceLogId: string;
  actorName: string;
  actorIdentifier: string;
  actorRole: FirestoreActorRole;
  actionType: FirestoreActionType;
  action: string;
  module: string;
  entityType: string;
  entityLabel: string;
  details: string;
  status: FirestoreAuditStatus;
  ipAddress: string;
  deviceInfo: string;
  occurredAt: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const raw = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  const text = raw.length > 0 ? raw : fallback;
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

export function buildFirestoreAuditDocId(rawId: string | number): string {
  const cleaned = String(rawId)
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = cleaned || `log_${Date.now()}`;
  return base.slice(0, FIRESTORE_AUDIT_LIMITS.sourceLogId);
}

export function coerceActorRole(role: unknown): FirestoreActorRole {
  const lower = String(role || '').toLowerCase();
  if ((VALID_ACTOR_ROLES as readonly string[]).includes(lower)) {
    return lower as FirestoreActorRole;
  }
  return 'anonymous';
}

export function coerceActionType(actionType: unknown): FirestoreActionType {
  const upper = String(actionType || '').toUpperCase();
  if ((VALID_ACTION_TYPES as readonly string[]).includes(upper)) {
    return upper as FirestoreActionType;
  }
  return 'UPDATED';
}

export function coerceAuditStatus(status: unknown): FirestoreAuditStatus {
  const lower = String(status || '').toLowerCase();
  if ((VALID_AUDIT_STATUSES as readonly string[]).includes(lower)) {
    return lower as FirestoreAuditStatus;
  }
  return 'success';
}

export function normalizeIsoTimestamp(value: unknown): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, FIRESTORE_AUDIT_LIMITS.occurredAt);
    }
  }
  return new Date().toISOString().slice(0, FIRESTORE_AUDIT_LIMITS.occurredAt);
}

function sanitizeFirestoreValue(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') return val.length > 400 ? `${val.slice(0, 400)}...` : val;
  if (depth >= 2) return String(val).slice(0, 200);
  if (Array.isArray(val)) {
    return val.slice(0, 20).map((item) => sanitizeFirestoreValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 20)) {
      if (v !== undefined) {
        out[k.slice(0, 64)] = sanitizeFirestoreValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(val).slice(0, 200);
}

/**
 * Sanitizes and bounds an audit snapshot into a native Firestore Map (max 40 keys)
 * matching isValidAuditSnapshotMap in firestore.rules.
 */
export function sanitizeFirestoreSnapshotMap(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const redacted = sanitizeAuditSnapshot(raw) as Record<string, unknown> | null;
  if (!redacted || typeof redacted !== 'object' || Array.isArray(redacted)) return null;
  const entries = Object.entries(redacted).filter(([, v]) => v !== undefined).slice(0, 40);
  if (entries.length === 0) return null;
  const result: Record<string, unknown> = {};
  for (const [key, val] of entries) {
    result[key.slice(0, 64)] = sanitizeFirestoreValue(val, 0);
  }
  return result;
}

/**
 * Programmatically guarantees that outgoing Firestore activityLogs mutations
 * conform to every key, maxLength, enum, and regex rule in firebase-blueprint.json.
 */
export function sanitizeActivityLogForFirestore(
  ownerId: string,
  input: Partial<ActivityLogRecord> & { sourceLogId?: string }
): { docId: string; payload: SanitizedFirestoreActivityPayload } {
  const safeOwnerId = buildFirestoreAuditDocId(ownerId).slice(0, FIRESTORE_AUDIT_LIMITS.ownerId);
  if (!FIRESTORE_AUDIT_ID_PATTERN.test(safeOwnerId)) {
    throw new Error('Invalid Firebase owner UID for activity audit log.');
  }

  const rawSourceId =
    input.sourceLogId || (input.id != null ? `sql_${input.id}` : `cloud_${Date.now()}`);
  const docId = buildFirestoreAuditDocId(rawSourceId);

  const payload: SanitizedFirestoreActivityPayload = {
    ownerId: safeOwnerId,
    sourceLogId: docId,
    actorName: clampString(input.actorName, FIRESTORE_AUDIT_LIMITS.actorName, 'System'),
    actorIdentifier: clampString(input.actorIdentifier, FIRESTORE_AUDIT_LIMITS.actorIdentifier, ''),
    actorRole: coerceActorRole(input.actorRole),
    actionType: coerceActionType(input.actionType),
    action: clampString(input.action, FIRESTORE_AUDIT_LIMITS.action, 'Activity Recorded'),
    module: clampString(input.module, FIRESTORE_AUDIT_LIMITS.module, 'System'),
    entityType: clampString(input.entityType, FIRESTORE_AUDIT_LIMITS.entityType, ''),
    entityLabel: clampString(input.entityLabel, FIRESTORE_AUDIT_LIMITS.entityLabel, ''),
    details: clampString(input.details, FIRESTORE_AUDIT_LIMITS.details, ''),
    status: coerceAuditStatus(input.status),
    ipAddress: clampString(input.ipAddress, FIRESTORE_AUDIT_LIMITS.ipAddress, 'Unknown'),
    deviceInfo: clampString(input.deviceInfo, FIRESTORE_AUDIT_LIMITS.deviceInfo, 'Unknown Device'),
    occurredAt: normalizeIsoTimestamp(input.createdAt),
    beforeData: sanitizeFirestoreSnapshotMap(input.beforeData),
    afterData: sanitizeFirestoreSnapshotMap(input.afterData),
  };

  return { docId, payload };
}

export interface FirestoreLogFilterParams {
  search: string;
  fromDate: string; // YYYY-MM-DD or ''
  toDate: string; // YYYY-MM-DD or ''
  role: string; // 'all' | FirestoreActorRole
  actionType: string; // 'all' | FirestoreActionType
  module: string; // 'all' | string
  page: number;
  pageSize: number;
  todayIso?: string;
}

export interface PaginatedFirestoreLogsResult {
  items: FirestoreActivityLogDoc[];
  filteredAll: FirestoreActivityLogDoc[];
  totalLoaded: number;
  totalFiltered: number;
  page: number;
  pageSize: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  availableModules: string[];
  stats: {
    totalCount: number;
    todayCount: number;
    deletedCount: number;
    securityAlertsCount: number;
  };
}

/**
 * Pure search, date-range filtering, multi-facet filtering, and table pagination
 * for Firestore activity audit logs.
 */
export function filterAndPaginateFirestoreLogs(
  logs: readonly FirestoreActivityLogDoc[],
  params: FirestoreLogFilterParams
): PaginatedFirestoreLogsResult {
  const todayIso = params.todayIso || new Date().toISOString().slice(0, 10);
  const queryText = params.search.trim().toLowerCase();
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(params.fromDate) ? params.fromDate : '';
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(params.toDate) ? params.toDate : '';

  const moduleSet = new Set<string>();
  let todayCount = 0;
  let deletedCount = 0;
  let securityAlertsCount = 0;

  for (const log of logs) {
    if (log.module) moduleSet.add(log.module);
    const datePart = (log.occurredAt || log.createdAtIso || '').slice(0, 10);
    if (datePart === todayIso) todayCount++;
    if (log.actionType === 'DELETED') deletedCount++;
    if (
      log.actionType === 'LOGIN_FAILED' ||
      log.actionType === 'UNAUTHORIZED' ||
      log.status === 'failed' ||
      log.status === 'denied'
    ) {
      securityAlertsCount++;
    }
  }

  const filteredAll = logs.filter((log) => {
    if (params.role && params.role !== 'all' && log.actorRole !== params.role) {
      return false;
    }
    if (params.actionType && params.actionType !== 'all' && log.actionType !== params.actionType) {
      return false;
    }
    if (params.module && params.module !== 'all' && log.module !== params.module) {
      return false;
    }

    const datePart = (log.occurredAt || log.createdAtIso || '').slice(0, 10);
    if (fromDate && (!datePart || datePart < fromDate)) {
      return false;
    }
    if (toDate && (!datePart || datePart > toDate)) {
      return false;
    }

    if (queryText) {
      const haystack = [
        log.id,
        log.sourceLogId,
        log.actorName,
        log.actorIdentifier,
        log.actorRole,
        log.actionType,
        log.action,
        log.module,
        log.entityType,
        log.entityLabel,
        log.details,
        log.ipAddress,
        log.deviceInfo,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(queryText)) {
        return false;
      }
    }

    return true;
  });

  const safePageSize = Math.max(1, Math.min(100, Math.floor(params.pageSize || 10)));
  const totalFiltered = filteredAll.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / safePageSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.floor(params.page || 1)));
  const sliceStart = (safePage - 1) * safePageSize;
  const items = filteredAll.slice(sliceStart, sliceStart + safePageSize);

  return {
    items,
    filteredAll,
    totalLoaded: logs.length,
    totalFiltered,
    page: safePage,
    pageSize: safePageSize,
    totalPages,
    startIndex: totalFiltered === 0 ? 0 : sliceStart + 1,
    endIndex: totalFiltered === 0 ? 0 : sliceStart + items.length,
    availableModules: Array.from(moduleSet).sort((a, b) => a.localeCompare(b)),
    stats: {
      totalCount: logs.length,
      todayCount,
      deletedCount,
      securityAlertsCount,
    },
  };
}
