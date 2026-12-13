import React, { useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  Sun,
  X,
  GraduationCap,
} from 'lucide-react';
import type { AuthUser } from '../types';
import { apiRequest } from '../lib/api';
import { useBranding } from '../context/BrandingContext';
import type { BreadcrumbSegment } from '../utils/navigationHistory';
import { BrandLogo } from './BrandLogo';
import { PasswordInput } from './PasswordInput';
import { UnsavedChangesModal } from './UnsavedChangesModal';
import { GeminiChatbotDrawer } from './GeminiChatbotDrawer';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

interface PortalShellProps {
  user: AuthUser;
  portalLabel: string;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  onBack?: () => void;
  backDestinationLabel?: string;
  breadcrumbs?: BreadcrumbSegment[];
  onBreadcrumbClick?: (seg: BreadcrumbSegment) => void;
  unsavedModalProps?: {
    open: boolean;
    onStay: () => void;
    onDiscard: () => void;
  };
  onLogout: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

export function PortalShell({
  user,
  portalLabel,
  navItems,
  activeTab,
  onSelectTab,
  onBack,
  backDestinationLabel = 'Dashboard',
  breadcrumbs,
  onBreadcrumbClick,
  unsavedModalProps,
  onLogout,
  darkMode,
  onToggleDarkMode,
  headerAction,
  children,
}: PortalShellProps) {
  const { branding } = useBranding();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwSuccess, setPwSuccess] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwDiscardOpen, setPwDiscardOpen] = useState(false);

  const activeNav = navItems.find((n) => n.id === activeTab);
  const pwDirty = Boolean(currentPassword || newPassword || confirmPassword);

  function requestClosePwModal() {
    if (pwDirty && !pwSaving) {
      setPwDiscardOpen(true);
      return;
    }
    setPwModalOpen(false);
    setPwError('');
    setPwSuccess('');
  }

  function discardPwModal() {
    setPwDiscardOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPwError('');
    setPwSuccess('');
    setPwModalOpen(false);
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError('');
    setPwSuccess('');
    if (newPassword.length < 6) {
      setPwError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setPwSaving(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setPwSuccess('Your password has been updated.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setPwError(err?.message || 'Failed to update password.');
    } finally {
      setPwSaving(false);
    }
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--app-sidebar-bg)] dark:bg-slate-900 border-r border-[var(--app-sidebar-border)] dark:border-slate-800 text-[var(--app-sidebar-text)] dark:text-slate-100">
      {/* Institute Brand Header */}
      <div className="px-5 py-5 border-b border-[var(--app-sidebar-border)] dark:border-slate-800">
        <div
          className={
            branding.application.logoUrl
              ? 'flex flex-col items-start gap-2.5'
              : 'flex items-center gap-3'
          }
        >
          <BrandLogo variant="sidebar" />
          <div className="min-w-0 w-full">
            <div className="font-display font-extrabold text-[13px] leading-tight tracking-tight text-[var(--app-sidebar-text)] dark:text-white line-clamp-2">
              {branding.application.appName}
            </div>
            {branding.application.tagline && (
              <div className="text-[11px] font-medium text-[var(--app-sidebar-muted)] dark:text-slate-400 truncate mt-0.5">
                {branding.application.tagline}
              </div>
            )}
          </div>
        </div>
        <div className="mt-3 text-xs font-medium text-[var(--app-sidebar-muted)] dark:text-slate-400">
          {portalLabel}
        </div>
      </div>

      {/* Navigation */}
      <nav aria-label={`${portalLabel} navigation`} className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMobileMenuOpen(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[var(--app-active-menu-bg)] dark:bg-[#2196F3]/20 text-[var(--app-active-menu-text)] dark:text-[#64B5F6] font-semibold'
                  : 'text-[var(--app-sidebar-text)]/85 dark:text-slate-300 hover:bg-[var(--app-sidebar-hover)] dark:hover:bg-slate-800/70 hover:text-[var(--app-sidebar-text)] dark:hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="font-mono-tabular text-xs font-semibold text-[var(--app-primary-text)] dark:text-[#64B5F6]">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Account Footer */}
      <div className="p-4 border-t border-[var(--app-sidebar-border)] dark:border-slate-800 space-y-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[var(--app-sidebar-text)] dark:text-white truncate">
            {user.fullName}
          </div>
          <div className="text-xs text-[var(--app-sidebar-muted)] dark:text-slate-400 font-mono-tabular truncate">
            {user.adminCode || user.studentCode || user.teacherCode || user.username}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setPwError('');
              setPwSuccess('');
              setCurrentPassword('');
              setNewPassword('');
              setConfirmPassword('');
              setMobileMenuOpen(false);
              setPwModalOpen(true);
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[var(--app-sidebar-text)] dark:text-slate-200 bg-[var(--app-sidebar-hover)] dark:bg-slate-800 hover:opacity-90 rounded-lg transition-colors whitespace-nowrap border border-[var(--app-sidebar-border)] dark:border-slate-700"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Password
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[var(--app-sidebar-danger-text)] dark:text-red-400 bg-[var(--app-sidebar-danger-bg)] dark:bg-red-950/40 hover:opacity-90 rounded-lg transition-opacity whitespace-nowrap"
            aria-label="Sign out"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );

  const effectiveBack = onBack || (() => onSelectTab('dashboard'));

  return (
    <div className="min-h-screen flex bg-[#F3F8FF] dark:bg-slate-950 text-[#172B4D] dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#172B4D]/40 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-3 p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 z-20"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-[var(--app-header-bg)] dark:bg-slate-900/95 backdrop-blur-sm border-b border-[var(--app-header-border)] dark:border-slate-800 text-[var(--app-header-text)] dark:text-slate-100">
          <div className="px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[var(--app-header-text)] dark:text-slate-200 hover:bg-black/5 dark:hover:bg-slate-800 shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>

              {/* Top-Left Back Button — always accessible on desktop, tablet, and mobile */}
              <button
                type="button"
                onClick={effectiveBack}
                aria-label={`Go back to ${backDestinationLabel}`}
                title={`Back to ${backDestinationLabel}`}
                data-testid="portal-back-button"
                className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-[var(--app-border)] dark:border-slate-700 bg-[var(--app-card-bg)] dark:bg-slate-800 hover:bg-[var(--app-active-menu-bg)] dark:hover:bg-slate-700 text-[var(--app-heading)] dark:text-white text-xs sm:text-sm font-semibold transition-colors shrink-0 whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4 text-[var(--app-primary-text)] shrink-0" aria-hidden="true" />
                <span>Back</span>
              </button>

              <div className="hidden sm:flex lg:hidden items-center shrink-0">
                <BrandLogo variant="compact" />
              </div>

              <div className="min-w-0 pl-0.5 sm:pl-1">
                <div className="text-[11px] sm:text-xs text-[var(--app-header-muted)] dark:text-slate-400 truncate">
                  {branding.application.instituteName} · {portalLabel}
                </div>
                <h1 className="text-sm sm:text-lg font-bold text-[var(--app-header-text)] dark:text-white truncate">
                  {activeNav?.label || portalLabel}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {headerAction}
              <button
                type="button"
                onClick={onToggleDarkMode}
                aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-[var(--app-border)] dark:border-slate-700 bg-[var(--app-card-bg)] dark:bg-slate-800 text-[var(--app-heading)] dark:text-slate-200 hover:bg-[var(--app-active-menu-bg)] dark:hover:bg-slate-700 transition-colors"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Breadcrumbs Row */}
          {breadcrumbs && breadcrumbs.length > 0 && (
            <nav
              aria-label="Breadcrumb"
              data-testid="portal-breadcrumbs"
              className="px-4 sm:px-6 lg:px-8 py-2 border-t border-[#EEF5FD] dark:border-slate-800/80 bg-[#FAFCFF] dark:bg-slate-900/60 overflow-x-auto"
            >
              <ol className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                {breadcrumbs.map((seg, index) => (
                  <li key={seg.id} className="inline-flex items-center gap-1.5 min-w-0">
                    {index > 0 && (
                      <ChevronRight
                        className="w-3.5 h-3.5 text-slate-400 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    {seg.isCurrent || !seg.targetTab || !onBreadcrumbClick ? (
                      <span
                        aria-current={seg.isCurrent ? 'page' : undefined}
                        className={
                          seg.isCurrent
                            ? 'font-semibold text-[#172B4D] dark:text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {seg.label}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onBreadcrumbClick(seg)}
                        className="font-medium text-[#2196F3] dark:text-[#64B5F6] hover:underline focus:outline-none focus:underline"
                      >
                        {seg.label}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </nav>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>

        {branding.application.footerText && (
          <footer className="px-4 sm:px-6 lg:px-8 py-4 border-t border-[var(--app-border)] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
              <span>{branding.application.footerText}</span>
              <span className="truncate">{branding.application.tagline}</span>
            </div>
          </footer>
        )}
      </div>

      {/* Change Password Modal */}
      {pwModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="change-password-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestClosePwModal}
                  aria-label="Go back from change password"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {activeNav?.label || 'Dashboard'} → Change Password
                  </div>
                  <h2
                    id="change-password-title"
                    className="text-base font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    Change Account Password
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={requestClosePwModal}
                aria-label="Close change password dialog"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div>
                <label
                  htmlFor="portal-current-password"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Current Password
                </label>
                <PasswordInput
                  id="portal-current-password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  resetKey={pwModalOpen}
                  toggleLabelContext="current password"
                />
              </div>
              <div>
                <label
                  htmlFor="portal-new-password"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  New Password (min 6 characters)
                </label>
                <PasswordInput
                  id="portal-new-password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  resetKey={pwModalOpen}
                  toggleLabelContext="new password"
                />
              </div>
              <div>
                <label
                  htmlFor="portal-confirm-password"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Confirm New Password
                </label>
                <PasswordInput
                  id="portal-confirm-password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  resetKey={pwModalOpen}
                  toggleLabelContext="confirm new password"
                />
              </div>

              {pwError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {pwError}
                </p>
              )}
              {pwSuccess && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {pwSuccess}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={requestClosePwModal}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={pwSaving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
                >
                  {pwSaving ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unsaved Changes Guard for Change Password Modal */}
      <UnsavedChangesModal
        open={pwDiscardOpen}
        onStay={() => setPwDiscardOpen(false)}
        onDiscard={discardPwModal}
        message="You have entered password fields that have not been saved yet. Discard and go back?"
      />

      {/* Unsaved Changes Guard for Portal Forms */}
      {unsavedModalProps && <UnsavedChangesModal {...unsavedModalProps} />}

      {/* Multi-turn Gemini AI Study & Portal Assistant */}
      <GeminiChatbotDrawer userRole={user.role} userName={user.fullName} />
    </div>
  );
}
