import { Router } from 'express';
import { sqlite, flushActivityLogs } from './db.ts';
import { requireAuth, requireRole, type AuthedRequest } from './auth.ts';
import { recordAuditEvent, restoreDeletedRecord } from './auditService.ts';
import {
  attachAdminContext,
  getEffectiveAdminId,
  requireAdminPermission,
  requireSuperAdmin,
} from './adminRbacService.ts';

function safeParseJson(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { value: parsed };
  } catch {
    return null;
  }
}

export function registerAuditRoutes(router: Router) {
  const auditRouter = Router();
  auditRouter.use(requireAuth, requireRole('admin'), attachAdminContext);

  // GET /api/admin/activity-logs — Full filterable, searchable, paginated workspace-isolated audit history
  auditRouter.get(
    '/activity-logs',
    requireAdminPermission('audit_logs', 'view'),
    (req: AuthedRequest, res) => {
      // Ensure any legacy queued activity logs are flushed before reading
      flushActivityLogs();

      const search = String(req.query.search || '').trim();
      const role = String(req.query.role || 'all').trim().toLowerCase();
      const actionType = String(req.query.actionType || 'all').trim().toUpperCase();
      const moduleName = String(req.query.module || 'all').trim();
      const status = String(req.query.status || 'all').trim().toLowerCase();
      const fromDate = String(req.query.fromDate || '').trim();
      const toDate = String(req.query.toDate || '').trim();
      const deletedOnly = req.query.deletedOnly === 'true' || req.query.deletedOnly === '1';
      const securityOnly = req.query.securityOnly === 'true' || req.query.securityOnly === '1';
      const exportAll = req.query.all === 'true' || req.query.all === '1';

      const page = Math.max(1, Number(req.query.page || 1));
      const limit = exportAll
        ? 5000
        : Math.min(200, Math.max(10, Number(req.query.limit || 50)));
      const offset = exportAll ? 0 : (page - 1) * limit;

      const where: string[] = ['1=1'];
      const params: unknown[] = [];
      const adminCtx = req.adminContext!;
      const effectiveAdminId = getEffectiveAdminId(req);
      const actorUserIdFilter = Number(req.query.actorUserId || 0);
      const adminIdFilter = Number(req.query.adminId || 0);

      // Regular Admins ALWAYS see strictly their own workspace logs.
      // Super Admin sees the inspected workspace when switched, or all/filtered workspaces in Master Control.
      const restrictToWorkspace =
        !adminCtx.isSuperAdmin || Boolean(req.isWorkspaceSwitched);

      let scopeAdminId: number | null = null;
      if (restrictToWorkspace) {
        scopeAdminId = effectiveAdminId;
        where.push(`(al.admin_id = ? OR (al.admin_id IS NULL AND al.actor_user_id = ?))`);
        params.push(effectiveAdminId, effectiveAdminId);
      } else {
        if (Number.isInteger(adminIdFilter) && adminIdFilter > 0) {
          scopeAdminId = adminIdFilter;
          where.push(`(al.admin_id = ? OR (al.admin_id IS NULL AND al.actor_user_id = ?))`);
          params.push(adminIdFilter, adminIdFilter);
        }
        if (Number.isInteger(actorUserIdFilter) && actorUserIdFilter > 0) {
          where.push(`al.actor_user_id = ?`);
          params.push(actorUserIdFilter);
        }
      }

      if (search) {
        const like = `%${search}%`;
        where.push(
          `(al.actor_name LIKE ? OR al.actor_identifier LIKE ? OR CAST(COALESCE(al.actor_user_id, '') AS TEXT) LIKE ? OR al.action LIKE ? OR al.details LIKE ? OR COALESCE(al.entity_label, '') LIKE ? OR al.module LIKE ? OR al.ip_address LIKE ?)`
        );
        params.push(like, like, like, like, like, like, like, like);
      }

      if (role && role !== 'all') {
        where.push(`LOWER(al.actor_role) = ?`);
        params.push(role);
      }

      if (actionType && actionType !== 'ALL') {
        where.push(`UPPER(al.action_type) = ?`);
        params.push(actionType);
      }

      if (moduleName && moduleName !== 'all') {
        where.push(`al.module = ?`);
        params.push(moduleName);
      }

      if (status && status !== 'all') {
        where.push(`LOWER(al.status) = ?`);
        params.push(status);
      }

      if (deletedOnly) {
        where.push(`UPPER(al.action_type) = 'DELETED'`);
      }

      if (securityOnly) {
        where.push(
          `(UPPER(al.action_type) IN ('LOGIN_FAILED', 'UNAUTHORIZED') OR LOWER(al.status) IN ('failed', 'denied'))`
        );
      }

      if (fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
        where.push(`substr(al.created_at, 1, 10) >= ?`);
        params.push(fromDate);
      }

      if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
        where.push(`substr(al.created_at, 1, 10) <= ?`);
        params.push(toDate);
      }

      const whereSql = where.join(' AND ');

      const totalRow = sqlite
        .prepare(`SELECT COUNT(*) as c FROM activity_logs al WHERE ${whereSql}`)
        .get(...params) as { c: number };
      const total = Number(totalRow?.c || 0);

      const rows = sqlite
        .prepare(
          `SELECT al.id,
                  al.admin_id as adminId,
                  al.actor_user_id as actorUserId,
                  al.actor_name as actorName,
                  al.actor_identifier as actorIdentifier,
                  al.actor_role as actorRole,
                  al.action_type as actionType,
                  al.action,
                  al.module,
                  al.entity_type as entityType,
                  al.entity_id as entityId,
                  al.entity_label as entityLabel,
                  al.details,
                  al.before_data_json as beforeDataJson,
                  al.after_data_json as afterDataJson,
                  al.ip_address as ipAddress,
                  al.device_info as deviceInfo,
                  al.status,
                  al.restore_snapshot_id as restoreSnapshotId,
                  al.created_at as createdAt,
                  drs.restored_at as restoredAt,
                  drs.restored_by_name as restoredByName,
                  drs.restored_entity_id as restoredEntityId,
                  drs.entity_type as snapshotEntityType
           FROM activity_logs al
           LEFT JOIN deleted_record_snapshots drs ON drs.id = al.restore_snapshot_id
           WHERE ${whereSql}
           ORDER BY al.id DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as any[];

      const todayIso = new Date().toISOString().slice(0, 10);
      const statsRow = scopeAdminId
        ? (sqlite
            .prepare(
              `SELECT
                 COUNT(*) as totalLogs,
                 SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN 1 ELSE 0 END) as todayCount,
                 SUM(CASE WHEN UPPER(action_type) = 'DELETED' THEN 1 ELSE 0 END) as deletedCount,
                 SUM(CASE WHEN UPPER(action_type) IN ('LOGIN_FAILED', 'UNAUTHORIZED') OR LOWER(status) IN ('failed', 'denied') THEN 1 ELSE 0 END) as securityAlertsCount,
                 (SELECT COUNT(*) FROM deleted_record_snapshots WHERE restored_at IS NULL AND admin_id = ?) as restorableCount
               FROM activity_logs
               WHERE admin_id = ? OR (admin_id IS NULL AND actor_user_id = ?)`
            )
            .get(todayIso, scopeAdminId, scopeAdminId, scopeAdminId) as any)
        : (sqlite
            .prepare(
              `SELECT
                 COUNT(*) as totalLogs,
                 SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN 1 ELSE 0 END) as todayCount,
                 SUM(CASE WHEN UPPER(action_type) = 'DELETED' THEN 1 ELSE 0 END) as deletedCount,
                 SUM(CASE WHEN UPPER(action_type) IN ('LOGIN_FAILED', 'UNAUTHORIZED') OR LOWER(status) IN ('failed', 'denied') THEN 1 ELSE 0 END) as securityAlertsCount,
                 (SELECT COUNT(*) FROM deleted_record_snapshots WHERE restored_at IS NULL) as restorableCount
               FROM activity_logs`
            )
            .get(todayIso) as any);

      const moduleRows = scopeAdminId
        ? (sqlite
            .prepare(
              `SELECT DISTINCT module FROM activity_logs
               WHERE module != '' AND (admin_id = ? OR (admin_id IS NULL AND actor_user_id = ?))
               ORDER BY module ASC`
            )
            .all(scopeAdminId, scopeAdminId) as Array<{ module: string }>)
        : (sqlite
            .prepare(
              `SELECT DISTINCT module FROM activity_logs WHERE module != '' ORDER BY module ASC`
            )
            .all() as Array<{ module: string }>);

      const actionTypeRows = scopeAdminId
        ? (sqlite
            .prepare(
              `SELECT DISTINCT action_type as actionType FROM activity_logs
               WHERE action_type != '' AND (admin_id = ? OR (admin_id IS NULL AND actor_user_id = ?))
               ORDER BY action_type ASC`
            )
            .all(scopeAdminId, scopeAdminId) as Array<{ actionType: string }>)
        : (sqlite
            .prepare(
              `SELECT DISTINCT action_type as actionType FROM activity_logs WHERE action_type != '' ORDER BY action_type ASC`
            )
            .all() as Array<{ actionType: string }>);

      const logs = rows.map((r) => ({
        id: r.id,
        adminId: r.adminId ?? null,
        actorUserId: r.actorUserId ?? null,
        actorName: r.actorName,
        actorIdentifier: r.actorIdentifier || (r.actorUserId ? `USR-${r.actorUserId}` : '—'),
        actorRole: r.actorRole,
        actionType: r.actionType || 'UPDATED',
        action: r.action,
        module: r.module || 'System',
        entityType: r.entityType ?? null,
        entityId: r.entityId ?? null,
        entityLabel: r.entityLabel ?? null,
        details: r.details || '',
        beforeData: safeParseJson(r.beforeDataJson),
        afterData: safeParseJson(r.afterDataJson),
        ipAddress: r.ipAddress || 'Unknown',
        deviceInfo: r.deviceInfo || 'Unknown Device',
        status: (r.status || 'success') as 'success' | 'failed' | 'denied',
        restoreSnapshotId: r.restoreSnapshotId ?? null,
        canRestore: Boolean(r.restoreSnapshotId && !r.restoredAt),
        restoredAt: r.restoredAt ?? null,
        restoredByName: r.restoredByName ?? null,
        restoredEntityId: r.restoredEntityId ?? null,
        createdAt: r.createdAt,
      }));

      res.json({
        logs,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        stats: {
          totalLogs: Number(statsRow?.totalLogs || 0),
          todayCount: Number(statsRow?.todayCount || 0),
          deletedCount: Number(statsRow?.deletedCount || 0),
          restorableCount: Number(statsRow?.restorableCount || 0),
          securityAlertsCount: Number(statsRow?.securityAlertsCount || 0),
        },
        filters: {
          modules: moduleRows.map((m) => m.module),
          actionTypes: actionTypeRows.map((a) => a.actionType),
        },
      });
    }
  );

  // POST /api/admin/activity-logs/restore/:snapshotId — Super Admin-only recovery of deleted records
  auditRouter.post(
    '/activity-logs/restore/:snapshotId',
    requireSuperAdmin,
    (req: AuthedRequest, res) => {
      const snapshotId = Number(req.params.snapshotId);
      if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
        res.status(400).json({ error: 'Invalid recovery snapshot ID.' });
        return;
      }

      try {
        const result = restoreDeletedRecord(snapshotId, req);
        res.json(result);
      } catch (err: any) {
        const status = Number(err?.statusCode || 500);
        res.status(status).json({
          error: err?.message || 'Failed to restore deleted record.',
        });
      }
    }
  );

  // Explicitly block any attempt to tamper with or delete audit logs (immutable by policy & DB trigger)
  const blockTamper = (req: AuthedRequest, res: any) => {
    recordAuditEvent({
      req,
      actionType: 'UNAUTHORIZED',
      action: 'Blocked Audit Log Modification Attempt',
      module: 'Security & Audit',
      details: `Rejected ${req.method} request to ${req.originalUrl}. Activity logs are strictly immutable.`,
      status: 'denied',
    });
    res.status(405).json({
      error: 'Activity logs are strictly immutable and cannot be edited or deleted.',
    });
  };

  auditRouter.put('/activity-logs', blockTamper);
  auditRouter.put('/activity-logs/:id', blockTamper);
  auditRouter.patch('/activity-logs/:id', blockTamper);
  auditRouter.delete('/activity-logs', blockTamper);
  auditRouter.delete('/activity-logs/:id', blockTamper);

  router.use('/admin', auditRouter);
}
