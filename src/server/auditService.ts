import type { Request } from 'express';
import { sqlite, runWithDbRetry, getPrimarySuperAdminId } from './db.ts';
import { appCache } from './cache.ts';
import {
  extractClientIp,
  parseDeviceInfo,
  sanitizeAuditSnapshot,
  type AuditActionType,
  type AuditStatus,
} from '../utils/auditTrail.ts';

export type RestorableEntityType =
  | 'student'
  | 'teacher'
  | 'subject'
  | 'question'
  | 'examination'
  | 'branding_asset';

export interface AuditActorOverride {
  userId?: number | null;
  name?: string;
  identifier?: string;
  role?: string;
}

export interface RecordAuditParams {
  req?: Request;
  adminId?: number | null;
  actor?: AuditActorOverride;
  actionType: AuditActionType;
  action: string;
  module: string;
  details: string;
  entityType?: string | null;
  entityId?: string | number | null;
  entityLabel?: string | null;
  beforeData?: unknown;
  afterData?: unknown;
  status?: AuditStatus;
  restoreSnapshotId?: number | null;
  createdAt?: string;
}

export interface ArchiveDeletionParams {
  req?: Request;
  adminId?: number | null;
  actor?: AuditActorOverride;
  entityType: RestorableEntityType;
  entityId: string | number;
  entityLabel: string;
  module: string;
  action: string;
  details: string;
  beforeData: unknown;
  restorePayload: Record<string, unknown>;
}

const insertAuditStmt = sqlite.prepare(
  `INSERT INTO activity_logs (
     admin_id, actor_user_id, actor_name, actor_identifier, actor_role,
     action_type, action, module,
     entity_type, entity_id, entity_label,
     details, before_data_json, after_data_json,
     ip_address, device_info, status, restore_snapshot_id, created_at
   )
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);

const insertSnapshotStmt = sqlite.prepare(
  `INSERT INTO deleted_record_snapshots (
     admin_id, entity_type, entity_id, entity_label, snapshot_json,
     deleted_by_user_id, deleted_by_name, deleted_by_role, deleted_at
   )
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
);

export function extractRequestMeta(req?: Request): {
  ipAddress: string;
  deviceInfo: string;
} {
  if (!req) {
    return { ipAddress: 'System', deviceInfo: 'Server Process' };
  }
  const forwarded = req.headers['x-forwarded-for'];
  const remote = req.ip || req.socket?.remoteAddress || '';
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  return {
    ipAddress: extractClientIp(forwarded, remote),
    deviceInfo: parseDeviceInfo(ua),
  };
}

export function resolveActorDetails(
  req?: Request,
  override?: AuditActorOverride
): {
  userId: number | null;
  name: string;
  identifier: string;
  role: string;
} {
  const session = (req as any)?.session as
    | { userId?: number; role?: string; username?: string }
    | undefined;
  const userId =
    override?.userId !== undefined
      ? override.userId
      : session?.userId ?? null;

  if (userId !== null && Number.isInteger(userId) && userId > 0) {
    const row = sqlite
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.role,
                s.student_code, t.teacher_code, aa.admin_code
         FROM users u
         LEFT JOIN students s ON s.user_id = u.id
         LEFT JOIN teachers t ON t.user_id = u.id
         LEFT JOIN admin_accounts aa ON aa.user_id = u.id
         WHERE u.id = ?
         LIMIT 1`
      )
      .get(userId) as
      | {
          id: number;
          username: string;
          full_name: string;
          role: string;
          student_code: string | null;
          teacher_code: string | null;
          admin_code: string | null;
        }
      | undefined;

    if (row) {
      const code = row.admin_code || row.student_code || row.teacher_code || row.username;
      return {
        userId: row.id,
        name: override?.name || row.full_name || row.username,
        identifier: override?.identifier || code || `USR-${row.id}`,
        role: override?.role || row.role,
      };
    }
  }

  return {
    userId: null,
    name: override?.name || (session?.username ? session.username : 'Anonymous Visitor'),
    identifier: override?.identifier || session?.username || 'unauthenticated',
    role: override?.role || session?.role || 'anonymous',
  };
}

function resolveAuditAdminId(
  req: Request | undefined,
  actor: { userId: number | null; role: string },
  explicitAdminId?: number | null
): number | null {
  if (explicitAdminId && Number.isInteger(explicitAdminId) && explicitAdminId > 0) {
    return explicitAdminId;
  }

  const reqWorkspaceId = (req as any)?.workspaceAdminId;
  if (reqWorkspaceId && Number.isInteger(reqWorkspaceId) && reqWorkspaceId > 0) {
    return reqWorkspaceId;
  }

  if (actor.userId && Number.isInteger(actor.userId) && actor.userId > 0) {
    if (actor.role === 'admin') {
      return actor.userId;
    }
    if (actor.role === 'student') {
      const row = sqlite
        .prepare(`SELECT admin_id FROM students WHERE user_id = ? LIMIT 1`)
        .get(actor.userId) as { admin_id: number | null } | undefined;
      if (row?.admin_id) return row.admin_id;
    }
    if (actor.role === 'teacher') {
      const row = sqlite
        .prepare(`SELECT admin_id FROM teachers WHERE user_id = ? LIMIT 1`)
        .get(actor.userId) as { admin_id: number | null } | undefined;
      if (row?.admin_id) return row.admin_id;
    }
  }

  return null;
}

function safeJsonSerialize(data: unknown): string | null {
  if (data === undefined || data === null) return null;
  try {
    const sanitized = sanitizeAuditSnapshot(data);
    return JSON.stringify(sanitized);
  } catch {
    return null;
  }
}

/**
 * Records an immutable, server-verified, workspace-tagged audit trail event synchronously in SQLite.
 */
export function recordAuditEvent(params: RecordAuditParams): number | null {
  try {
    const actor = resolveActorDetails(params.req, params.actor);
    const adminId = resolveAuditAdminId(params.req, actor, params.adminId);
    const meta = extractRequestMeta(params.req);
    const createdAt = params.createdAt || new Date().toISOString();
    const beforeJson = safeJsonSerialize(params.beforeData);
    const afterJson = safeJsonSerialize(params.afterData);

    const res = runWithDbRetry(() =>
      insertAuditStmt.run(
        adminId,
        actor.userId,
        actor.name,
        actor.identifier,
        actor.role,
        params.actionType,
        params.action,
        params.module,
        params.entityType ?? null,
        params.entityId !== undefined && params.entityId !== null
          ? String(params.entityId)
          : null,
        params.entityLabel ?? null,
        params.details,
        beforeJson,
        afterJson,
        meta.ipAddress,
        meta.deviceInfo,
        params.status || 'success',
        params.restoreSnapshotId ?? null,
        createdAt
      )
    );
    return Number(res.lastInsertRowid);
  } catch (err) {
    console.error('[Audit] Failed to record audit event:', err);
    return null;
  }
}

/**
 * Captures a complete recoverable snapshot of a deleted record and appends an
 * immutable DELETED audit trail entry referencing it.
 */
export function archiveAndLogDeletion(params: ArchiveDeletionParams): {
  snapshotId: number | null;
  logId: number | null;
} {
  try {
    const actor = resolveActorDetails(params.req, params.actor);
    const adminId = resolveAuditAdminId(params.req, actor, params.adminId);
    const nowIso = new Date().toISOString();

    const snapRes = runWithDbRetry(() =>
      insertSnapshotStmt.run(
        adminId,
        params.entityType,
        String(params.entityId),
        params.entityLabel,
        JSON.stringify(params.restorePayload),
        actor.userId,
        actor.name,
        actor.role,
        nowIso
      )
    );
    const snapshotId = Number(snapRes.lastInsertRowid);

    const logId = recordAuditEvent({
      req: params.req,
      adminId,
      actor: {
        userId: actor.userId,
        name: actor.name,
        identifier: actor.identifier,
        role: actor.role,
      },
      actionType: 'DELETED',
      action: params.action,
      module: params.module,
      entityType: params.entityType,
      entityId: String(params.entityId),
      entityLabel: params.entityLabel,
      details: params.details,
      beforeData: params.beforeData,
      afterData: null,
      status: 'success',
      restoreSnapshotId: snapshotId,
    });

    return { snapshotId, logId };
  } catch (err) {
    console.error('[Audit] Failed to archive deleted record:', err);
    return { snapshotId: null, logId: null };
  }
}

function invalidateAllDomainCaches() {
  appCache.invalidatePrefix('admin:');
  appCache.invalidatePrefix('teacher:');
  appCache.invalidatePrefix('student:');
  appCache.invalidatePrefix('subjects:');
  appCache.invalidatePrefix('exam:bundle:');
  appCache.invalidatePrefix('branding:config:');
  appCache.invalidate('branding:config');
}

function makeUniqueValue(
  table: string,
  column: string,
  desired: string,
  scopedAdminId?: number
): string {
  const check =
    scopedAdminId && table === 'subjects'
      ? sqlite.prepare(
          `SELECT 1 FROM subjects WHERE admin_id = ? AND ${column} = ? COLLATE NOCASE LIMIT 1`
        )
      : sqlite.prepare(
          `SELECT 1 FROM ${table} WHERE ${column} = ? COLLATE NOCASE LIMIT 1`
        );
  const exists = (val: string) =>
    scopedAdminId && table === 'subjects' ? check.get(scopedAdminId, val) : check.get(val);

  if (!exists(desired)) return desired;
  for (let i = 1; i <= 50; i++) {
    const candidate = `${desired}-R${i}`;
    if (!exists(candidate)) return candidate;
  }
  return `${desired}-R${Date.now().toString().slice(-4)}`;
}

export interface RestoreResult {
  success: boolean;
  entityType: RestorableEntityType;
  restoredId: string;
  label: string;
  message: string;
}

/**
 * Atomically restores a previously archived deleted record into its owning Admin's workspace.
 */
export function restoreDeletedRecord(
  snapshotId: number,
  req: Request
): RestoreResult {
  const snap = sqlite
    .prepare(`SELECT * FROM deleted_record_snapshots WHERE id = ?`)
    .get(snapshotId) as
    | {
        id: number;
        admin_id: number | null;
        entity_type: RestorableEntityType;
        entity_id: string;
        entity_label: string;
        snapshot_json: string;
        deleted_by_name: string;
        deleted_at: string;
        restored_at: string | null;
      }
    | undefined;

  if (!snap) {
    throw Object.assign(new Error('Deleted record snapshot not found.'), {
      statusCode: 404,
    });
  }

  if (snap.restored_at) {
    throw Object.assign(
      new Error('This deleted record has already been restored.'),
      { statusCode: 409 }
    );
  }

  const payload = JSON.parse(snap.snapshot_json || '{}') as Record<string, any>;
  const actor = resolveActorDetails(req);
  const nowIso = new Date().toISOString();
  const targetAdminId =
    snap.admin_id ||
    (req as any)?.workspaceAdminId ||
    actor.userId ||
    getPrimarySuperAdminId();

  let restoredId = '';
  let restoredLabel = snap.entity_label;
  let afterSummary: Record<string, unknown> = {};

  const tx = sqlite.transaction(() => {
    if (snap.entity_type === 'student') {
      const u = payload.user;
      const s = payload.student;
      if (!u || !s) {
        throw Object.assign(new Error('Incomplete student recovery snapshot.'), {
          statusCode: 422,
        });
      }
      const finalUsername = makeUniqueValue('users', 'username', String(u.username));
      const finalCode = makeUniqueValue(
        'students',
        'student_code',
        String(s.student_code)
      );

      const uRes = sqlite
        .prepare(
          `INSERT INTO users (username, password_hash, role, full_name, email, mobile, is_active, created_at)
           VALUES (?, ?, 'student', ?, ?, ?, ?, ?)`
        )
        .run(
          finalUsername,
          u.password_hash,
          u.full_name,
          u.email || '',
          u.mobile || '',
          u.is_active ?? 1,
          u.created_at || nowIso
        );
      const newUserId = Number(uRes.lastInsertRowid);

      const sRes = sqlite
        .prepare(
          `INSERT INTO students (user_id, student_code, course, created_by, admin_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          newUserId,
          finalCode,
          s.course || 'DCA',
          targetAdminId,
          targetAdminId,
          s.created_at || nowIso
        );
      const newStudentId = Number(sRes.lastInsertRowid);

      if (payload.teacherId) {
        const teacherExists = sqlite
          .prepare(`SELECT 1 FROM teachers WHERE id = ? AND admin_id = ?`)
          .get(payload.teacherId, targetAdminId);
        if (teacherExists) {
          sqlite
            .prepare(
              `INSERT OR IGNORE INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
            )
            .run(payload.teacherId, newStudentId);
        }
      }

      if (Array.isArray(payload.examAssignmentIds)) {
        const insEA = sqlite.prepare(
          `INSERT OR IGNORE INTO examination_assignments (examination_id, student_id) VALUES (?, ?)`
        );
        for (const exId of payload.examAssignmentIds) {
          const exExists = sqlite
            .prepare(`SELECT 1 FROM examinations WHERE id = ? AND admin_id = ?`)
            .get(exId, targetAdminId);
          if (exExists) insEA.run(exId, newStudentId);
        }
      }

      restoredId = String(newStudentId);
      restoredLabel = `${u.full_name} (${finalCode})`;
      afterSummary = {
        studentId: newStudentId,
        studentCode: finalCode,
        username: finalUsername,
        fullName: u.full_name,
        course: s.course,
        email: u.email || '',
        mobile: u.mobile || '',
        isActive: Boolean(u.is_active ?? 1),
      };
    } else if (snap.entity_type === 'teacher') {
      const u = payload.user;
      const t = payload.teacher;
      if (!u || !t) {
        throw Object.assign(new Error('Incomplete teacher recovery snapshot.'), {
          statusCode: 422,
        });
      }
      const finalUsername = makeUniqueValue('users', 'username', String(u.username));
      const finalCode = makeUniqueValue(
        'teachers',
        'teacher_code',
        String(t.teacher_code)
      );

      const uRes = sqlite
        .prepare(
          `INSERT INTO users (username, password_hash, role, full_name, email, mobile, is_active, created_at)
           VALUES (?, ?, 'teacher', ?, ?, ?, ?, ?)`
        )
        .run(
          finalUsername,
          u.password_hash,
          u.full_name,
          u.email || '',
          u.mobile || '',
          u.is_active ?? 1,
          u.created_at || nowIso
        );
      const newUserId = Number(uRes.lastInsertRowid);

      const tRes = sqlite
        .prepare(
          `INSERT INTO teachers (user_id, teacher_code, department, created_by, admin_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          newUserId,
          finalCode,
          t.department || 'Computer Science',
          targetAdminId,
          targetAdminId,
          t.created_at || nowIso
        );
      const newTeacherId = Number(tRes.lastInsertRowid);

      if (Array.isArray(payload.assignedStudentIds)) {
        const insStu = sqlite.prepare(
          `INSERT OR IGNORE INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
        );
        for (const sId of payload.assignedStudentIds) {
          const exists = sqlite
            .prepare(`SELECT 1 FROM students WHERE id = ? AND admin_id = ?`)
            .get(sId, targetAdminId);
          if (exists) insStu.run(newTeacherId, sId);
        }
      }

      if (Array.isArray(payload.assignedSubjectIds)) {
        const insSub = sqlite.prepare(
          `INSERT OR IGNORE INTO teacher_subject_assignments (teacher_id, subject_id) VALUES (?, ?)`
        );
        for (const subId of payload.assignedSubjectIds) {
          const exists = sqlite
            .prepare(`SELECT 1 FROM subjects WHERE id = ? AND admin_id = ?`)
            .get(subId, targetAdminId);
          if (exists) insSub.run(newTeacherId, subId);
        }
      }

      restoredId = String(newTeacherId);
      restoredLabel = `${u.full_name} (${finalCode})`;
      afterSummary = {
        teacherId: newTeacherId,
        teacherCode: finalCode,
        username: finalUsername,
        fullName: u.full_name,
        department: t.department,
        email: u.email || '',
        mobile: u.mobile || '',
      };
    } else if (snap.entity_type === 'subject') {
      const sub = payload.subject;
      if (!sub) {
        throw Object.assign(new Error('Incomplete subject recovery snapshot.'), {
          statusCode: 422,
        });
      }
      const finalName = makeUniqueValue('subjects', 'name', String(sub.name), targetAdminId);
      const finalCode = makeUniqueValue('subjects', 'code', String(sub.code), targetAdminId);

      const r = sqlite
        .prepare(
          `INSERT INTO subjects (name, code, description, course, icon_key, status, created_by, admin_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
        )
        .run(
          finalName,
          finalCode,
          sub.description || '',
          sub.course || 'All Courses',
          sub.icon_key || 'monitor',
          sub.status || 'active',
          targetAdminId,
          targetAdminId,
          sub.created_at || nowIso
        );
      const newSubId = Number(r.lastInsertRowid);

      if (Array.isArray(payload.assignedTeacherIds)) {
        const insAssign = sqlite.prepare(
          `INSERT OR IGNORE INTO teacher_subject_assignments (teacher_id, subject_id) VALUES (?, ?)`
        );
        for (const tId of payload.assignedTeacherIds) {
          const exists = sqlite
            .prepare(`SELECT 1 FROM teachers WHERE id = ? AND admin_id = ?`)
            .get(tId, targetAdminId);
          if (exists) insAssign.run(tId, newSubId);
        }
      }

      restoredId = String(newSubId);
      restoredLabel = `${finalName} (${finalCode})`;
      afterSummary = {
        subjectId: newSubId,
        name: finalName,
        code: finalCode,
        course: sub.course || 'All Courses',
        status: sub.status || 'active',
      };
    } else if (snap.entity_type === 'question') {
      const q = payload.question;
      if (!q) {
        throw Object.assign(new Error('Incomplete question recovery snapshot.'), {
          statusCode: 422,
        });
      }
      let subjectId = Number(q.subject_id);
      const subExists = sqlite
        .prepare(`SELECT id FROM subjects WHERE id = ? AND admin_id = ?`)
        .get(subjectId, targetAdminId) as { id: number } | undefined;
      if (!subExists) {
        const fallbackSub = sqlite
          .prepare(`SELECT id FROM subjects WHERE admin_id = ? ORDER BY id ASC LIMIT 1`)
          .get(targetAdminId) as { id: number } | undefined;
        if (!fallbackSub) {
          throw Object.assign(
            new Error('Cannot restore question because no subject exists in this workspace.'),
            { statusCode: 409 }
          );
        }
        subjectId = fallbackSub.id;
      }

      const bankExists = q.bank_id
        ? sqlite
            .prepare(`SELECT id FROM question_banks WHERE id = ? AND admin_id = ?`)
            .get(q.bank_id, targetAdminId)
        : null;

      const r = sqlite
        .prepare(
          `INSERT INTO questions (
             bank_id, subject_id, chapter, topic, difficulty, question_number,
             question_text, question_html, image_url, section_name, marks, negative_marks,
             correct_option, explanation, is_published, created_by, admin_id, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          bankExists ? q.bank_id : null,
          subjectId,
          q.chapter || 'General',
          q.topic || 'Fundamentals',
          q.difficulty || 'medium',
          q.question_number ?? null,
          q.question_text,
          q.question_html || '',
          q.image_url || '',
          q.section_name || '',
          q.marks ?? 1,
          q.negative_marks ?? 0,
          q.correct_option ?? null,
          q.explanation || '',
          q.is_published ?? 1,
          targetAdminId,
          targetAdminId,
          q.created_at || nowIso
        );
      const newQId = Number(r.lastInsertRowid);

      const insOpt = sqlite.prepare(
        `INSERT OR REPLACE INTO question_options (question_id, option_key, option_text) VALUES (?, ?, ?)`
      );
      if (Array.isArray(payload.options)) {
        for (const opt of payload.options) {
          insOpt.run(newQId, opt.option_key, opt.option_text || '');
        }
      }

      if (payload.explanationRow) {
        sqlite
          .prepare(
            `INSERT OR REPLACE INTO question_explanations (question_id, explanation_text, source, status, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, datetime('now'))`
          )
          .run(
            newQId,
            payload.explanationRow.explanation_text || '',
            payload.explanationRow.source || 'manual',
            payload.explanationRow.status || 'approved',
            actor.userId
          );
      }

      restoredId = String(newQId);
      restoredLabel = `Question #${newQId}: ${String(q.question_text).slice(0, 60)}`;
      afterSummary = {
        questionId: newQId,
        subjectId,
        chapter: q.chapter,
        topic: q.topic,
        difficulty: q.difficulty,
        correctOption: q.correct_option,
        questionText: String(q.question_text).slice(0, 140),
      };
    } else if (snap.entity_type === 'examination') {
      const ex = payload.examination;
      if (!ex) {
        throw Object.assign(new Error('Incomplete examination recovery snapshot.'), {
          statusCode: 422,
        });
      }
      let subjectId = Number(ex.subject_id);
      const subExists = sqlite
        .prepare(`SELECT id FROM subjects WHERE id = ? AND admin_id = ?`)
        .get(subjectId, targetAdminId) as { id: number } | undefined;
      if (!subExists) {
        const fallbackSub = sqlite
          .prepare(`SELECT id FROM subjects WHERE admin_id = ? ORDER BY id ASC LIMIT 1`)
          .get(targetAdminId) as { id: number } | undefined;
        if (!fallbackSub) {
          throw Object.assign(
            new Error('Cannot restore examination because its subject no longer exists in this workspace.'),
            { statusCode: 409 }
          );
        }
        subjectId = fallbackSub.id;
      }

      const r = sqlite
        .prepare(
          `INSERT INTO examinations (
             title, description, subject_id, duration_minutes, marks_per_question,
             total_marks, negative_marking, start_date, end_date, assignment_type,
             target_course, is_published, allow_answer_review, created_by, admin_id, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          ex.title,
          ex.description || '',
          subjectId,
          ex.duration_minutes || 30,
          ex.marks_per_question || 1,
          ex.total_marks || 0,
          ex.negative_marking || 0,
          ex.start_date || nowIso,
          ex.end_date || nowIso,
          ex.assignment_type || 'all',
          ex.target_course ?? null,
          ex.is_published ?? 0,
          ex.allow_answer_review ?? 1,
          targetAdminId,
          targetAdminId,
          ex.created_at || nowIso
        );
      const newExamId = Number(r.lastInsertRowid);

      let restoredQuestionsCount = 0;
      if (Array.isArray(payload.questions)) {
        const insEQ = sqlite.prepare(
          `INSERT OR IGNORE INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
        );
        for (const eq of payload.questions) {
          const qExists = sqlite
            .prepare(`SELECT 1 FROM questions WHERE id = ? AND admin_id = ?`)
            .get(eq.question_id, targetAdminId);
          if (qExists) {
            insEQ.run(newExamId, eq.question_id, eq.question_order);
            restoredQuestionsCount++;
          }
        }
      }

      if (Array.isArray(payload.assignedStudentIds)) {
        const insEA = sqlite.prepare(
          `INSERT OR IGNORE INTO examination_assignments (examination_id, student_id) VALUES (?, ?)`
        );
        for (const sId of payload.assignedStudentIds) {
          const sExists = sqlite
            .prepare(`SELECT 1 FROM students WHERE id = ? AND admin_id = ?`)
            .get(sId, targetAdminId);
          if (sExists) insEA.run(newExamId, sId);
        }
      }

      restoredId = String(newExamId);
      restoredLabel = ex.title;
      afterSummary = {
        examId: newExamId,
        title: ex.title,
        durationMinutes: ex.duration_minutes,
        totalMarks: ex.total_marks,
        restoredQuestionsCount,
        isPublished: Boolean(ex.is_published),
      };
    } else if (snap.entity_type === 'branding_asset') {
      const asset = payload.asset;
      if (!asset || !asset.kind || !asset.dataBase64) {
        throw Object.assign(new Error('Incomplete branding asset snapshot.'), {
          statusCode: 422,
        });
      }
      const assetAdminId = Number(asset.admin_id || targetAdminId);
      const buf = Buffer.from(String(asset.dataBase64), 'base64');
      sqlite
        .prepare(
          `INSERT INTO admin_branding_assets (admin_id, kind, mime_type, file_name, data, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(admin_id, kind) DO UPDATE SET
             mime_type = excluded.mime_type,
             file_name = excluded.file_name,
             data = excluded.data,
             updated_at = excluded.updated_at`
        )
        .run(assetAdminId, asset.kind, asset.mime_type, asset.file_name || '', buf, nowIso);
      sqlite
        .prepare(
          `UPDATE admin_application_settings SET updated_at = ?, updated_by = ? WHERE admin_id = ?`
        )
        .run(nowIso, actor.userId, assetAdminId);

      restoredId = `${assetAdminId}:${asset.kind}`;
      restoredLabel = `Custom ${asset.kind} (${asset.file_name || asset.mime_type})`;
      afterSummary = {
        kind: asset.kind,
        fileName: asset.file_name,
        mimeType: asset.mime_type,
        sizeKb: Math.round(buf.length / 1024),
      };
    }

    sqlite
      .prepare(
        `UPDATE deleted_record_snapshots
         SET restored_at = ?, restored_by_user_id = ?, restored_by_name = ?, restored_entity_id = ?
         WHERE id = ?`
      )
      .run(nowIso, actor.userId, actor.name, restoredId, snap.id);
  });

  runWithDbRetry(() => tx.immediate());
  invalidateAllDomainCaches();

  const moduleByType: Record<RestorableEntityType, string> = {
    student: 'Students',
    teacher: 'Teachers',
    subject: 'Subjects',
    question: 'Question Bank',
    examination: 'Examinations',
    branding_asset: 'Appearance & Branding',
  };

  recordAuditEvent({
    req,
    adminId: targetAdminId,
    actionType: 'RESTORED',
    action: `Restored Deleted ${snap.entity_type.replace('_', ' ')}`.replace(
      /\b\w/g,
      (c) => c.toUpperCase()
    ),
    module: moduleByType[snap.entity_type] || 'System',
    entityType: snap.entity_type,
    entityId: restoredId,
    entityLabel: restoredLabel,
    details: `Restored "${restoredLabel}" from deletion archive #${snap.id} (originally deleted by ${snap.deleted_by_name}).`,
    beforeData: {
      archiveSnapshotId: snap.id,
      deletedBy: snap.deleted_by_name,
      deletedAt: snap.deleted_at,
      originalEntityId: snap.entity_id,
    },
    afterData: afterSummary,
    status: 'success',
  });

  return {
    success: true,
    entityType: snap.entity_type,
    restoredId,
    label: restoredLabel,
    message: `Successfully restored "${restoredLabel}".`,
  };
}
