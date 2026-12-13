import type { NextFunction, Response } from 'express';
import { sqlite, runWithDbRetry } from './db.ts';
import { appCache } from './cache.ts';
import type { AuthedRequest } from './auth.ts';
import { recordAuditEvent } from './auditService.ts';
import {
  ADMIN_MODULE_KEYS,
  ADMIN_MODULE_MAP,
  DEFAULT_DEVELOPER_SUPER_ADMIN_EMAIL,
  canAccessOwnedRecord,
  createDefaultAdminPermissionsMap,
  createEmptyPermissionsMap,
  createFullPermissionsMap,
  getAllowedAdminTabs,
  getAssignedModuleKeys,
  getDefaultAdminPreferences,
  hasAdminPermission,
  hasAnyAdminPermission,
  isAuthorizedDeveloperSuperAdmin,
  isDeveloperSuperAdminEmail,
  normalizeDeveloperEmail,
  normalizePermissionsMap,
  resolveDefaultLandingTab,
  resolveDeveloperSuperAdminEmail,
  resolveWorkspaceContext,
  sanitizeAdminPreferences,
  type AdminAccessContext,
  type AdminDataScope,
  type AdminModuleKey,
  type AdminPermissionAction,
  type AdminPermissionsMap,
  type AdminPreferences,
} from '../utils/adminRbac.ts';

export function getDeveloperSuperAdminEmail(): string {
  return resolveDeveloperSuperAdminEmail(process.env.DEVELOPER_SUPER_ADMIN_EMAIL);
}

export function isDeveloperSuperAdminUser(email?: string | null): boolean {
  return isDeveloperSuperAdminEmail(email, getDeveloperSuperAdminEmail());
}

export interface FullAdminRuntimeContext extends AdminAccessContext {
  username: string;
  fullName: string;
  email: string;
  mobile: string;
  department: string;
  designation: string;
  bio: string;
  isActive: boolean;
  lastLoginAt: string | null;
  lastLoginIp: string;
  assignedModules: AdminModuleKey[];
  preferences: AdminPreferences;
}

declare module './auth.ts' {
  interface AuthedRequest {
    adminContext?: FullAdminRuntimeContext;
    workspaceAdminId?: number;
    isWorkspaceSwitched?: boolean;
  }
}

export type AdminAuthedRequest = AuthedRequest;

const ADMIN_CTX_CACHE_PREFIX = 'admin:rbac:ctx:';

export function invalidateAdminContextCache(userId?: number) {
  if (userId !== undefined) {
    appCache.invalidate(`${ADMIN_CTX_CACHE_PREFIX}${userId}`);
  } else {
    appCache.invalidatePrefix(ADMIN_CTX_CACHE_PREFIX);
  }
  appCache.invalidate('admin:dashboard');
}

function parseNotificationsJson(raw: string | null | undefined) {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function loadAdminContext(userId: number): FullAdminRuntimeContext | null {
  return appCache.getOrCompute(`${ADMIN_CTX_CACHE_PREFIX}${userId}`, 10_000, () => {
    const userRow = sqlite
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.email, u.mobile, u.role, u.is_active,
                aa.admin_code, aa.is_super_admin, aa.data_scope, aa.department,
                aa.designation, aa.bio, aa.last_login_at, aa.last_login_ip
         FROM users u
         LEFT JOIN admin_accounts aa ON aa.user_id = u.id
         WHERE u.id = ? AND u.role = 'admin'
         LIMIT 1`
      )
      .get(userId) as any;

    if (!userRow) return null;

    const isSuperAdmin = isAuthorizedDeveloperSuperAdmin({
      email: userRow.email,
      isSuperAdminFlag: Boolean(userRow.is_super_admin),
      configuredDeveloperEmail: getDeveloperSuperAdminEmail(),
    });
    // Every regular Admin has a strictly isolated independent workspace ('own');
    // Super Admin holds master visibility ('all') with workspace switching capability.
    const dataScope: AdminDataScope = isSuperAdmin ? 'all' : 'own';

    let permissions: AdminPermissionsMap;
    if (isSuperAdmin) {
      permissions = createFullPermissionsMap();
    } else {
      const permRows = sqlite
        .prepare(
          `SELECT module_key, can_view, can_add, can_edit, can_delete, can_publish, can_manage
           FROM admin_module_permissions
           WHERE user_id = ?`
        )
        .all(userId) as Array<{
        module_key: string;
        can_view: number;
        can_add: number;
        can_edit: number;
        can_delete: number;
        can_publish: number;
        can_manage: number;
      }>;

      if (permRows.length === 0) {
        permissions = createDefaultAdminPermissionsMap();
      } else {
        const rawMap: Record<string, any> = {};
        for (const row of permRows) {
          rawMap[row.module_key] = {
            view: Boolean(row.can_view),
            add: Boolean(row.can_add),
            edit: Boolean(row.can_edit),
            delete: Boolean(row.can_delete),
            publish: Boolean(row.can_publish),
            manage: Boolean(row.can_manage),
          };
        }
        permissions = normalizePermissionsMap(rawMap, false);
      }
    }

    const assignedModules = getAssignedModuleKeys({ isSuperAdmin, permissions });
    const allowedTabs = getAllowedAdminTabs({ isSuperAdmin, permissions });
    const fallbackLanding = resolveDefaultLandingTab(
      { isSuperAdmin, permissions },
      isSuperAdmin ? 'dashboard' : undefined
    );

    const prefRow = sqlite
      .prepare(`SELECT * FROM admin_preferences WHERE user_id = ? LIMIT 1`)
      .get(userId) as any;

    const preferences = sanitizeAdminPreferences(
      prefRow
        ? {
            dashboardLayout: prefRow.dashboard_layout,
            themeMode: prefRow.theme_mode,
            defaultLandingPage: prefRow.default_landing_page,
            language: prefRow.language,
            tableDensity: prefRow.table_density,
            tableRowsPerPage: Number(prefRow.table_rows_per_page),
            showCreatorColumn: Boolean(prefRow.show_creator_column),
            notifications: parseNotificationsJson(prefRow.notifications_json),
          }
        : undefined,
      getDefaultAdminPreferences(fallbackLanding),
      allowedTabs
    );

    return {
      userId: Number(userRow.id),
      adminCode: userRow.admin_code || `ADM-${1000 + Number(userRow.id)}`,
      username: String(userRow.username),
      fullName: String(userRow.full_name || userRow.username),
      email: String(userRow.email || ''),
      mobile: String(userRow.mobile || ''),
      department: String(userRow.department || 'Administration'),
      designation: String(
        userRow.designation || (isSuperAdmin ? 'Super Administrator' : 'Administrator')
      ),
      bio: String(userRow.bio || ''),
      isActive: Boolean(userRow.is_active),
      isSuperAdmin,
      dataScope,
      lastLoginAt: userRow.last_login_at || null,
      lastLoginIp: String(userRow.last_login_ip || ''),
      permissions,
      assignedModules,
      preferences,
    };
  });
}

/**
 * Saves an admin's granular permissions atomically inside SQLite.
 */
export function saveAdminModulePermissions(
  userId: number,
  permissionsInput: Partial<Record<string, any>>,
  isSuperAdmin: boolean,
  updatedByUserId: number
): AdminPermissionsMap {
  const normalized = normalizePermissionsMap(permissionsInput, isSuperAdmin);
  const nowIso = new Date().toISOString();

  const upsert = sqlite.prepare(
    `INSERT INTO admin_module_permissions (
       user_id, module_key, can_view, can_add, can_edit, can_delete, can_publish, can_manage,
       updated_by, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, module_key) DO UPDATE SET
       can_view = excluded.can_view,
       can_add = excluded.can_add,
       can_edit = excluded.can_edit,
       can_delete = excluded.can_delete,
       can_publish = excluded.can_publish,
       can_manage = excluded.can_manage,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`
  );

  for (const mod of ADMIN_MODULE_KEYS) {
    const p = normalized[mod];
    upsert.run(
      userId,
      mod,
      p.view ? 1 : 0,
      p.add ? 1 : 0,
      p.edit ? 1 : 0,
      p.delete ? 1 : 0,
      p.publish ? 1 : 0,
      p.manage ? 1 : 0,
      updatedByUserId,
      nowIso
    );
  }

  return normalized;
}

/**
 * Saves an admin's individual preferences atomically without affecting any other admin.
 */
export function saveAdminPreferences(
  userId: number,
  rawPrefs: Partial<AdminPreferences>,
  allowedTabs?: string[]
): AdminPreferences {
  const existingCtx = loadAdminContext(userId);
  const effectiveAllowedTabs =
    allowedTabs ||
    (existingCtx
      ? getAllowedAdminTabs(existingCtx)
      : undefined);

  const sanitized = sanitizeAdminPreferences(
    rawPrefs,
    existingCtx?.preferences || getDefaultAdminPreferences(),
    effectiveAllowedTabs
  );
  const nowIso = new Date().toISOString();

  runWithDbRetry(() =>
    sqlite
      .prepare(
        `INSERT INTO admin_preferences (
           user_id, dashboard_layout, theme_mode, default_landing_page,
           language, table_density, table_rows_per_page, show_creator_column,
           notifications_json, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           dashboard_layout = excluded.dashboard_layout,
           theme_mode = excluded.theme_mode,
           default_landing_page = excluded.default_landing_page,
           language = excluded.language,
           table_density = excluded.table_density,
           table_rows_per_page = excluded.table_rows_per_page,
           show_creator_column = excluded.show_creator_column,
           notifications_json = excluded.notifications_json,
           updated_at = excluded.updated_at`
      )
      .run(
        userId,
        sanitized.dashboardLayout,
        sanitized.themeMode,
        sanitized.defaultLandingPage,
        sanitized.language,
        sanitized.tableDensity,
        sanitized.tableRowsPerPage,
        sanitized.showCreatorColumn ? 1 : 0,
        JSON.stringify(sanitized.notifications),
        nowIso
      )
  );

  invalidateAdminContextCache(userId);
  return sanitized;
}

export function recordAdminLastLogin(userId: number, ipAddress: string) {
  const nowIso = new Date().toISOString();
  runWithDbRetry(() =>
    sqlite
      .prepare(
        `UPDATE admin_accounts
         SET last_login_at = ?, last_login_ip = ?
         WHERE user_id = ?`
      )
      .run(nowIso, ipAddress.slice(0, 64), userId)
  );
  invalidateAdminContextCache(userId);
}

/**
 * Middleware: loads live admin permissions & active status from SQLite on every request.
 * Immediately blocks deactivated admins even if their Bearer token has not expired yet.
 */
export function attachAdminContext(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.session || req.session.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }

  const ctx = loadAdminContext(req.session.userId);
  if (!ctx || !ctx.isActive) {
    res.status(401).json({
      error: 'Administrator account is inactive or no longer available. Please sign in again.',
    });
    return;
  }

  req.adminContext = ctx;

  // Multi-tenant workspace resolution:
  // - Regular Admins are ALWAYS locked to their own workspace (ctx.userId).
  //   Any attempt by a regular Admin to spoof X-Workspace-Admin-Id is blocked with 403.
  // - Super Admin operates in their own workspace by default, or in any valid Admin's workspace
  //   when X-Workspace-Admin-Id header is explicitly provided.
  const rawHeader = req.headers['x-workspace-admin-id'];
  const requestedWorkspace = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  let targetAdminExists = true;
  if (requestedWorkspace && ctx.isSuperAdmin) {
    const parsedTarget = Number(requestedWorkspace);
    if (Number.isInteger(parsedTarget) && parsedTarget > 0 && parsedTarget !== ctx.userId) {
      const targetRow = sqlite
        .prepare(`SELECT id FROM users WHERE id = ? AND role = 'admin' LIMIT 1`)
        .get(parsedTarget);
      targetAdminExists = Boolean(targetRow);
    }
  }

  const resolved = resolveWorkspaceContext({
    userId: ctx.userId,
    isSuperAdmin: ctx.isSuperAdmin,
    requestedWorkspaceAdminId: requestedWorkspace,
    targetAdminExists,
  });

  if (resolved.forbidden) {
    recordAuditEvent({
      req,
      actionType: 'UNAUTHORIZED',
      action: 'Blocked Cross-Workspace Spoofing Attempt',
      module: 'Security & Audit',
      details: `Admin "${ctx.fullName}" (${ctx.adminCode}) attempted to access workspace "${String(requestedWorkspace)}" via X-Workspace-Admin-Id on ${req.method} ${req.originalUrl}.`,
      status: 'denied',
    });
    res.status(403).json({
      error: 'Access denied. You cannot access another administrator\'s workspace.',
    });
    return;
  }

  if (resolved.invalidTarget) {
    res.status(404).json({
      error: resolved.reason || 'Requested administrator workspace was not found.',
    });
    return;
  }

  req.workspaceAdminId = resolved.effectiveAdminId;
  req.isWorkspaceSwitched = resolved.isWorkspaceSwitched;
  next();
}

/**
 * Returns the active isolated workspace admin_id for the current Admin request.
 */
export function getEffectiveAdminId(req: AuthedRequest): number {
  if (req.workspaceAdminId && Number.isInteger(req.workspaceAdminId) && req.workspaceAdminId > 0) {
    return req.workspaceAdminId;
  }
  if (req.adminContext?.userId) {
    return req.adminContext.userId;
  }
  return Number(req.session?.userId || 1);
}

/**
 * Resolves the owning workspace admin_id for a Student user.
 */
export function getStudentWorkspaceAdminId(studentId: number): number | null {
  const row = sqlite
    .prepare(`SELECT COALESCE(admin_id, created_by) as adminId FROM students WHERE id = ? LIMIT 1`)
    .get(studentId) as { adminId: number | null } | undefined;
  return row?.adminId ? Number(row.adminId) : null;
}

/**
 * Resolves the owning workspace admin_id for a Teacher user.
 */
export function getTeacherWorkspaceAdminId(teacherId: number): number | null {
  const row = sqlite
    .prepare(`SELECT COALESCE(admin_id, created_by) as adminId FROM teachers WHERE id = ? LIMIT 1`)
    .get(teacherId) as { adminId: number | null } | undefined;
  return row?.adminId ? Number(row.adminId) : null;
}

/**
 * Middleware: restricts endpoint strictly to the authorized Developer Super Admin account.
 */
export function requireSuperAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  const ctx = req.adminContext;
  if (!ctx) {
    res.status(401).json({ error: 'Administrator session context missing.' });
    return;
  }
  if (!ctx.isSuperAdmin || !isDeveloperSuperAdminUser(ctx.email)) {
    recordAuditEvent({
      req,
      actionType: 'UNAUTHORIZED',
      action: 'Blocked Developer Super Admin Access Attempt',
      module: 'Super Admin Control',
      details: `Non-developer admin "${ctx.fullName}" (${ctx.adminCode}) attempted ${req.method} ${req.originalUrl}.`,
      status: 'denied',
    });
    res.status(403).json({
      error: 'Access denied. The Super Admin Portal is exclusively restricted to the developer account.',
    });
    return;
  }
  next();
}

/**
 * Middleware: enforces granular module + action RBAC on backend API endpoints.
 */
export function requireAdminPermission(
  moduleKey: AdminModuleKey,
  action: AdminPermissionAction
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const ctx = req.adminContext;
    if (!ctx) {
      res.status(401).json({ error: 'Administrator session context missing.' });
      return;
    }
    if (!hasAdminPermission(ctx, moduleKey, action)) {
      const modDef = ADMIN_MODULE_MAP[moduleKey];
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: `Blocked Unauthorized ${action.toUpperCase()} in ${modDef.label}`,
        module: modDef.label,
        details: `Admin "${ctx.fullName}" (${ctx.adminCode}) attempted ${req.method} ${req.originalUrl} without "${action}" permission on "${modDef.label}".`,
        status: 'denied',
      });
      res.status(403).json({
        error: `Access denied. You do not have "${action}" permission for ${modDef.label}.`,
      });
      return;
    }
    next();
  };
}

/**
 * Middleware: passes if admin has at least one of the listed (module, action) pairs.
 */
export function requireAnyAdminPermission(
  checks: Array<
    [AdminModuleKey, AdminPermissionAction] | { module: AdminModuleKey; action: AdminPermissionAction }
  >
) {
  const normalizedChecks = checks.map((c) =>
    Array.isArray(c) ? { module: c[0], action: c[1] } : c
  );
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const ctx = req.adminContext;
    if (!ctx) {
      res.status(401).json({ error: 'Administrator session context missing.' });
      return;
    }
    if (!hasAnyAdminPermission(ctx, normalizedChecks)) {
      const labels = normalizedChecks
        .map((c) => `${ADMIN_MODULE_MAP[c.module].shortLabel}:${c.action}`)
        .join(' or ');
      recordAuditEvent({
        req,
        actionType: 'UNAUTHORIZED',
        action: 'Blocked Unauthorized Admin Action',
        module: 'Security & Audit',
        details: `Admin "${ctx.fullName}" (${ctx.adminCode}) attempted ${req.method} ${req.originalUrl} without required permission (${labels}).`,
        status: 'denied',
      });
      res.status(403).json({
        error: `Access denied. Insufficient module permissions for this action.`,
      });
      return;
    }
    next();
  };
}

/**
 * Enforces strict multi-tenant workspace ownership on every single-record read/update/delete.
 * - Regular Admins can ONLY access records where recordAdminId === req.adminContext.userId.
 * - Super Admin accesses records belonging to their active workspace (effectiveAdminId).
 * Returns true if allowed; writes HTTP 403 and logs audit denial if forbidden.
 */
export function enforceRecordOwnership(
  req: AuthedRequest,
  res: Response,
  ownerUserId: number | null | undefined,
  moduleName: string,
  entityLabelOrType: string,
  entityId?: string | number | null
): boolean {
  const ctx = req.adminContext;
  if (!ctx) {
    res.status(401).json({ error: 'Administrator session context missing.' });
    return false;
  }
  const effectiveAdminId = getEffectiveAdminId(req);
  if (canAccessOwnedRecord(ctx, ownerUserId, effectiveAdminId)) {
    return true;
  }
  const formattedLabel =
    entityId !== undefined && entityId !== null
      ? `${entityLabelOrType} #${entityId}`
      : entityLabelOrType;
  recordAuditEvent({
    req,
    actionType: 'UNAUTHORIZED',
    action: `Blocked Cross-Admin Record Access`,
    module: moduleName,
    entityType: entityLabelOrType,
    entityId: entityId !== undefined && entityId !== null ? String(entityId) : undefined,
    entityLabel: formattedLabel,
    details: `Admin "${ctx.fullName}" (${ctx.adminCode}) attempted ${req.method} on "${formattedLabel}" belonging to another administrator's workspace.`,
    status: 'denied',
  });
  res.status(403).json({
    error: 'Access denied. This record belongs to another administrator\'s independent workspace.',
  });
  return false;
}

export function getOwnershipSqlFilter(
  ctxOrReq: FullAdminRuntimeContext | AuthedRequest | undefined,
  columnSql: string
): { clause: string; params: unknown[] } {
  if (!ctxOrReq) {
    return { clause: '1=0', params: [] };
  }
  if ('adminContext' in ctxOrReq) {
    const req = ctxOrReq as AuthedRequest;
    const effectiveAdminId = getEffectiveAdminId(req);
    return { clause: `${columnSql} = ?`, params: [effectiveAdminId] };
  }
  const ctx = ctxOrReq as FullAdminRuntimeContext;
  return { clause: `${columnSql} = ?`, params: [ctx.userId] };
}
