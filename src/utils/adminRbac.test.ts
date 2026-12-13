import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_MODULE_KEYS,
  canAccessAdminTab,
  canAccessOwnedRecord,
  createEmptyPermissionsMap,
  generateAdminCode,
  getAllowedAdminTabs,
  getAssignedModuleKeys,
  getDefaultAdminPreferences,
  hasAdminPermission,
  hasModuleAccess,
  normalizePermissionsMap,
  resolveDefaultLandingTab,
  sanitizeAdminPreferences,
} from './adminRbac';

test('Super Admin automatically receives full permissions and access to all tabs including super-admin', () => {
  const superCtx = {
    userId: 1,
    adminCode: 'SADM-001',
    isSuperAdmin: true,
    dataScope: 'all' as const,
    permissions: normalizePermissionsMap(null, true),
  };

  for (const mod of ADMIN_MODULE_KEYS) {
    assert.equal(hasModuleAccess(superCtx, mod), true);
    assert.equal(hasAdminPermission(superCtx, mod, 'view'), true);
    assert.equal(hasAdminPermission(superCtx, mod, 'add'), true);
    assert.equal(hasAdminPermission(superCtx, mod, 'edit'), true);
    assert.equal(hasAdminPermission(superCtx, mod, 'delete'), true);
    assert.equal(hasAdminPermission(superCtx, mod, 'publish'), true);
    assert.equal(hasAdminPermission(superCtx, mod, 'manage'), true);
  }
  assert.equal(canAccessAdminTab(superCtx, 'super-admin'), true);
  assert.equal(canAccessAdminTab(superCtx, 'preferences'), true);
  assert.equal(canAccessOwnedRecord(superCtx, 999), true);
});

test('Regular admin sees ONLY assigned modules and is strictly blocked from unassigned tabs and super-admin', () => {
  const adminACtx = {
    userId: 10,
    adminCode: 'ADM-1001',
    isSuperAdmin: false,
    dataScope: 'own' as const,
    permissions: normalizePermissionsMap({
      subjects: { view: true, add: true, edit: true, delete: true },
      question_papers: { view: true, add: true, edit: true },
    }),
  };

  assert.deepEqual(getAssignedModuleKeys(adminACtx), ['subjects', 'question_papers']);
  assert.equal(canAccessAdminTab(adminACtx, 'subjects'), true);
  assert.equal(canAccessAdminTab(adminACtx, 'questions'), true);
  assert.equal(canAccessAdminTab(adminACtx, 'pdf-to-test'), true);
  assert.equal(canAccessAdminTab(adminACtx, 'preferences'), true);

  // Unassigned modules & Super Admin must be inaccessible
  assert.equal(canAccessAdminTab(adminACtx, 'students'), false);
  assert.equal(canAccessAdminTab(adminACtx, 'teachers'), false);
  assert.equal(canAccessAdminTab(adminACtx, 'exams'), false);
  assert.equal(canAccessAdminTab(adminACtx, 'results'), false);
  assert.equal(canAccessAdminTab(adminACtx, 'settings'), false);
  assert.equal(canAccessAdminTab(adminACtx, 'activity-logs'), false);
  assert.equal(canAccessAdminTab(adminACtx, 'super-admin'), false);

  // Default landing page automatically resolves to first assigned module when dashboard is unassigned
  assert.equal(resolveDefaultLandingTab(adminACtx, 'dashboard'), 'subjects');
  assert.equal(resolveDefaultLandingTab(adminACtx, 'questions'), 'questions');
});

test('View-only admin cannot add, edit, delete, publish, or manage records', () => {
  const viewOnlyCtx = {
    userId: 11,
    adminCode: 'ADM-1002',
    isSuperAdmin: false,
    dataScope: 'all' as const,
    permissions: normalizePermissionsMap({
      tests: { view: true },
      results: { view: true },
    }),
  };

  assert.equal(hasAdminPermission(viewOnlyCtx, 'tests', 'view'), true);
  assert.equal(hasAdminPermission(viewOnlyCtx, 'tests', 'add'), false);
  assert.equal(hasAdminPermission(viewOnlyCtx, 'tests', 'edit'), false);
  assert.equal(hasAdminPermission(viewOnlyCtx, 'tests', 'delete'), false);
  assert.equal(hasAdminPermission(viewOnlyCtx, 'tests', 'publish'), false);
  assert.equal(hasAdminPermission(viewOnlyCtx, 'tests', 'manage'), false);

  assert.equal(hasAdminPermission(viewOnlyCtx, 'results', 'view'), true);
  assert.equal(hasAdminPermission(viewOnlyCtx, 'results', 'delete'), false);
  assert.equal(hasAdminPermission(viewOnlyCtx, 'subjects', 'view'), false);
});

test('Independent workspace isolation enforces strict cross-admin record ownership for all regular admins', async () => {
  const { resolveWorkspaceContext } = await import('./adminRbac');

  const admin1Ctx = {
    userId: 42,
    adminCode: 'ADM-1005',
    isSuperAdmin: false,
    dataScope: 'own' as const,
    permissions: createEmptyPermissionsMap(),
  };

  assert.equal(canAccessOwnedRecord(admin1Ctx, 42), true);
  assert.equal(canAccessOwnedRecord(admin1Ctx, 1), false);
  assert.equal(canAccessOwnedRecord(admin1Ctx, 43), false);
  assert.equal(canAccessOwnedRecord(admin1Ctx, null), false);

  // Even if dataScope were 'all' on a non-Super-Admin, strict tenant isolation still blocks cross-admin records
  const spoofedScopeCtx = { ...admin1Ctx, dataScope: 'all' as const };
  assert.equal(canAccessOwnedRecord(spoofedScopeCtx, 1), false);
  assert.equal(canAccessOwnedRecord(spoofedScopeCtx, 42), true);

  // Regular Admin workspace resolution: locked to own workspace, spoofing another Admin ID is forbidden
  const ownDefault = resolveWorkspaceContext({ userId: 42, isSuperAdmin: false });
  assert.equal(ownDefault.effectiveAdminId, 42);
  assert.equal(ownDefault.forbidden, false);
  assert.equal(ownDefault.isWorkspaceSwitched, false);

  const spoofAttempt = resolveWorkspaceContext({
    userId: 42,
    isSuperAdmin: false,
    requestedWorkspaceAdminId: 43,
    targetAdminExists: true,
  });
  assert.equal(spoofAttempt.forbidden, true);
  assert.equal(spoofAttempt.effectiveAdminId, 42);

  // Super Admin workspace resolution: defaults to own, may inspect any valid Admin workspace
  const superSwitch = resolveWorkspaceContext({
    userId: 1,
    isSuperAdmin: true,
    requestedWorkspaceAdminId: 42,
    targetAdminExists: true,
  });
  assert.equal(superSwitch.forbidden, false);
  assert.equal(superSwitch.invalidTarget, false);
  assert.equal(superSwitch.isWorkspaceSwitched, true);
  assert.equal(superSwitch.effectiveAdminId, 42);

  const superInvalid = resolveWorkspaceContext({
    userId: 1,
    isSuperAdmin: true,
    requestedWorkspaceAdminId: 9999,
    targetAdminExists: false,
  });
  assert.equal(superInvalid.invalidTarget, true);
  assert.equal(superInvalid.effectiveAdminId, 1);
});

test('Preferences sanitization enforces valid enum values and allowed landing pages', () => {
  const defaults = getDefaultAdminPreferences('subjects');
  const allowed = getAllowedAdminTabs({
    isSuperAdmin: false,
    permissions: normalizePermissionsMap({ subjects: { view: true } }),
  });

  const sanitized = sanitizeAdminPreferences(
    {
      themeMode: 'dark',
      dashboardLayout: 'compact',
      language: 'hi',
      tableDensity: 'compact',
      tableRowsPerPage: 50,
      defaultLandingPage: 'super-admin', // disallowed!
      showCreatorColumn: false,
      notifications: {
        emailAlerts: false,
        examScheduled: true,
        absentAlerts: false,
        passwordResetRequests: false,
        securityAlerts: true,
        dailyDigest: true,
      },
    },
    defaults,
    allowed
  );

  assert.equal(sanitized.themeMode, 'dark');
  assert.equal(sanitized.dashboardLayout, 'compact');
  assert.equal(sanitized.language, 'hi');
  assert.equal(sanitized.tableDensity, 'compact');
  assert.equal(sanitized.tableRowsPerPage, 50);
  assert.equal(sanitized.showCreatorColumn, false);
  assert.equal(sanitized.defaultLandingPage, 'subjects');
  assert.equal(sanitized.notifications.dailyDigest, true);
  assert.equal(sanitized.notifications.emailAlerts, false);
});

test('Admin code generator produces unique sequential codes', () => {
  assert.equal(generateAdminCode([], false), 'ADM-1001');
  assert.equal(generateAdminCode(['SADM-001', 'ADM-1001', 'ADM-1004'], false), 'ADM-1005');
  assert.equal(generateAdminCode(['SADM-001'], true), 'SADM-002');
});

test('Super Admin Portal authorization is exclusively restricted to the developer email', async () => {
  const {
    DEFAULT_DEVELOPER_SUPER_ADMIN_EMAIL,
    isDeveloperSuperAdminEmail,
    isAuthorizedDeveloperSuperAdmin,
  } = await import('./adminRbac');

  assert.equal(isDeveloperSuperAdminEmail(DEFAULT_DEVELOPER_SUPER_ADMIN_EMAIL), true);
  assert.equal(isDeveloperSuperAdminEmail('  AGHANGHAS08@GMAIL.COM  '), true);
  assert.equal(isDeveloperSuperAdminEmail('other.admin@supersonic.edu'), false);
  assert.equal(isDeveloperSuperAdminEmail(''), false);
  assert.equal(isDeveloperSuperAdminEmail(null), false);

  // Even with DB flag = true, non-developer email MUST be denied Super Admin access
  assert.equal(
    isAuthorizedDeveloperSuperAdmin({
      email: 'other.admin@supersonic.edu',
      isSuperAdminFlag: true,
    }),
    false
  );

  // Developer email with DB flag = true is authorized
  assert.equal(
    isAuthorizedDeveloperSuperAdmin({
      email: 'aghanghas08@gmail.com',
      isSuperAdminFlag: true,
    }),
    true
  );

  // Supports optional server-configured developer email override
  assert.equal(
    isAuthorizedDeveloperSuperAdmin({
      email: 'dev@custom.org',
      isSuperAdminFlag: true,
      configuredDeveloperEmail: 'dev@custom.org',
    }),
    true
  );
  assert.equal(
    isAuthorizedDeveloperSuperAdmin({
      email: 'aghanghas08@gmail.com',
      isSuperAdminFlag: true,
      configuredDeveloperEmail: 'dev@custom.org',
    }),
    false
  );

  // Non-email placeholders or empty quotes in env vars must fall back to default developer email
  const { resolveDeveloperSuperAdminEmail } = await import('./adminRbac');
  assert.equal(resolveDeveloperSuperAdminEmail('""'), DEFAULT_DEVELOPER_SUPER_ADMIN_EMAIL);
  assert.equal(
    resolveDeveloperSuperAdminEmail('MY_DEVELOPER_SUPER_ADMIN_EMAIL'),
    DEFAULT_DEVELOPER_SUPER_ADMIN_EMAIL
  );
  assert.equal(
    isAuthorizedDeveloperSuperAdmin({
      email: 'aghanghas08@gmail.com',
      isSuperAdminFlag: true,
      configuredDeveloperEmail: '""',
    }),
    true
  );
});

test('Newly provisioned standard Admin gets full access to all 11 modules & tabs EXCEPT super-admin', async () => {
  const {
    createDefaultAdminPermissionsMap,
    resolveNewAdminPermissionsMap,
    ALL_ADMIN_TAB_IDS,
  } = await import('./adminRbac');

  // Omitted or all-empty permissions default to full 11-module access
  const fromUndefined = resolveNewAdminPermissionsMap(undefined, false);
  const fromEmpty = resolveNewAdminPermissionsMap(createEmptyPermissionsMap(), false);
  const fullDefault = createDefaultAdminPermissionsMap();

  assert.deepEqual(fromUndefined, fullDefault);
  assert.deepEqual(fromEmpty, fullDefault);

  const ctx = { isSuperAdmin: false, permissions: fromUndefined };
  const tabs = getAllowedAdminTabs(ctx);

  // Every tab EXCEPT 'super-admin' must be accessible
  for (const tabId of ALL_ADMIN_TAB_IDS) {
    if (tabId === 'super-admin') {
      assert.equal(canAccessAdminTab(ctx, tabId), false);
      assert.equal(tabs.includes(tabId), false);
    } else {
      assert.equal(canAccessAdminTab(ctx, tabId), true, `Expected full admin to access tab ${tabId}`);
      assert.equal(tabs.includes(tabId), true);
    }
  }

  // Default landing page should be 'dashboard' (not trapped in 'preferences')
  assert.equal(resolveDefaultLandingTab(ctx), 'dashboard');

  // Explicit partial restriction chosen by Super Admin is still respected
  const customRestricted = resolveNewAdminPermissionsMap(
    { subjects: { view: true } },
    false
  );
  assert.equal(hasAdminPermission({ isSuperAdmin: false, permissions: customRestricted }, 'subjects', 'view'), true);
  assert.equal(hasAdminPermission({ isSuperAdmin: false, permissions: customRestricted }, 'students', 'view'), false);
});

