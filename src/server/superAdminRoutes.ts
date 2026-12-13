import { Router } from 'express';
import {
  sqlite,
  runWithDbRetry,
  ensureAdminWorkspaceInitialized,
} from './db.ts';
import {
  hashPasswordAsync,
  requireAuth,
  requireRole,
  type AuthedRequest,
} from './auth.ts';
import { appCache } from './cache.ts';
import { recordAuditEvent } from './auditService.ts';
import {
  attachAdminContext,
  getDeveloperSuperAdminEmail,
  invalidateAdminContextCache,
  isDeveloperSuperAdminUser,
  loadAdminContext,
  requireSuperAdmin,
  saveAdminModulePermissions,
  saveAdminPreferences,
} from './adminRbacService.ts';
import {
  ADMIN_MODULE_DEFINITIONS,
  ADMIN_ROLE_PRESETS,
  generateAdminCode,
  getAllowedAdminTabs,
  getDefaultAdminPreferences,
  normalizePermissionsMap,
  resolveDefaultLandingTab,
  resolveNewAdminPermissionsMap,
  type AdminDataScope,
} from '../utils/adminRbac.ts';
import type { AdminAccountRecord, AdminWorkspaceStats } from '../types.ts';

export function computeAdminWorkspaceStats(adminId: number): AdminWorkspaceStats {
  const row = sqlite
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM students WHERE admin_id = ?) as studentsCount,
         (SELECT COUNT(*) FROM teachers WHERE admin_id = ?) as teachersCount,
         (SELECT COUNT(*) FROM subjects WHERE admin_id = ?) as subjectsCount,
         (SELECT COUNT(*) FROM questions WHERE admin_id = ?) as questionsCount,
         (SELECT COUNT(*) FROM question_banks WHERE admin_id = ?) as questionBanksCount,
         (SELECT COUNT(*) FROM examinations WHERE admin_id = ?) as examinationsCount,
         (SELECT COUNT(*) FROM results WHERE admin_id = ?) as resultsCount,
         (SELECT COUNT(*) FROM html_imports WHERE admin_id = ?) as htmlImportsCount,
         (SELECT COUNT(*) FROM question_images WHERE admin_id = ?) as questionImagesCount,
         (SELECT COUNT(*) FROM admin_branding_assets WHERE admin_id = ?) as brandingAssetsCount,
         COALESCE((SELECT SUM(LENGTH(data)) FROM question_images WHERE admin_id = ?), 0) as imageBytes,
         COALESCE((SELECT SUM(LENGTH(data)) FROM admin_branding_assets WHERE admin_id = ?), 0) as brandingBytes,
         COALESCE((SELECT SUM(LENGTH(source_html) + LENGTH(questions_json)) FROM html_imports WHERE admin_id = ?), 0) as importBytes,
         (SELECT COUNT(*) FROM activity_logs WHERE admin_id = ? OR (admin_id IS NULL AND actor_user_id = ?)) as activityCount`
    )
    .get(
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId,
      adminId
    ) as any;

  return {
    studentsCount: Number(row?.studentsCount || 0),
    teachersCount: Number(row?.teachersCount || 0),
    subjectsCount: Number(row?.subjectsCount || 0),
    questionsCount: Number(row?.questionsCount || 0),
    questionBanksCount: Number(row?.questionBanksCount || 0),
    examinationsCount: Number(row?.examinationsCount || 0),
    resultsCount: Number(row?.resultsCount || 0),
    htmlImportsCount: Number(row?.htmlImportsCount || 0),
    uploadedFilesCount:
      Number(row?.questionImagesCount || 0) + Number(row?.brandingAssetsCount || 0),
    storageBytes:
      Number(row?.imageBytes || 0) +
      Number(row?.brandingBytes || 0) +
      Number(row?.importBytes || 0),
    activityCount: Number(row?.activityCount || 0),
  };
}

function fetchAdminAccountRecord(userId: number): AdminAccountRecord | null {
  const ctx = loadAdminContext(userId);
  if (!ctx) return null;

  const meta = sqlite
    .prepare(
      `SELECT u.created_at, aa.created_by, aa.updated_by, aa.updated_at,
              cu.full_name as created_by_name, uu.full_name as updated_by_name
       FROM users u
       LEFT JOIN admin_accounts aa ON aa.user_id = u.id
       LEFT JOIN users cu ON cu.id = aa.created_by
       LEFT JOIN users uu ON uu.id = aa.updated_by
       WHERE u.id = ? AND u.role = 'admin'
       LIMIT 1`
    )
    .get(userId) as any;

  if (!meta) return null;

  const workspaceStats = computeAdminWorkspaceStats(ctx.userId);

  return {
    id: ctx.userId,
    adminCode: ctx.adminCode,
    username: ctx.username,
    fullName: ctx.fullName,
    email: ctx.email,
    mobile: ctx.mobile,
    department: ctx.department,
    designation: ctx.designation,
    bio: ctx.bio,
    isActive: ctx.isActive,
    isSuperAdmin: ctx.isSuperAdmin,
    dataScope: ctx.dataScope,
    lastLoginAt: ctx.lastLoginAt,
    lastLoginIp: ctx.lastLoginIp,
    createdBy: meta.created_by ?? null,
    createdByName: meta.created_by_name || null,
    updatedBy: meta.updated_by ?? null,
    updatedByName: meta.updated_by_name || null,
    createdAt: meta.created_at,
    updatedAt: meta.updated_at || meta.created_at,
    assignedModules: ctx.assignedModules,
    permissions: ctx.permissions,
    preferences: ctx.preferences,
    activityCount: workspaceStats.activityCount,
    workspaceStats,
  };
}

function listAllAdminAccounts(): AdminAccountRecord[] {
  const rows = sqlite
    .prepare(
      `SELECT u.id
       FROM users u
       LEFT JOIN admin_accounts aa ON aa.user_id = u.id
       WHERE u.role = 'admin'
       ORDER BY COALESCE(aa.is_super_admin, 0) DESC, u.id ASC`
    )
    .all() as Array<{ id: number }>;

  const result: AdminAccountRecord[] = [];
  for (const row of rows) {
    const rec = fetchAdminAccountRecord(row.id);
    if (rec) result.push(rec);
  }
  return result;
}

function countActiveSuperAdmins(excludeUserId?: number): number {
  const row = excludeUserId
    ? (sqlite
        .prepare(
          `SELECT COUNT(*) as c
           FROM users u
           JOIN admin_accounts aa ON aa.user_id = u.id
           WHERE u.role = 'admin' AND u.is_active = 1 AND aa.is_super_admin = 1 AND u.id != ?`
        )
        .get(excludeUserId) as { c: number })
    : (sqlite
        .prepare(
          `SELECT COUNT(*) as c
           FROM users u
           JOIN admin_accounts aa ON aa.user_id = u.id
           WHERE u.role = 'admin' AND u.is_active = 1 AND aa.is_super_admin = 1`
        )
        .get() as { c: number });
  return Number(row?.c || 0);
}

export function registerMultiAdminRoutes(router: Router) {
  // =========================================================================
  // 1. SELF-SERVICE ADMIN CONTEXT, PROFILE & INDIVIDUAL PREFERENCES
  //    Accessible to any active logged-in admin strictly for their OWN account
  // =========================================================================
  const meRouter = Router();
  meRouter.use(requireAuth, requireRole('admin'), attachAdminContext);

  // GET /api/admin/me/context
  meRouter.get('/context', (req: AuthedRequest, res) => {
    const ctx = req.adminContext!;
    res.json({
      admin: {
        id: ctx.userId,
        adminCode: ctx.adminCode,
        username: ctx.username,
        fullName: ctx.fullName,
        email: ctx.email,
        mobile: ctx.mobile,
        department: ctx.department,
        designation: ctx.designation,
        bio: ctx.bio,
        isSuperAdmin: ctx.isSuperAdmin,
        dataScope: ctx.dataScope,
        lastLoginAt: ctx.lastLoginAt,
        lastLoginIp: ctx.lastLoginIp,
        assignedModules: ctx.assignedModules,
        permissions: ctx.permissions,
        preferences: ctx.preferences,
        allowedTabs: getAllowedAdminTabs(ctx),
      },
      workspaceAdminId: req.workspaceAdminId ?? ctx.userId,
      isWorkspaceSwitched: Boolean(req.isWorkspaceSwitched),
      moduleDefinitions: ADMIN_MODULE_DEFINITIONS,
    });
  });

  // PUT /api/admin/me/profile — Update own admin profile
  meRouter.put('/profile', (req: AuthedRequest, res) => {
    const ctx = req.adminContext!;
    const fullName = String(req.body?.fullName ?? ctx.fullName).trim().slice(0, 120);
    const email = String(req.body?.email ?? ctx.email).trim().toLowerCase().slice(0, 160);
    const mobile = String(req.body?.mobile ?? ctx.mobile).trim().slice(0, 40);
    const department = String(req.body?.department ?? ctx.department).trim().slice(0, 100);
    const designation = String(req.body?.designation ?? ctx.designation).trim().slice(0, 100);
    const bio = String(req.body?.bio ?? ctx.bio).trim().slice(0, 400);

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (email) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (ctx.isSuperAdmin && email !== getDeveloperSuperAdminEmail()) {
        res.status(400).json({
          error: 'The developer Super Admin email address cannot be changed from profile settings.',
        });
        return;
      }
      if (!ctx.isSuperAdmin && isDeveloperSuperAdminUser(email)) {
        res.status(403).json({
          error: 'This email address is reserved for the developer account.',
        });
        return;
      }
      const duplicate = sqlite
        .prepare(
          `SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ? LIMIT 1`
        )
        .get(email, ctx.userId);
      if (duplicate) {
        res.status(409).json({
          error: 'Another account is already using this email address.',
        });
        return;
      }
    }

    const beforeSnapshot = {
      fullName: ctx.fullName,
      email: ctx.email,
      mobile: ctx.mobile,
      department: ctx.department,
      designation: ctx.designation,
      bio: ctx.bio,
    };

    const nowIso = new Date().toISOString();
    runWithDbRetry(() => {
      const tx = sqlite.transaction(() => {
        sqlite
          .prepare(`UPDATE users SET full_name = ?, email = ?, mobile = ? WHERE id = ?`)
          .run(fullName, email, mobile, ctx.userId);
        sqlite
          .prepare(
            `UPDATE admin_accounts
             SET department = ?, designation = ?, bio = ?, updated_by = ?, updated_at = ?
             WHERE user_id = ?`
          )
          .run(
            department || 'Administration',
            designation || (ctx.isSuperAdmin ? 'Super Administrator' : 'Administrator'),
            bio,
            ctx.userId,
            nowIso,
            ctx.userId
          );
      });
      tx();
    });

    invalidateAdminContextCache(ctx.userId);
    const updated = loadAdminContext(ctx.userId)!;

    recordAuditEvent({
      req,
      adminId: ctx.userId,
      actionType: 'UPDATED',
      action: 'Updated Admin Profile',
      module: 'Preferences',
      entityType: 'admin_profile',
      entityId: ctx.userId,
      entityLabel: `${updated.fullName} (${updated.adminCode})`,
      details: `Admin "${updated.fullName}" (${updated.adminCode}) updated their personal profile information.`,
      beforeData: beforeSnapshot,
      afterData: {
        fullName: updated.fullName,
        email: updated.email,
        mobile: updated.mobile,
        department: updated.department,
        designation: updated.designation,
        bio: updated.bio,
      },
    });

    res.json({
      success: true,
      profile: {
        fullName: updated.fullName,
        email: updated.email,
        mobile: updated.mobile,
        department: updated.department,
        designation: updated.designation,
        bio: updated.bio,
      },
    });
  });

  // PUT /api/admin/me/preferences — Save own individual preferences
  meRouter.put('/preferences', (req: AuthedRequest, res) => {
    const ctx = req.adminContext!;
    const beforePrefs = ctx.preferences;
    const allowedTabs = getAllowedAdminTabs(ctx);

    const updatedPrefs = saveAdminPreferences(
      ctx.userId,
      req.body || {},
      allowedTabs
    );

    recordAuditEvent({
      req,
      adminId: ctx.userId,
      actionType: 'UPDATED',
      action: 'Updated Admin Preferences',
      module: 'Preferences',
      entityType: 'admin_preferences',
      entityId: ctx.userId,
      entityLabel: `${ctx.fullName} (${ctx.adminCode})`,
      details: `Admin "${ctx.fullName}" (${ctx.adminCode}) updated personal workspace preferences (theme: ${updatedPrefs.themeMode}, layout: ${updatedPrefs.dashboardLayout}, landing: ${updatedPrefs.defaultLandingPage}, language: ${updatedPrefs.language}).`,
      beforeData: beforePrefs,
      afterData: updatedPrefs,
    });

    res.json({ success: true, preferences: updatedPrefs });
  });

  router.use('/admin/me', meRouter);

  // =========================================================================
  // 2. SUPER ADMIN CONTROL PANEL ROUTES (/api/admin/admins/*)
  //    Strictly protected by requireSuperAdmin
  // =========================================================================
  const superRouter = Router();
  superRouter.use(
    requireAuth,
    requireRole('admin'),
    attachAdminContext,
    requireSuperAdmin
  );

  // GET /api/admin/admins/meta — Module catalog + role presets + next admin code
  superRouter.get('/meta', (_req: AuthedRequest, res) => {
    const existingCodes = (
      sqlite.prepare(`SELECT admin_code FROM admin_accounts`).all() as Array<{
        admin_code: string;
      }>
    ).map((r) => r.admin_code);

    res.json({
      modules: ADMIN_MODULE_DEFINITIONS,
      presets: ADMIN_ROLE_PRESETS,
      nextAdminCode: generateAdminCode(existingCodes, false),
      nextSuperAdminCode: generateAdminCode(existingCodes, true),
    });
  });

  // GET /api/admin/admins — List all admin accounts with permissions, preferences & workspace stats
  superRouter.get('/', (_req: AuthedRequest, res) => {
    const admins = listAllAdminAccounts();
    const totalStorageBytes = admins.reduce(
      (sum, a) => sum + Number(a.workspaceStats?.storageBytes || 0),
      0
    );
    res.json({
      admins,
      summary: {
        totalAdmins: admins.length,
        activeAdmins: admins.filter((a) => a.isActive).length,
        superAdmins: admins.filter((a) => a.isSuperAdmin).length,
        scopedAdmins: admins.filter((a) => !a.isSuperAdmin).length,
        totalStorageBytes,
      },
      modules: ADMIN_MODULE_DEFINITIONS,
      presets: ADMIN_ROLE_PRESETS,
    });
  });

  // GET /api/admin/admins/:id/workspace-stats — Separate storage and data statistics for an Admin workspace
  superRouter.get('/:id/workspace-stats', (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const target = fetchAdminAccountRecord(targetId);
    if (!target) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }
    res.json({
      adminId: target.id,
      adminCode: target.adminCode,
      fullName: target.fullName,
      workspaceStats: target.workspaceStats,
    });
  });

  // POST /api/admin/admins — Create a new Admin account with its own isolated independent workspace
  superRouter.post('/', async (req: AuthedRequest, res) => {
    const actor = req.adminContext!;
    const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
    const username = String(req.body?.username || '').trim().toLowerCase().slice(0, 60);
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
    const mobile = String(req.body?.mobile || '').trim().slice(0, 40);
    const password = String(req.body?.password || '');
    const department = String(req.body?.department || 'Administration').trim().slice(0, 100);
    const designation = String(req.body?.designation || '').trim().slice(0, 100);
    const bio = String(req.body?.bio || '').trim().slice(0, 400);
    const requestedSuperAdmin = Boolean(req.body?.isSuperAdmin);
    if (requestedSuperAdmin) {
      res.status(403).json({
        error:
          'Super Admin Portal access is exclusively reserved for the developer account and cannot be granted to other users.',
      });
      return;
    }
    if (isDeveloperSuperAdminUser(email)) {
      res.status(409).json({
        error: 'This email address is exclusively reserved for the developer account.',
      });
      return;
    }
    const isSuperAdmin = false;
    // Multi-tenant rule: every non-Super Admin strictly operates in their own isolated workspace
    const dataScope: AdminDataScope = 'own';

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Administrator full name must be at least 2 characters.' });
      return;
    }
    if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
      res.status(400).json({
        error:
          'Login ID / username must be 3–50 characters and contain only letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'A valid unique email address is required for each admin.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Admin password must be at least 8 characters long.' });
      return;
    }

    const dupUsername = sqlite
      .prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1`)
      .get(username);
    if (dupUsername) {
      res.status(409).json({
        error: `Login ID "${username}" is already in use. Choose a unique login ID.`,
      });
      return;
    }
    const dupEmail = sqlite
      .prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`)
      .get(email);
    if (dupEmail) {
      res.status(409).json({
        error: `Email "${email}" is already registered to another account.`,
      });
      return;
    }

    const existingCodes = (
      sqlite.prepare(`SELECT admin_code FROM admin_accounts`).all() as Array<{
        admin_code: string;
      }>
    ).map((r) => r.admin_code);
    const adminCode = generateAdminCode(existingCodes, isSuperAdmin);
    const passwordHash = await hashPasswordAsync(password);
    const nowIso = new Date().toISOString();

    const normalizedPerms = resolveNewAdminPermissionsMap(req.body?.permissions, isSuperAdmin);
    const allowedTabs = getAllowedAdminTabs({
      isSuperAdmin,
      permissions: normalizedPerms,
    });
    const fallbackLanding = resolveDefaultLandingTab(
      { isSuperAdmin, permissions: normalizedPerms },
      req.body?.preferences?.defaultLandingPage
    );

    let createdUserId = 0;
    runWithDbRetry(() => {
      const tx = sqlite.transaction(() => {
        const uRes = sqlite
          .prepare(
            `INSERT INTO users (username, password_hash, role, full_name, email, mobile, is_active, created_at)
             VALUES (?, ?, 'admin', ?, ?, ?, 1, ?)`
          )
          .run(username, passwordHash, fullName, email, mobile, nowIso);
        createdUserId = Number(uRes.lastInsertRowid);

        sqlite
          .prepare(
            `INSERT INTO admin_accounts (
               user_id, admin_code, is_super_admin, data_scope, department, designation, bio,
               created_by, updated_by, created_at, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            createdUserId,
            adminCode,
            isSuperAdmin ? 1 : 0,
            dataScope,
            department || 'Administration',
            designation || 'Administrator',
            bio,
            actor.userId,
            actor.userId,
            nowIso,
            nowIso
          );

        saveAdminModulePermissions(createdUserId, normalizedPerms, isSuperAdmin, actor.userId);
      });
      tx();
    });

    // Provision independent workspace settings, branding & theme rows for this Admin
    ensureAdminWorkspaceInitialized(createdUserId);

    const initialPrefs = req.body?.preferences
      ? {
          ...req.body.preferences,
          defaultLandingPage: req.body.preferences.defaultLandingPage || fallbackLanding,
        }
      : getDefaultAdminPreferences(fallbackLanding);
    saveAdminPreferences(createdUserId, initialPrefs, allowedTabs);
    invalidateAdminContextCache(createdUserId);

    const createdRecord = fetchAdminAccountRecord(createdUserId)!;

    recordAuditEvent({
      req,
      adminId: actor.userId,
      actionType: 'ADDED',
      action: 'Created Admin Account & Independent Workspace',
      module: 'Super Admin Control',
      entityType: 'admin_account',
      entityId: createdRecord.id,
      entityLabel: `${createdRecord.fullName} (${createdRecord.adminCode})`,
      details: `Created Admin account "${createdRecord.fullName}" (${createdRecord.adminCode}, @${createdRecord.username}) with its own completely isolated independent workspace and ${createdRecord.assignedModules.length} assigned module(s).`,
      afterData: {
        adminCode: createdRecord.adminCode,
        username: createdRecord.username,
        fullName: createdRecord.fullName,
        email: createdRecord.email,
        isSuperAdmin: createdRecord.isSuperAdmin,
        dataScope: createdRecord.dataScope,
        assignedModules: createdRecord.assignedModules,
      },
    });

    res.status(201).json({ admin: createdRecord });
  });

  // PUT /api/admin/admins/:id — Edit Admin profile, role, modules & permissions
  superRouter.put('/:id', (req: AuthedRequest, res) => {
    const actor = req.adminContext!;
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid admin account ID.' });
      return;
    }

    const before = fetchAdminAccountRecord(targetId);
    if (!before) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    const fullName = String(req.body?.fullName ?? before.fullName).trim().slice(0, 120);
    const email = String(req.body?.email ?? before.email).trim().toLowerCase().slice(0, 160);
    const mobile = String(req.body?.mobile ?? before.mobile).trim().slice(0, 40);
    const department = String(req.body?.department ?? before.department).trim().slice(0, 100);
    const designation = String(req.body?.designation ?? before.designation).trim().slice(0, 100);
    const bio = String(req.body?.bio ?? before.bio).trim().slice(0, 400);
    const targetIsDeveloper = isDeveloperSuperAdminUser(before.email);
    if (!targetIsDeveloper && req.body?.isSuperAdmin === true) {
      res.status(403).json({
        error:
          'Super Admin Portal access is exclusively reserved for the developer account and cannot be granted to other users.',
      });
      return;
    }
    if (targetIsDeveloper && req.body?.isSuperAdmin === false) {
      res.status(400).json({
        error: 'Cannot remove Super Admin privileges from the primary developer account.',
      });
      return;
    }
    if (targetIsDeveloper && email !== getDeveloperSuperAdminEmail()) {
      res.status(400).json({
        error: 'The primary developer Super Admin email cannot be modified.',
      });
      return;
    }
    if (!targetIsDeveloper && isDeveloperSuperAdminUser(email)) {
      res.status(403).json({
        error: 'This email address is exclusively reserved for the developer account.',
      });
      return;
    }

    const nextSuperAdmin = targetIsDeveloper;
    // Regular admins always remain strictly isolated to their own workspace ('own')
    const nextDataScope: AdminDataScope = nextSuperAdmin ? 'all' : 'own';

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    const dupEmail = sqlite
      .prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ? LIMIT 1`)
      .get(email, targetId);
    if (dupEmail) {
      res.status(409).json({ error: `Email "${email}" is already used by another user.` });
      return;
    }

    if (before.isSuperAdmin && !nextSuperAdmin && countActiveSuperAdmins(targetId) === 0) {
      res.status(400).json({
        error: 'Cannot remove Super Admin privileges from the only active Super Administrator.',
      });
      return;
    }

    const nextPermissionsInput =
      req.body?.permissions !== undefined ? req.body.permissions : before.permissions;
    const normalizedPerms = normalizePermissionsMap(nextPermissionsInput, nextSuperAdmin);
    const nowIso = new Date().toISOString();

    runWithDbRetry(() => {
      const tx = sqlite.transaction(() => {
        sqlite
          .prepare(`UPDATE users SET full_name = ?, email = ?, mobile = ? WHERE id = ?`)
          .run(fullName, email, mobile, targetId);

        sqlite
          .prepare(
            `UPDATE admin_accounts
             SET is_super_admin = ?, data_scope = ?, department = ?, designation = ?, bio = ?,
                 updated_by = ?, updated_at = ?
             WHERE user_id = ?`
          )
          .run(
            nextSuperAdmin ? 1 : 0,
            nextDataScope,
            department || 'Administration',
            designation || (nextSuperAdmin ? 'Super Administrator' : 'Administrator'),
            bio,
            actor.userId,
            nowIso,
            targetId
          );

        saveAdminModulePermissions(targetId, normalizedPerms, nextSuperAdmin, actor.userId);
      });
      tx();
    });

    const allowedTabs = getAllowedAdminTabs({
      isSuperAdmin: nextSuperAdmin,
      permissions: normalizedPerms,
    });
    if (!allowedTabs.includes(before.preferences.defaultLandingPage)) {
      saveAdminPreferences(
        targetId,
        {
          ...before.preferences,
          defaultLandingPage: resolveDefaultLandingTab(
            { isSuperAdmin: nextSuperAdmin, permissions: normalizedPerms },
            null
          ),
        },
        allowedTabs
      );
    }

    invalidateAdminContextCache(targetId);
    const after = fetchAdminAccountRecord(targetId)!;

    const permsChanged =
      JSON.stringify(before.permissions) !== JSON.stringify(after.permissions) ||
      before.isSuperAdmin !== after.isSuperAdmin ||
      before.dataScope !== after.dataScope;

    recordAuditEvent({
      req,
      adminId: actor.userId,
      actionType: 'EDITED',
      action: permsChanged
        ? 'Updated Admin Permissions & Modules'
        : 'Updated Admin Account',
      module: 'Super Admin Control',
      entityType: 'admin_account',
      entityId: after.id,
      entityLabel: `${after.fullName} (${after.adminCode})`,
      details: permsChanged
        ? `Updated role/module permissions for "${after.fullName}" (${after.adminCode}). Assigned modules: ${after.assignedModules.join(', ') || 'None'}.`
        : `Updated administrator account details for "${after.fullName}" (${after.adminCode}).`,
      beforeData: {
        fullName: before.fullName,
        email: before.email,
        isSuperAdmin: before.isSuperAdmin,
        dataScope: before.dataScope,
        assignedModules: before.assignedModules,
        permissions: before.permissions,
      },
      afterData: {
        fullName: after.fullName,
        email: after.email,
        isSuperAdmin: after.isSuperAdmin,
        dataScope: after.dataScope,
        assignedModules: after.assignedModules,
        permissions: after.permissions,
      },
    });

    res.json({ admin: after });
  });

  // POST /api/admin/admins/:id/toggle-status — Activate / Deactivate / Suspend Admin
  superRouter.post('/:id/toggle-status', (req: AuthedRequest, res) => {
    const actor = req.adminContext!;
    const targetId = Number(req.params.id);
    const before = fetchAdminAccountRecord(targetId);
    if (!before) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    const nextActive =
      typeof req.body?.isActive === 'boolean' ? req.body.isActive : !before.isActive;

    if (!nextActive && (targetId === actor.userId || isDeveloperSuperAdminUser(before.email))) {
      res.status(400).json({ error: 'You cannot deactivate the primary developer Super Admin account.' });
      return;
    }
    if (!nextActive && before.isSuperAdmin && countActiveSuperAdmins(targetId) === 0) {
      res.status(400).json({
        error: 'Cannot deactivate the only active Super Administrator.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    runWithDbRetry(() => {
      sqlite.prepare(`UPDATE users SET is_active = ? WHERE id = ?`).run(nextActive ? 1 : 0, targetId);
      sqlite
        .prepare(`UPDATE admin_accounts SET updated_by = ?, updated_at = ? WHERE user_id = ?`)
        .run(actor.userId, nowIso, targetId);
    });

    invalidateAdminContextCache(targetId);
    const after = fetchAdminAccountRecord(targetId)!;

    recordAuditEvent({
      req,
      adminId: actor.userId,
      actionType: 'UPDATED',
      action: nextActive ? 'Activated Admin Account' : 'Suspended Admin Account',
      module: 'Super Admin Control',
      entityType: 'admin_account',
      entityId: after.id,
      entityLabel: `${after.fullName} (${after.adminCode})`,
      details: `${nextActive ? 'Activated' : 'Deactivated/suspended'} admin account "${after.fullName}" (${after.adminCode}).`,
      beforeData: { isActive: before.isActive },
      afterData: { isActive: after.isActive },
    });

    res.json({ admin: after });
  });

  // POST /api/admin/admins/:id/reset-password — Super Admin resets another admin's password
  superRouter.post('/:id/reset-password', async (req: AuthedRequest, res) => {
    const actor = req.adminContext!;
    const targetId = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New admin password must be at least 8 characters.' });
      return;
    }

    const target = fetchAdminAccountRecord(targetId);
    if (!target) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    const hash = await hashPasswordAsync(newPassword);
    const nowIso = new Date().toISOString();
    runWithDbRetry(() => {
      sqlite.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hash, targetId);
      sqlite
        .prepare(`UPDATE admin_accounts SET updated_by = ?, updated_at = ? WHERE user_id = ?`)
        .run(actor.userId, nowIso, targetId);
    });

    invalidateAdminContextCache(targetId);

    recordAuditEvent({
      req,
      adminId: actor.userId,
      actionType: 'RESET',
      action: 'Reset Admin Password',
      module: 'Super Admin Control',
      entityType: 'admin_account',
      entityId: target.id,
      entityLabel: `${target.fullName} (${target.adminCode})`,
      details: `Super Admin "${actor.fullName}" reset password for admin "${target.fullName}" (${target.adminCode}).`,
      afterData: { passwordReset: true, targetUsername: target.username },
    });

    res.json({
      success: true,
      message: `Password reset successfully for ${target.fullName} (${target.adminCode}).`,
    });
  });

  // PUT /api/admin/admins/:id/preferences — Super Admin manages an admin's individual preferences
  superRouter.put('/:id/preferences', (req: AuthedRequest, res) => {
    const actor = req.adminContext!;
    const targetId = Number(req.params.id);
    const before = fetchAdminAccountRecord(targetId);
    if (!before) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    const allowedTabs = getAllowedAdminTabs({
      isSuperAdmin: before.isSuperAdmin,
      permissions: before.permissions,
    });
    const updatedPrefs = saveAdminPreferences(targetId, req.body || {}, allowedTabs);

    recordAuditEvent({
      req,
      adminId: actor.userId,
      actionType: 'UPDATED',
      action: 'Managed Admin Preferences',
      module: 'Super Admin Control',
      entityType: 'admin_preferences',
      entityId: targetId,
      entityLabel: `${before.fullName} (${before.adminCode})`,
      details: `Super Admin "${actor.fullName}" updated workspace preferences for "${before.fullName}" (${before.adminCode}).`,
      beforeData: before.preferences,
      afterData: updatedPrefs,
    });

    res.json({
      success: true,
      admin: fetchAdminAccountRecord(targetId),
      preferences: updatedPrefs,
    });
  });

  // GET /api/admin/admins/:id/activity — View individual admin workspace activity logs & login info
  superRouter.get('/:id/activity', (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const target = fetchAdminAccountRecord(targetId);
    if (!target) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 40)));
    const rows = sqlite
      .prepare(
        `SELECT id, actor_user_id as actorUserId, actor_name as actorName,
                actor_identifier as actorIdentifier, actor_role as actorRole,
                action_type as actionType, action, module, entity_type as entityType,
                entity_id as entityId, entity_label as entityLabel, details,
                ip_address as ipAddress, device_info as deviceInfo, status,
                created_at as createdAt
         FROM activity_logs
         WHERE admin_id = ? OR (admin_id IS NULL AND actor_user_id = ?)
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(targetId, targetId, limit);

    res.json({
      admin: {
        id: target.id,
        adminCode: target.adminCode,
        fullName: target.fullName,
        username: target.username,
        email: target.email,
        lastLoginAt: target.lastLoginAt,
        lastLoginIp: target.lastLoginIp,
        isActive: target.isActive,
        isSuperAdmin: target.isSuperAdmin,
        workspaceStats: target.workspaceStats,
      },
      logs: rows,
    });
  });

  // DELETE /api/admin/admins/:id — Permanently delete a secondary admin account and its isolated workspace
  superRouter.delete('/:id', (req: AuthedRequest, res) => {
    const actor = req.adminContext!;
    const targetId = Number(req.params.id);
    const target = fetchAdminAccountRecord(targetId);
    if (!target) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    if (targetId === actor.userId || isDeveloperSuperAdminUser(target.email)) {
      res.status(400).json({ error: 'You cannot delete the primary developer Super Admin account.' });
      return;
    }
    if (target.isSuperAdmin && countActiveSuperAdmins(targetId) === 0) {
      res.status(400).json({ error: 'Cannot delete the only active Super Administrator.' });
      return;
    }

    runWithDbRetry(() => {
      const tx = sqlite.transaction(() => {
        // Delete all student & teacher user accounts belonging exclusively to this Admin's workspace
        const memberUserRows = sqlite
          .prepare(
            `SELECT user_id FROM students WHERE admin_id = ?
             UNION
             SELECT user_id FROM teachers WHERE admin_id = ?`
          )
          .all(targetId, targetId) as Array<{ user_id: number }>;

        // Clean up workspace-owned records cleanly without touching any other Admin's data
        sqlite.prepare(`DELETE FROM html_imports WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM results WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM examinations WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM questions WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM question_banks WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM subjects WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM question_images WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM password_reset_requests WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM deleted_record_snapshots WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM admin_settings WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM admin_application_settings WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM admin_theme_settings WHERE admin_id = ?`).run(targetId);
        sqlite.prepare(`DELETE FROM admin_branding_assets WHERE admin_id = ?`).run(targetId);

        const delUser = sqlite.prepare(`DELETE FROM users WHERE id = ?`);
        for (const member of memberUserRows) {
          delUser.run(member.user_id);
        }

        sqlite.prepare(`DELETE FROM users WHERE id = ? AND role = 'admin'`).run(targetId);
      });
      tx();
    });

    invalidateAdminContextCache(targetId);
    appCache.invalidatePrefix(`branding:config:${targetId}`);
    appCache.invalidatePrefix(`admin:dashboard:${targetId}`);
    appCache.invalidatePrefix(`subjects:list:${targetId}`);
    appCache.invalidatePrefix(`student:leaderboard:${targetId}`);

    recordAuditEvent({
      req,
      adminId: actor.userId,
      actionType: 'DELETED',
      action: 'Deleted Admin Account & Workspace',
      module: 'Super Admin Control',
      entityType: 'admin_account',
      entityId: target.id,
      entityLabel: `${target.fullName} (${target.adminCode})`,
      details: `Super Admin "${actor.fullName}" permanently deleted admin account "${target.fullName}" (${target.adminCode}, @${target.username}) and its isolated workspace data.`,
      beforeData: {
        adminCode: target.adminCode,
        username: target.username,
        fullName: target.fullName,
        email: target.email,
        isSuperAdmin: target.isSuperAdmin,
        dataScope: target.dataScope,
        assignedModules: target.assignedModules,
        workspaceStats: target.workspaceStats,
      },
      afterData: null,
    });

    res.json({
      success: true,
      message: `Admin account "${target.fullName}" (${target.adminCode}) and its workspace have been deleted.`,
    });
  });

  router.use('/admin/admins', superRouter);
}
