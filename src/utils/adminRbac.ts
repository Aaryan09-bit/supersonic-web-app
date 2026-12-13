export const DEFAULT_DEVELOPER_SUPER_ADMIN_EMAIL = 'aghanghas08@gmail.com';

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeDeveloperEmail(email: string | null | undefined): string {
  return String(email || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim()
    .toLowerCase();
}

export function resolveDeveloperSuperAdminEmail(
  configuredDeveloperEmail?: string | null
): string {
  const normalized = normalizeDeveloperEmail(configuredDeveloperEmail);
  if (normalized && SIMPLE_EMAIL_REGEX.test(normalized)) {
    return normalized;
  }
  return DEFAULT_DEVELOPER_SUPER_ADMIN_EMAIL;
}

export function isDeveloperSuperAdminEmail(
  email: string | null | undefined,
  configuredDeveloperEmail?: string | null
): boolean {
  const expected = resolveDeveloperSuperAdminEmail(configuredDeveloperEmail);
  const candidate = normalizeDeveloperEmail(email);
  return Boolean(expected) && candidate === expected;
}

/**
 * Strictly enforces that ONLY the developer's account is authorized to access
 * the Super Admin Portal, even if another account has an elevated DB flag.
 */
export function isAuthorizedDeveloperSuperAdmin(params: {
  email?: string | null;
  isSuperAdminFlag?: boolean;
  configuredDeveloperEmail?: string | null;
}): boolean {
  return (
    Boolean(params.isSuperAdminFlag) &&
    isDeveloperSuperAdminEmail(params.email, params.configuredDeveloperEmail)
  );
}

export type AdminModuleKey =
  | 'subjects'
  | 'students'
  | 'teachers'
  | 'tests'
  | 'test_scheduling'
  | 'question_papers'
  | 'attendance'
  | 'results'
  | 'reports'
  | 'settings'
  | 'audit_logs';

export type AdminPermissionAction =
  | 'view'
  | 'add'
  | 'edit'
  | 'delete'
  | 'publish'
  | 'manage';

export type AdminDataScope = 'all' | 'own';

export type AdminDashboardLayout =
  | 'standard'
  | 'compact'
  | 'analytics_first'
  | 'operations_first';

export type AdminThemeMode = 'light' | 'dark';

export type AdminLanguageCode = 'en' | 'en-GB' | 'hi';

export type AdminTableDensity = 'compact' | 'comfortable' | 'spacious';

export interface ModulePermissionSet {
  view: boolean;
  add: boolean;
  edit: boolean;
  delete: boolean;
  publish: boolean;
  manage: boolean;
}

export type AdminPermissionsMap = Record<AdminModuleKey, ModulePermissionSet>;

export interface AdminNotificationPreferences {
  emailAlerts: boolean;
  examScheduled: boolean;
  absentAlerts: boolean;
  passwordResetRequests: boolean;
  securityAlerts: boolean;
  dailyDigest: boolean;
}

export interface AdminPreferences {
  dashboardLayout: AdminDashboardLayout;
  themeMode: AdminThemeMode;
  defaultLandingPage: string;
  language: AdminLanguageCode;
  tableDensity: AdminTableDensity;
  tableRowsPerPage: number;
  showCreatorColumn: boolean;
  notifications: AdminNotificationPreferences;
}

export interface AdminAccessContext {
  userId: number;
  adminCode: string;
  isSuperAdmin: boolean;
  dataScope: AdminDataScope;
  permissions: AdminPermissionsMap;
}

export interface AdminModuleDefinition {
  key: AdminModuleKey;
  label: string;
  shortLabel: string;
  description: string;
  primaryTabId: string;
  supportedActions: AdminPermissionAction[];
}

export const ADMIN_PERMISSION_ACTIONS: AdminPermissionAction[] = [
  'view',
  'add',
  'edit',
  'delete',
  'publish',
  'manage',
];

export const ADMIN_MODULE_DEFINITIONS: AdminModuleDefinition[] = [
  {
    key: 'subjects',
    label: 'Subject Management',
    shortLabel: 'Subjects',
    description: 'Create, edit, archive, assign faculty to, and delete academic subjects.',
    primaryTabId: 'subjects',
    supportedActions: ['view', 'add', 'edit', 'delete', 'manage'],
  },
  {
    key: 'students',
    label: 'Student Management',
    shortLabel: 'Students',
    description: 'Register students, bulk CSV import, update profiles, reset passwords, and remove accounts.',
    primaryTabId: 'students',
    supportedActions: ['view', 'add', 'edit', 'delete', 'manage'],
  },
  {
    key: 'teachers',
    label: 'Teacher Management',
    shortLabel: 'Teachers',
    description: 'Manage faculty accounts, department assignments, student mentoring, and password resets.',
    primaryTabId: 'teachers',
    supportedActions: ['view', 'add', 'edit', 'delete', 'manage'],
  },
  {
    key: 'tests',
    label: 'Test Management',
    shortLabel: 'Tests',
    description: 'Create, edit, publish, and delete online MCQ examinations and test settings.',
    primaryTabId: 'exams',
    supportedActions: ['view', 'add', 'edit', 'delete', 'publish', 'manage'],
  },
  {
    key: 'test_scheduling',
    label: 'Test Scheduling',
    shortLabel: 'Scheduling',
    description: 'Schedule test dates, start times, 10-minute entry windows, rescheduling, and cancellations.',
    primaryTabId: 'exams',
    supportedActions: ['view', 'add', 'edit', 'delete', 'publish', 'manage'],
  },
  {
    key: 'question_papers',
    label: 'Question Paper Management',
    shortLabel: 'Question Papers',
    description: 'Manage Question Bank, PDF-to-Test extractor, HTML Exam Importer, and Answer Keys & Solutions.',
    primaryTabId: 'questions',
    supportedActions: ['view', 'add', 'edit', 'delete', 'publish', 'manage'],
  },
  {
    key: 'attendance',
    label: 'Attendance Management',
    shortLabel: 'Attendance',
    description: 'Monitor real-time test attendance, automatic 10-minute absent records, and entry locks.',
    primaryTabId: 'exams',
    supportedActions: ['view', 'manage'],
  },
  {
    key: 'results',
    label: 'Result Management',
    shortLabel: 'Results',
    description: 'Inspect student examination results, scorecards, topic diagnostics, and result exports.',
    primaryTabId: 'results',
    supportedActions: ['view', 'edit', 'delete', 'publish', 'manage'],
  },
  {
    key: 'reports',
    label: 'Reports & Analytics',
    shortLabel: 'Reports',
    description: 'Access institute dashboard KPIs, subject averages, performance trends, and analytical exports.',
    primaryTabId: 'dashboard',
    supportedActions: ['view', 'manage'],
  },
  {
    key: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    description: 'Configure institute leaderboard controls, password reset requests, and appearance branding.',
    primaryTabId: 'settings',
    supportedActions: ['view', 'edit', 'manage'],
  },
  {
    key: 'audit_logs',
    label: 'Audit Logs',
    shortLabel: 'Audit Logs',
    description: 'Inspect immutable admin/user activity logs, security events, and change history.',
    primaryTabId: 'activity-logs',
    supportedActions: ['view', 'manage'],
  },
];

export const ADMIN_MODULE_KEYS: AdminModuleKey[] = ADMIN_MODULE_DEFINITIONS.map(
  (m) => m.key
);

export const ADMIN_MODULE_MAP: Record<AdminModuleKey, AdminModuleDefinition> =
  Object.fromEntries(
    ADMIN_MODULE_DEFINITIONS.map((m) => [m.key, m])
  ) as Record<AdminModuleKey, AdminModuleDefinition>;

export function createEmptyModulePermissions(): ModulePermissionSet {
  return {
    view: false,
    add: false,
    edit: false,
    delete: false,
    publish: false,
    manage: false,
  };
}

export function createFullModulePermissions(): ModulePermissionSet {
  return {
    view: true,
    add: true,
    edit: true,
    delete: true,
    publish: true,
    manage: true,
  };
}

export function createEmptyPermissionsMap(): AdminPermissionsMap {
  const out = {} as AdminPermissionsMap;
  for (const key of ADMIN_MODULE_KEYS) {
    out[key] = createEmptyModulePermissions();
  }
  return out;
}

export function createFullPermissionsMap(): AdminPermissionsMap {
  const out = {} as AdminPermissionsMap;
  for (const key of ADMIN_MODULE_KEYS) {
    out[key] = createFullModulePermissions();
  }
  return out;
}

/**
 * Default permissions for every standard Admin account created by the Super Admin:
 * full view, add, edit, delete, publish, and manage permissions across all 11
 * administrative modules & settings, while keeping the Super Admin Module exclusive.
 */
export function createDefaultAdminPermissionsMap(): AdminPermissionsMap {
  return createFullPermissionsMap();
}

/**
 * Resolves permissions when provisioning a new Admin account.
 * If no explicit module permissions are selected (omitted or all-false), defaults
 * to full administrative access across all 11 modules instead of locking the admin
 * into "My Preferences" only.
 */
export function resolveNewAdminPermissionsMap(
  input?: Partial<Record<string, Partial<ModulePermissionSet>>> | null,
  isSuperAdmin = false
): AdminPermissionsMap {
  if (isSuperAdmin) {
    return createFullPermissionsMap();
  }
  if (!input || typeof input !== 'object') {
    return createDefaultAdminPermissionsMap();
  }
  const normalized = normalizePermissionsMap(input, false);
  const hasAnyEnabled = ADMIN_MODULE_KEYS.some((key) => {
    const m = normalized[key];
    return Boolean(m.view || m.add || m.edit || m.delete || m.publish || m.manage);
  });
  return hasAnyEnabled ? normalized : createDefaultAdminPermissionsMap();
}

/**
 * Normalizes a partial permissions object into a complete, strictly typed AdminPermissionsMap.
 * Any write/publish/manage permission automatically ensures `view = true` so the module is reachable.
 */
export function normalizePermissionsMap(
  input?: Partial<Record<string, Partial<ModulePermissionSet>>> | null,
  isSuperAdmin = false
): AdminPermissionsMap {
  if (isSuperAdmin) {
    return createFullPermissionsMap();
  }
  const map = createEmptyPermissionsMap();
  if (!input || typeof input !== 'object') return map;

  for (const key of ADMIN_MODULE_KEYS) {
    const raw = input[key];
    if (!raw || typeof raw !== 'object') continue;
    const add = Boolean(raw.add);
    const edit = Boolean(raw.edit);
    const del = Boolean(raw.delete);
    const publish = Boolean(raw.publish);
    const manage = Boolean(raw.manage);
    const view = Boolean(raw.view) || add || edit || del || publish || manage;
    map[key] = {
      view,
      add: manage ? true : add,
      edit: manage ? true : edit,
      delete: manage ? true : del,
      publish: manage ? true : publish,
      manage,
    };
  }
  return map;
}

export interface AdminRolePreset {
  id: string;
  label: string;
  description: string;
  dataScope: AdminDataScope;
  permissions: Partial<Record<AdminModuleKey, Partial<ModulePermissionSet>>>;
}

export const ADMIN_ROLE_PRESETS: AdminRolePreset[] = [
  {
    id: 'full_admin',
    label: 'Full Portal Admin (Default)',
    description:
      'Complete independent workspace with all 11 modules, own records, own branding, and own settings (excludes Super Admin Control).',
    dataScope: 'own',
    permissions: createFullPermissionsMap(),
  },
  {
    id: 'content_manager',
    label: 'Academic Content Admin',
    description: 'Manages own subjects, question banks, PDF/HTML exam imports, and answer keys.',
    dataScope: 'own',
    permissions: {
      subjects: { view: true, add: true, edit: true, delete: true, manage: true },
      question_papers: { view: true, add: true, edit: true, delete: true, publish: true, manage: true },
    },
  },
  {
    id: 'exam_controller',
    label: 'Examination Controller',
    description: 'Schedules and publishes tests, monitors 10-min attendance, and oversees results in own workspace.',
    dataScope: 'own',
    permissions: {
      tests: { view: true, add: true, edit: true, delete: true, publish: true, manage: true },
      test_scheduling: { view: true, add: true, edit: true, delete: true, publish: true, manage: true },
      attendance: { view: true, manage: true },
      results: { view: true, edit: true, publish: true },
      reports: { view: true },
    },
  },
  {
    id: 'student_coordinator',
    label: 'Student & Faculty Coordinator',
    description: 'Manages own student admissions, teacher accounts, and attendance monitoring.',
    dataScope: 'own',
    permissions: {
      students: { view: true, add: true, edit: true, delete: true, manage: true },
      teachers: { view: true, add: true, edit: true, manage: true },
      attendance: { view: true },
      reports: { view: true },
    },
  },
  {
    id: 'readonly_auditor',
    label: 'Read-Only Auditor',
    description: 'View-only access to reports, results, attendance, and immutable audit logs in own workspace.',
    dataScope: 'own',
    permissions: {
      reports: { view: true },
      results: { view: true },
      attendance: { view: true },
      audit_logs: { view: true },
    },
  },
];

export function hasModuleAccess(
  ctx: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined,
  moduleKey: AdminModuleKey
): boolean {
  if (!ctx) return false;
  if (ctx.isSuperAdmin) return true;
  const mod = ctx.permissions?.[moduleKey];
  if (!mod) return false;
  return Boolean(
    mod.view || mod.add || mod.edit || mod.delete || mod.publish || mod.manage
  );
}

export function hasAdminPermission(
  ctx: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined,
  moduleKey: AdminModuleKey,
  action: AdminPermissionAction
): boolean {
  if (!ctx) return false;
  if (ctx.isSuperAdmin) return true;
  const mod = ctx.permissions?.[moduleKey];
  if (!mod) return false;
  if (mod.manage) return true;
  if (action === 'view') {
    return Boolean(
      mod.view || mod.add || mod.edit || mod.delete || mod.publish || mod.manage
    );
  }
  return Boolean(mod[action]);
}

export function hasAnyAdminPermission(
  ctx: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined,
  checks: Array<{ module: AdminModuleKey; action: AdminPermissionAction }>
): boolean {
  if (!ctx) return false;
  if (ctx.isSuperAdmin) return true;
  return checks.some((c) => hasAdminPermission(ctx, c.module, c.action));
}

export function getAssignedModuleKeys(
  ctx: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined
): AdminModuleKey[] {
  if (!ctx) return [];
  if (ctx.isSuperAdmin) return [...ADMIN_MODULE_KEYS];
  return ADMIN_MODULE_KEYS.filter((k) => hasModuleAccess(ctx, k));
}

export function canAccessAdminTab(
  ctx: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined,
  tabId: string
): boolean {
  if (!ctx) return false;
  if (tabId === 'preferences') return true;
  if (tabId === 'super-admin') return Boolean(ctx.isSuperAdmin);
  if (ctx.isSuperAdmin) return true;

  switch (tabId) {
    case 'dashboard':
      return hasModuleAccess(ctx, 'reports');
    case 'students':
      return hasModuleAccess(ctx, 'students');
    case 'teachers':
      return hasModuleAccess(ctx, 'teachers');
    case 'subjects':
      return hasModuleAccess(ctx, 'subjects');
    case 'pdf-to-test':
    case 'html-importer':
    case 'answer-keys':
    case 'questions':
      return hasModuleAccess(ctx, 'question_papers');
    case 'exams':
      return (
        hasModuleAccess(ctx, 'tests') ||
        hasModuleAccess(ctx, 'test_scheduling') ||
        hasModuleAccess(ctx, 'attendance')
      );
    case 'results':
      return hasModuleAccess(ctx, 'results') || hasModuleAccess(ctx, 'reports');
    case 'branding':
    case 'settings':
      return hasModuleAccess(ctx, 'settings');
    case 'activity-logs':
      return hasModuleAccess(ctx, 'audit_logs');
    default:
      return false;
  }
}

export const ALL_ADMIN_TAB_IDS = [
  'dashboard',
  'super-admin',
  'students',
  'teachers',
  'subjects',
  'pdf-to-test',
  'html-importer',
  'answer-keys',
  'questions',
  'exams',
  'results',
  'branding',
  'activity-logs',
  'settings',
  'preferences',
] as const;

export function getAllowedAdminTabs(
  ctx: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined
): string[] {
  return ALL_ADMIN_TAB_IDS.filter((tabId) => canAccessAdminTab(ctx, tabId));
}

export function resolveDefaultLandingTab(
  ctx: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined,
  preferredLandingPage?: string | null
): string {
  const allowed = getAllowedAdminTabs(ctx);
  if (preferredLandingPage && allowed.includes(preferredLandingPage)) {
    return preferredLandingPage;
  }
  const nonPref = allowed.filter((t) => t !== 'preferences');
  if (nonPref.includes('dashboard')) return 'dashboard';
  if (nonPref.length > 0) return nonPref[0];
  return 'preferences';
}

export interface WorkspaceResolutionResult {
  effectiveAdminId: number;
  isWorkspaceSwitched: boolean;
  forbidden: boolean;
  invalidTarget: boolean;
  reason?: string;
}

/**
 * Pure multi-tenant workspace resolver.
 * - Regular Admins are ALWAYS locked to their own workspace (userId). Any explicit attempt
 *   to request another Admin's workspace ID is marked forbidden so the backend returns HTTP 403.
 * - Super Admin operates in their own workspace by default, and may inspect/manage any valid
 *   Admin workspace when requestedWorkspaceAdminId is supplied.
 */
export function resolveWorkspaceContext(params: {
  userId: number;
  isSuperAdmin: boolean;
  requestedWorkspaceAdminId?: number | string | null;
  targetAdminExists?: boolean;
}): WorkspaceResolutionResult {
  const ownId = Number(params.userId);
  const rawReq = params.requestedWorkspaceAdminId;
  const hasExplicitRequest =
    rawReq !== undefined && rawReq !== null && String(rawReq).trim() !== '';

  if (!hasExplicitRequest) {
    return {
      effectiveAdminId: ownId,
      isWorkspaceSwitched: false,
      forbidden: false,
      invalidTarget: false,
    };
  }

  const parsedTarget = Number(rawReq);
  if (!Number.isInteger(parsedTarget) || parsedTarget <= 0) {
    if (!params.isSuperAdmin) {
      return {
        effectiveAdminId: ownId,
        isWorkspaceSwitched: false,
        forbidden: true,
        invalidTarget: false,
        reason: 'Regular administrators cannot switch workspaces.',
      };
    }
    return {
      effectiveAdminId: ownId,
      isWorkspaceSwitched: false,
      forbidden: false,
      invalidTarget: true,
      reason: 'Invalid workspace administrator ID.',
    };
  }

  if (parsedTarget === ownId) {
    return {
      effectiveAdminId: ownId,
      isWorkspaceSwitched: false,
      forbidden: false,
      invalidTarget: false,
    };
  }

  if (!params.isSuperAdmin) {
    return {
      effectiveAdminId: ownId,
      isWorkspaceSwitched: false,
      forbidden: true,
      invalidTarget: false,
      reason: 'Cross-admin workspace access is strictly forbidden.',
    };
  }

  if (params.targetAdminExists === false) {
    return {
      effectiveAdminId: ownId,
      isWorkspaceSwitched: false,
      forbidden: false,
      invalidTarget: true,
      reason: 'Target administrator workspace does not exist.',
    };
  }

  return {
    effectiveAdminId: parsedTarget,
    isWorkspaceSwitched: true,
    forbidden: false,
    invalidTarget: false,
  };
}

/**
 * Strict multi-tenant record ownership check.
 * - Regular Admins can ONLY access records owned by their own workspace (ownerUserId === ctx.userId).
 * - Super Admin can access any record in their active inspected workspace (or across workspaces when authorized).
 */
export function canAccessOwnedRecord(
  ctx: Pick<AdminAccessContext, 'userId' | 'isSuperAdmin' | 'dataScope'>,
  ownerUserId: number | null | undefined,
  effectiveWorkspaceAdminId?: number | null
): boolean {
  if (ctx.isSuperAdmin) {
    if (effectiveWorkspaceAdminId != null) {
      return (
        ownerUserId !== null &&
        ownerUserId !== undefined &&
        Number(ownerUserId) === Number(effectiveWorkspaceAdminId)
      );
    }
    return true;
  }
  return (
    ownerUserId !== null &&
    ownerUserId !== undefined &&
    Number(ownerUserId) === Number(ctx.userId)
  );
}

export function getDefaultAdminPreferences(
  defaultLandingPage = 'dashboard'
): AdminPreferences {
  return {
    dashboardLayout: 'standard',
    themeMode: 'light',
    defaultLandingPage,
    language: 'en',
    tableDensity: 'comfortable',
    tableRowsPerPage: 20,
    showCreatorColumn: true,
    notifications: {
      emailAlerts: true,
      examScheduled: true,
      absentAlerts: true,
      passwordResetRequests: true,
      securityAlerts: true,
      dailyDigest: false,
    },
  };
}

const VALID_LAYOUTS = new Set<AdminDashboardLayout>([
  'standard',
  'compact',
  'analytics_first',
  'operations_first',
]);
const VALID_THEMES = new Set<AdminThemeMode>(['light', 'dark']);
const VALID_LANGS = new Set<AdminLanguageCode>(['en', 'en-GB', 'hi']);
const VALID_DENSITIES = new Set<AdminTableDensity>([
  'compact',
  'comfortable',
  'spacious',
]);
const VALID_ROWS_PER_PAGE = new Set([10, 20, 30, 50]);

export function sanitizeAdminPreferences(
  raw: Partial<AdminPreferences> | null | undefined,
  fallback?: AdminPreferences,
  allowedTabs?: string[]
): AdminPreferences {
  const base = fallback || getDefaultAdminPreferences();
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      defaultLandingPage:
        allowedTabs && allowedTabs.length > 0 && !allowedTabs.includes(base.defaultLandingPage)
          ? allowedTabs[0]
          : base.defaultLandingPage,
    };
  }

  const dashboardLayout = VALID_LAYOUTS.has(raw.dashboardLayout as AdminDashboardLayout)
    ? (raw.dashboardLayout as AdminDashboardLayout)
    : base.dashboardLayout;

  const themeMode = VALID_THEMES.has(raw.themeMode as AdminThemeMode)
    ? (raw.themeMode as AdminThemeMode)
    : base.themeMode;

  const language = VALID_LANGS.has(raw.language as AdminLanguageCode)
    ? (raw.language as AdminLanguageCode)
    : base.language;

  const tableDensity = VALID_DENSITIES.has(raw.tableDensity as AdminTableDensity)
    ? (raw.tableDensity as AdminTableDensity)
    : base.tableDensity;

  const numRows = Number(raw.tableRowsPerPage);
  const tableRowsPerPage = VALID_ROWS_PER_PAGE.has(numRows)
    ? numRows
    : base.tableRowsPerPage;

  const showCreatorColumn =
    typeof raw.showCreatorColumn === 'boolean'
      ? raw.showCreatorColumn
      : base.showCreatorColumn;

  let defaultLandingPage =
    typeof raw.defaultLandingPage === 'string' && raw.defaultLandingPage.trim()
      ? raw.defaultLandingPage.trim()
      : base.defaultLandingPage;

  if (allowedTabs && allowedTabs.length > 0 && !allowedTabs.includes(defaultLandingPage)) {
    defaultLandingPage = allowedTabs.includes(base.defaultLandingPage)
      ? base.defaultLandingPage
      : allowedTabs[0];
  }

  const n = raw.notifications || ({} as Partial<AdminNotificationPreferences>);
  const notifications: AdminNotificationPreferences = {
    emailAlerts:
      typeof n.emailAlerts === 'boolean' ? n.emailAlerts : base.notifications.emailAlerts,
    examScheduled:
      typeof n.examScheduled === 'boolean' ? n.examScheduled : base.notifications.examScheduled,
    absentAlerts:
      typeof n.absentAlerts === 'boolean' ? n.absentAlerts : base.notifications.absentAlerts,
    passwordResetRequests:
      typeof n.passwordResetRequests === 'boolean'
        ? n.passwordResetRequests
        : base.notifications.passwordResetRequests,
    securityAlerts:
      typeof n.securityAlerts === 'boolean' ? n.securityAlerts : base.notifications.securityAlerts,
    dailyDigest:
      typeof n.dailyDigest === 'boolean' ? n.dailyDigest : base.notifications.dailyDigest,
  };

  return {
    dashboardLayout,
    themeMode,
    defaultLandingPage,
    language,
    tableDensity,
    tableRowsPerPage,
    showCreatorColumn,
    notifications,
  };
}

export function generateAdminCode(existingCodes: string[], isSuperAdmin = false): string {
  const prefix = isSuperAdmin ? 'SADM-' : 'ADM-';
  let maxNum = isSuperAdmin ? 0 : 1000;
  for (const code of existingCodes) {
    const match = String(code || '').match(/^(?:S?ADM)-(\d+)$/i);
    if (match) {
      const n = Number(match[1]);
      if (isSuperAdmin && String(code).toUpperCase().startsWith('SADM-')) {
        if (n > maxNum) maxNum = n;
      } else if (!isSuperAdmin && String(code).toUpperCase().startsWith('ADM-')) {
        if (n > maxNum) maxNum = n;
      }
    }
  }
  const next = maxNum + 1;
  return `${prefix}${isSuperAdmin ? String(next).padStart(3, '0') : String(next)}`;
}

/**
 * Localized UI labels supporting per-admin Language preferences.
 */
export const ADMIN_LOCALE_STRINGS: Record<
  AdminLanguageCode,
  {
    portalLabel: string;
    superAdminLabel: string;
    navLabels: Record<string, string>;
    preferencesTitle: string;
    preferencesSubtitle: string;
  }
> = {
  en: {
    portalLabel: 'Admin Portal',
    superAdminLabel: 'Super Admin Portal',
    navLabels: {
      dashboard: 'Dashboard',
      'super-admin': 'Super Admin Control',
      students: 'Students',
      teachers: 'Teachers',
      subjects: 'Subject Management',
      'pdf-to-test': 'PDF to Online Test',
      'html-importer': 'HTML Exam Importer',
      'answer-keys': 'Answer Keys & Solutions',
      questions: 'Question Bank',
      exams: 'Examinations',
      results: 'Performance Reports',
      branding: 'Appearance & Branding',
      'activity-logs': 'Audit Logs',
      settings: 'Settings',
      preferences: 'My Preferences',
    },
    preferencesTitle: 'My Admin Preferences & Profile',
    preferencesSubtitle:
      'Customize your personal workspace, theme, notifications, table display, and credentials without affecting other administrators.',
  },
  'en-GB': {
    portalLabel: 'Administrator Console',
    superAdminLabel: 'Super Admin Console',
    navLabels: {
      dashboard: 'Overview Dashboard',
      'super-admin': 'Super Admin Control',
      students: 'Student Registry',
      teachers: 'Faculty Directory',
      subjects: 'Subject Catalogue',
      'pdf-to-test': 'PDF to Online Test',
      'html-importer': 'HTML Paper Importer',
      'answer-keys': 'Mark Schemes & Keys',
      questions: 'Question Bank',
      exams: 'Examinations & Scheduling',
      results: 'Results & Reports',
      branding: 'Branding & Theme',
      'activity-logs': 'Audit Trail',
      settings: 'System Settings',
      preferences: 'Personal Preferences',
    },
    preferencesTitle: 'Personal Preferences & Account Profile',
    preferencesSubtitle:
      'Tailor your own workspace layout, colour mode, notifications, and profile details independently of other administrators.',
  },
  hi: {
    portalLabel: 'एडमिन पोर्टल',
    superAdminLabel: 'सुपर एडमिन पोर्टल',
    navLabels: {
      dashboard: 'डैशबोर्ड',
      'super-admin': 'सुपर एडमिन नियंत्रण',
      students: 'छात्र प्रबंधन',
      teachers: 'शिक्षक प्रबंधन',
      subjects: 'विषय प्रबंधन',
      'pdf-to-test': 'PDF से ऑनलाइन टेस्ट',
      'html-importer': 'HTML परीक्षा आयात',
      'answer-keys': 'उत्तर कुंजी और समाधान',
      questions: 'प्रश्न बैंक',
      exams: 'परीक्षा और शेड्यूल',
      results: 'परिणाम और रिपोर्ट',
      branding: 'ब्रांडिंग और थीम',
      'activity-logs': 'ऑडिट लॉग्स',
      settings: 'सेटिंग्स',
      preferences: 'मेरी प्राथमिकताएँ',
    },
    preferencesTitle: 'मेरी एडमिन प्राथमिकताएँ और प्रोफ़ाइल',
    preferencesSubtitle:
      'अन्य एडमिन को प्रभावित किए बिना अपना डैशबोर्ड लेआउट, थीम, सूचनाएँ, तालिका सेटिंग्स और प्रोफ़ाइल कस्टमाइज़ करें।',
  },
};
