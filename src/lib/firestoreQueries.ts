import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { UserRole } from '../types';

export type AnnouncementAudience = 'all' | 'teachers' | 'students';

export interface FirestoreCompoundIndexSpec {
  collectionGroup: 'instituteSnapshots' | 'announcements' | 'admins' | 'activityLogs';
  fields: Array<{ fieldPath: string; order: 'ASCENDING' | 'DESCENDING' }>;
  purpose: string;
}

/**
 * Canonical registry of compound Firestore indexes declared in /firestore.indexes.json.
 * Every list query in this module pairs an equality/IN filter with a descending timestamp
 * orderBy and an explicit limit() so Firestore serves it directly from the composite index.
 */
export const FIRESTORE_COMPOUND_INDEXES: readonly FirestoreCompoundIndexSpec[] = [
  {
    collectionGroup: 'instituteSnapshots',
    fields: [
      { fieldPath: 'ownerId', order: 'ASCENDING' },
      { fieldPath: 'syncedAt', order: 'DESCENDING' },
    ],
    purpose: 'Admin cloud backup snapshot history ordered newest-first per owner',
  },
  {
    collectionGroup: 'announcements',
    fields: [
      { fieldPath: 'audience', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ],
    purpose: 'Teacher & Student dashboard announcement feeds filtered by audience',
  },
  {
    collectionGroup: 'announcements',
    fields: [
      { fieldPath: 'authorId', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ],
    purpose: 'Admin authored announcements audit feed ordered newest-first',
  },
  {
    collectionGroup: 'admins',
    fields: [
      { fieldPath: 'role', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ],
    purpose: 'Authorized admin roster ordered by creation date',
  },
  {
    collectionGroup: 'activityLogs',
    fields: [
      { fieldPath: 'ownerId', order: 'ASCENDING' },
      { fieldPath: 'occurredAt', order: 'DESCENDING' },
    ],
    purpose: 'Admin activity audit trail ordered newest-first with date range filtering',
  },
  {
    collectionGroup: 'activityLogs',
    fields: [
      { fieldPath: 'ownerId', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ],
    purpose: 'Admin activity audit trail ordered by server ingestion timestamp',
  },
] as const;

export interface CloudInstituteSnapshot {
  id: string;
  ownerId: string;
  instituteName: string;
  totalStudents: number;
  totalTeachers: number;
  totalQuestions: number;
  totalExams: number;
  averageScore: number;
  syncedAtIso: string | null;
}

export interface CloudAnnouncement {
  id: string;
  authorId: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  createdAtIso: string | null;
}

export interface CloudAdminMember {
  id: string;
  uid: string;
  displayName: string;
  role: 'admin';
  createdAtIso: string | null;
}

export function getAudiencesForPortal(role: UserRole): AnnouncementAudience[] {
  if (role === 'teacher') return ['all', 'teachers'];
  if (role === 'student') return ['all', 'students'];
  return ['all', 'teachers', 'students'];
}

export function clampQueryLimit(requested: number, max = 50): number {
  if (!Number.isFinite(requested) || requested < 1) return 1;
  return Math.min(max, Math.floor(requested));
}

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

/**
 * Compound-indexed query: instituteSnapshots(ownerId ASC, syncedAt DESC)
 * Strictly satisfies firestore.rules: allow list if isAdmin() && resource.data.ownerId == request.auth.uid
 */
export async function fetchRecentInstituteSnapshots(
  ownerId: string,
  maxResults = 5
): Promise<CloudInstituteSnapshot[]> {
  const path = 'instituteSnapshots';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      orderBy('syncedAt', 'desc'),
      limit(clampQueryLimit(maxResults, 25))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || ''),
        instituteName: String(data.instituteName || ''),
        totalStudents: Number(data.totalStudents || 0),
        totalTeachers: Number(data.totalTeachers || 0),
        totalQuestions: Number(data.totalQuestions || 0),
        totalExams: Number(data.totalExams || 0),
        averageScore: Number(data.averageScore || 0),
        syncedAtIso: timestampToIso(data.syncedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Compound-indexed query: announcements(audience ASC, createdAt DESC)
 * Uses `in` filter + descending timestamp + bounded limit to serve Teacher/Student feeds directly from index.
 */
export async function fetchPortalAnnouncements(
  role: UserRole,
  maxResults = 10
): Promise<CloudAnnouncement[]> {
  const path = 'announcements';
  const audiences = getAudiencesForPortal(role);
  try {
    const q = query(
      collection(db, path),
      where('audience', 'in', audiences),
      orderBy('createdAt', 'desc'),
      limit(clampQueryLimit(maxResults, 50))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        authorId: String(data.authorId || ''),
        title: String(data.title || ''),
        body: String(data.body || ''),
        audience: (data.audience as AnnouncementAudience) || 'all',
        createdAtIso: timestampToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Compound-indexed query: announcements(authorId ASC, createdAt DESC)
 */
export async function fetchAuthorAnnouncements(
  authorId: string,
  maxResults = 20
): Promise<CloudAnnouncement[]> {
  const path = 'announcements';
  try {
    const q = query(
      collection(db, path),
      where('authorId', '==', authorId),
      orderBy('createdAt', 'desc'),
      limit(clampQueryLimit(maxResults, 50))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        authorId: String(data.authorId || ''),
        title: String(data.title || ''),
        body: String(data.body || ''),
        audience: (data.audience as AnnouncementAudience) || 'all',
        createdAtIso: timestampToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Compound-indexed query: admins(role ASC, createdAt DESC)
 * Strictly satisfies firestore.rules: allow list if isAdmin() && resource.data.role == 'admin'
 */
export async function fetchAdminRoster(maxResults = 25): Promise<CloudAdminMember[]> {
  const path = 'admins';
  try {
    const q = query(
      collection(db, path),
      where('role', '==', 'admin'),
      orderBy('createdAt', 'desc'),
      limit(clampQueryLimit(maxResults, 50))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        uid: String(data.uid || d.id),
        displayName: String(data.displayName || ''),
        role: 'admin',
        createdAtIso: timestampToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
