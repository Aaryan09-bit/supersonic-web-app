import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  GraduationCap,
  Users,
  BookOpen,
  FileUp,
  FileText,
  Code2,
  KeyRound,
  ClipboardList,
  BarChart3,
  Palette,
  ShieldCheck,
  Settings,
  Crown,
  SlidersHorizontal,
  Lock,
  Layers,
  ArrowLeft,
} from 'lucide-react';
import type {
  AdminModuleKey,
  AdminPermissionAction,
  AdminPreferences,
  AuthUser,
} from '../../types';
import { setWorkspaceAdminId } from '../../lib/api';
import { useBranding } from '../../context/BrandingContext';
import {
  ADMIN_LOCALE_STRINGS,
  canAccessAdminTab,
  getDefaultAdminPreferences,
  hasAdminPermission,
  normalizePermissionsMap,
  resolveDefaultLandingTab,
} from '../../utils/adminRbac';
import { PortalShell, type NavItem } from '../PortalShell';
import {
  usePortalNavigation,
  type ActiveSubView,
} from '../../hooks/usePortalNavigation';
import { AdminDashboardTab } from './AdminDashboardTab';
import { AdminStudentsTab } from './AdminStudentsTab';
import { AdminTeachersTab } from './AdminTeachersTab';
import { AdminSubjectsTab } from './AdminSubjectsTab';
import { AdminQuestionBankTab } from './AdminQuestionBankTab';
import { AdminPdfToTestTab } from './AdminPdfToTestTab';
import { AdminHtmlImportTab } from './AdminHtmlImportTab';
import { AdminAnswerKeyTab } from './AdminAnswerKeyTab';
import { AdminExamsTab } from './AdminExamsTab';
import { AdminResultsTab } from './AdminResultsTab';
import { AdminBrandingTab } from './AdminBrandingTab';
import { AdminActivityLogsTab } from './AdminActivityLogsTab';
import { AdminSettingsTab } from './AdminSettingsTab';
import { AdminSuperAdminTab } from './AdminSuperAdminTab';
import { AdminPreferencesTab } from './AdminPreferencesTab';

export interface InspectedWorkspaceTarget {
  id: number;
  fullName: string;
  adminCode: string;
  username: string;
}

const BASE_ADMIN_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'super-admin', label: 'Super Admin Control', icon: Crown },
  { id: 'students', label: 'Students', icon: GraduationCap },
  { id: 'teachers', label: 'Teachers', icon: Users },
  { id: 'subjects', label: 'Subject Management', icon: BookOpen },
  { id: 'pdf-to-test', label: 'PDF to Online Test', icon: FileText },
  { id: 'html-importer', label: 'HTML Exam Importer', icon: Code2 },
  { id: 'answer-keys', label: 'Answer Keys & Solutions', icon: KeyRound },
  { id: 'questions', label: 'Question Bank', icon: FileUp },
  { id: 'exams', label: 'Examinations', icon: ClipboardList },
  { id: 'results', label: 'Performance Reports', icon: BarChart3 },
  { id: 'branding', label: 'Appearance & Branding', icon: Palette },
  { id: 'activity-logs', label: 'Activity Logs', icon: ShieldCheck },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'preferences', label: 'My Preferences', icon: SlidersHorizontal },
];

export interface AdminTabNavigationProps {
  onSubViewChange?: (subView: ActiveSubView | null) => void;
  onDirtyChange?: (dirty: boolean) => void;
  guardAction?: (action: () => void, forceDirty?: boolean) => void;
  currentUser?: AuthUser;
  can?: (moduleKey: AdminModuleKey, action: AdminPermissionAction) => boolean;
  preferences?: AdminPreferences;
}

interface AdminPortalProps {
  user: AuthUser;
  onUserUpdated: (nextUser: AuthUser) => void;
  onApplyThemeMode: (mode: 'light' | 'dark') => void;
  onLogout: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export function AdminPortal({
  user,
  onUserUpdated,
  onApplyThemeMode,
  onLogout,
  darkMode,
  onToggleDarkMode,
}: AdminPortalProps) {
  const { refreshBranding } = useBranding();
  const isSuperAdmin = Boolean(user.isSuperAdmin && user.email);
  const [inspectedWorkspace, setInspectedWorkspace] =
    useState<InspectedWorkspaceTarget | null>(null);

  useEffect(() => {
    return () => {
      setWorkspaceAdminId(null);
    };
  }, []);

  const preferences = useMemo<AdminPreferences>(
    () => ({
      ...getDefaultAdminPreferences(),
      ...(user.adminPreferences || {}),
      notifications: {
        ...getDefaultAdminPreferences().notifications,
        ...(user.adminPreferences?.notifications || {}),
      },
    }),
    [user.adminPreferences]
  );

  const locale = ADMIN_LOCALE_STRINGS[preferences.language] || ADMIN_LOCALE_STRINGS.en;

  const accessCtx = useMemo(
    () => ({
      isSuperAdmin,
      permissions: normalizePermissionsMap(user.adminPermissions, isSuperAdmin),
    }),
    [isSuperAdmin, user.adminPermissions]
  );

  const allowedNavItems = useMemo<NavItem[]>(() => {
    return BASE_ADMIN_NAV.filter((item) =>
      canAccessAdminTab(accessCtx, item.id)
    ).map((item) => ({
      ...item,
      label: locale.navLabels[item.id] || item.label,
    }));
  }, [accessCtx, locale]);

  const defaultLandingTab = useMemo(
    () => resolveDefaultLandingTab(accessCtx, preferences.defaultLandingPage),
    [accessCtx, preferences.defaultLandingPage]
  );

  const nav = usePortalNavigation(allowedNavItems, defaultLandingTab);
  const activeTab = nav.activeTab;

  // Prevent non-Super-Admin accounts from lingering on direct /admin/super-admin URLs
  useEffect(() => {
    if (isSuperAdmin || typeof window === 'undefined') return;
    const enforceAdminUrl = () => {
      const pathLower = window.location.pathname.toLowerCase();
      const searchLower = window.location.search.toLowerCase();
      const hashLower = window.location.hash.toLowerCase();
      if (
        pathLower.includes('super-admin') ||
        searchLower.includes('super-admin') ||
        hashLower.includes('super-admin')
      ) {
        window.history.replaceState(null, '', '/admin');
      }
    };
    enforceAdminUrl();
    window.addEventListener('popstate', enforceAdminUrl);
    window.addEventListener('hashchange', enforceAdminUrl);
    return () => {
      window.removeEventListener('popstate', enforceAdminUrl);
      window.removeEventListener('hashchange', enforceAdminUrl);
    };
  }, [isSuperAdmin]);

  const [focusedSubjectId, setFocusedSubjectId] = useState<number | null>(null);
  const [openExamCreateForSubject, setOpenExamCreateForSubject] = useState<
    number | null
  >(null);
  const [openScheduleExamModal, setOpenScheduleExamModal] = useState(false);

  const can = (moduleKey: AdminModuleKey, action: AdminPermissionAction) =>
    hasAdminPermission(accessCtx, moduleKey, action);

  const tabNavProps: AdminTabNavigationProps = {
    onSubViewChange: nav.setSubView,
    onDirtyChange: nav.setIsDirty,
    guardAction: nav.guardAction,
    currentUser: user,
    can,
    preferences,
  };

  const isTabAuthorized = canAccessAdminTab(accessCtx, activeTab);

  function handleSelectTab(tabId: string) {
    if (!canAccessAdminTab(accessCtx, tabId)) {
      return;
    }
    if (tabId !== 'questions') setFocusedSubjectId(null);
    if (tabId !== 'exams') {
      setOpenExamCreateForSubject(null);
      setOpenScheduleExamModal(false);
    }
    nav.navigateTo(tabId);
  }

  function handleOpenWorkspace(target: InspectedWorkspaceTarget) {
    if (!isSuperAdmin) return;
    if (target.id === user.id) {
      setWorkspaceAdminId(null);
      setInspectedWorkspace(null);
    } else {
      setWorkspaceAdminId(target.id);
      setInspectedWorkspace(target);
    }
    void refreshBranding(true);
    setFocusedSubjectId(null);
    setOpenExamCreateForSubject(null);
    setOpenScheduleExamModal(false);
    nav.navigateTo('dashboard');
  }

  function handleExitWorkspace() {
    setWorkspaceAdminId(null);
    setInspectedWorkspace(null);
    void refreshBranding(true);
    setFocusedSubjectId(null);
    setOpenExamCreateForSubject(null);
    setOpenScheduleExamModal(false);
    nav.navigateTo('super-admin');
  }

  const activeWorkspaceKey = inspectedWorkspace
    ? `ws-${inspectedWorkspace.id}`
    : `self-${user.id}`;

  const portalLabel = isSuperAdmin
    ? inspectedWorkspace
      ? `Inspecting Workspace · ${inspectedWorkspace.adminCode}`
      : locale.superAdminLabel
    : `${locale.portalLabel} · Independent Workspace`;

  return (
    <PortalShell
      user={user}
      portalLabel={portalLabel}
      navItems={allowedNavItems}
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      onBack={nav.goBack}
      backDestinationLabel={nav.backDestinationLabel}
      breadcrumbs={nav.breadcrumbs}
      onBreadcrumbClick={nav.handleBreadcrumbClick}
      unsavedModalProps={nav.unsavedModalProps}
      onLogout={onLogout}
      darkMode={darkMode}
      onToggleDarkMode={onToggleDarkMode}
    >
      <div data-table-density={preferences.tableDensity}>
        {isSuperAdmin && inspectedWorkspace && (
          <div
            data-testid="workspace-inspection-banner"
            className="mb-5 px-4 py-3 rounded-xl bg-[#EBF5FF] dark:bg-[#1565C0]/20 border border-[#90CAF9] dark:border-[#2196F3]/40 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#2196F3] text-white flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1565C0] dark:text-[#90CAF9]">
                  Super Admin Workspace Inspection Mode
                </div>
                <div className="text-xs text-[#172B4D] dark:text-slate-200 truncate">
                  Viewing isolated workspace for{' '}
                  <span className="font-semibold">{inspectedWorkspace.fullName}</span> (
                  {inspectedWorkspace.username} · {inspectedWorkspace.adminCode}). Changes apply only to this workspace.
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="exit-workspace-btn"
              onClick={handleExitWorkspace}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1565C0] hover:bg-[#0D47A1] rounded-lg whitespace-nowrap shrink-0 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Return to Master Control
            </button>
          </div>
        )}

        {!isTabAuthorized ? (
          <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-8 text-center max-w-lg mx-auto my-12">
            <div className="w-12 h-12 rounded-full bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-3">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-[#172B4D] dark:text-white">
              Module Access Restricted
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
              This module is not assigned to your administrator account. Contact the institute administrator if you need access.
            </p>
            <button
              type="button"
              onClick={() => handleSelectTab(defaultLandingTab)}
              className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
            >
              Return to Assigned Workspace
            </button>
          </div>
        ) : (
          <div key={activeWorkspaceKey}>
            {activeTab === 'dashboard' && (
              <AdminDashboardTab
                {...tabNavProps}
                onNavigate={handleSelectTab}
                onScheduleTest={() => {
                  if (
                    !can('tests', 'add') &&
                    !can('test_scheduling', 'add')
                  ) {
                    return;
                  }
                  setOpenExamCreateForSubject(null);
                  setOpenScheduleExamModal(true);
                  handleSelectTab('exams');
                }}
              />
            )}
            {activeTab === 'super-admin' && isSuperAdmin && (
              <AdminSuperAdminTab
                {...tabNavProps}
                currentUser={user}
                inspectedWorkspaceId={inspectedWorkspace?.id ?? null}
                onOpenWorkspace={handleOpenWorkspace}
              />
            )}
            {activeTab === 'students' && <AdminStudentsTab {...tabNavProps} />}
            {activeTab === 'teachers' && <AdminTeachersTab {...tabNavProps} />}
            {activeTab === 'subjects' && (
              <AdminSubjectsTab
                {...tabNavProps}
                onOpenQuestionBank={(subjectId) => {
                  if (!can('question_papers', 'view')) return;
                  setFocusedSubjectId(subjectId);
                  handleSelectTab('questions');
                }}
                onOpenCreateExam={(subjectId) => {
                  if (
                    !can('tests', 'add') &&
                    !can('test_scheduling', 'add')
                  ) {
                    return;
                  }
                  setOpenExamCreateForSubject(subjectId);
                  setOpenScheduleExamModal(true);
                  handleSelectTab('exams');
                }}
              />
            )}
            {activeTab === 'pdf-to-test' && <AdminPdfToTestTab {...tabNavProps} />}
            {activeTab === 'html-importer' && <AdminHtmlImportTab {...tabNavProps} />}
            {activeTab === 'answer-keys' && <AdminAnswerKeyTab {...tabNavProps} />}
            {activeTab === 'questions' && (
              <AdminQuestionBankTab
                {...tabNavProps}
                initialSubjectId={focusedSubjectId}
              />
            )}
            {activeTab === 'exams' && (
              <AdminExamsTab
                {...tabNavProps}
                initialSubjectId={openExamCreateForSubject}
                onConsumeInitialSubject={() => setOpenExamCreateForSubject(null)}
                openScheduleOnMount={openScheduleExamModal}
                onConsumeOpenSchedule={() => setOpenScheduleExamModal(false)}
              />
            )}
            {activeTab === 'results' && <AdminResultsTab {...tabNavProps} />}
            {activeTab === 'branding' && <AdminBrandingTab {...tabNavProps} />}
            {activeTab === 'activity-logs' && (
              <AdminActivityLogsTab {...tabNavProps} />
            )}
            {activeTab === 'settings' && (
              <AdminSettingsTab
                {...tabNavProps}
                onOpenBranding={() => handleSelectTab('branding')}
                onOpenActivityLogs={() => handleSelectTab('activity-logs')}
              />
            )}
            {activeTab === 'preferences' && (
              <AdminPreferencesTab
                user={user}
                allowedNavItems={allowedNavItems}
                onUserUpdated={onUserUpdated}
                onApplyThemeMode={onApplyThemeMode}
              />
            )}
          </div>
        )}
      </div>
    </PortalShell>
  );
}
