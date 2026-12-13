import React, { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Crown,
  Globe,
  KeyRound,
  Layout,
  Moon,
  Save,
  ShieldCheck,
  Sun,
  Table2,
  User,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { AdminPreferences, AuthUser } from '../../types';
import {
  ADMIN_MODULE_DEFINITIONS,
  getDefaultAdminPreferences,
} from '../../utils/adminRbac';
import { PasswordInput } from '../PasswordInput';
import type { NavItem } from '../PortalShell';

interface AdminPreferencesTabProps {
  user: AuthUser;
  allowedNavItems: NavItem[];
  onUserUpdated: (nextUser: AuthUser) => void;
  onApplyThemeMode: (mode: 'light' | 'dark') => void;
}

export function AdminPreferencesTab({
  user,
  allowedNavItems,
  onUserUpdated,
  onApplyThemeMode,
}: AdminPreferencesTabProps) {
  const initialPrefs = useMemo<AdminPreferences>(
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

  // Preferences state
  const [prefs, setPrefs] = useState<AdminPreferences>(initialPrefs);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsSuccess, setPrefsSuccess] = useState('');
  const [prefsError, setPrefsError] = useState('');

  // Profile state
  const [fullName, setFullName] = useState(user.fullName || '');
  const [email, setEmail] = useState(user.email || '');
  const [mobile, setMobile] = useState(user.mobile || '');
  const [department, setDepartment] = useState(user.department || 'Administration');
  const [designation, setDesignation] = useState(user.designation || 'Administrator');
  const [bio, setBio] = useState(user.bio || '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState('');
  const [profileError, setProfileError] = useState('');

  // Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwSuccess, setPwSuccess] = useState('');
  const [pwError, setPwError] = useState('');

  const landingOptions = useMemo(() => {
    const allowed = allowedNavItems.filter((item) => item.id !== 'preferences');
    return allowed.length > 0 ? allowed : allowedNavItems;
  }, [allowedNavItems]);

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setPrefsSaving(true);
    setPrefsSuccess('');
    setPrefsError('');
    try {
      const res = await apiRequest<{ preferences: AdminPreferences }>(
        '/api/admin/me/preferences',
        {
          method: 'PUT',
          body: prefs,
        }
      );
      const saved = res.preferences;
      setPrefs(saved);
      onApplyThemeMode(saved.themeMode);
      onUserUpdated({
        ...user,
        adminPreferences: saved,
      });
      setPrefsSuccess('Your personal preferences have been saved and applied.');
    } catch (err: any) {
      setPrefsError(err?.message || 'Failed to save preferences.');
    } finally {
      setPrefsSaving(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileSaving(true);
    setProfileSuccess('');
    setProfileError('');
    try {
      const res = await apiRequest<{
        profile: {
          fullName: string;
          email: string | null;
          mobile: string | null;
          department: string;
          designation: string;
          bio: string;
        };
      }>('/api/admin/me/profile', {
        method: 'PUT',
        body: {
          fullName: fullName.trim(),
          email: email.trim(),
          mobile: mobile.trim(),
          department: department.trim(),
          designation: designation.trim(),
          bio: bio.trim(),
        },
      });
      onUserUpdated({
        ...user,
        fullName: res.profile.fullName,
        email: res.profile.email,
        mobile: res.profile.mobile,
        department: res.profile.department,
        designation: res.profile.designation,
        bio: res.profile.bio,
      });
      setProfileSuccess('Profile information updated.');
    } catch (err: any) {
      setProfileError(err?.message || 'Failed to update profile.');
    } finally {
      setProfileSaving(false);
    }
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

  return (
    <div className="space-y-6">
      {/* Account Identity Header */}
      <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold text-[#172B4D] dark:text-white">
              {user.fullName}
            </h2>
            {user.isSuperAdmin ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                <Crown className="w-3.5 h-3.5" />
                Super Admin
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6]">
                <ShieldCheck className="w-3.5 h-3.5" />
                Administrator
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono-tabular">
            ID: {user.adminCode || user.username} · Login: {user.username} · Scope:{' '}
            {user.isSuperAdmin || user.dataScope === 'all'
              ? 'All Assigned Records'
              : 'Own Records Only'}
          </div>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 sm:text-right">
          <div>
            Assigned Modules:{' '}
            <strong className="text-[#172B4D] dark:text-white font-mono-tabular">
              {user.isSuperAdmin
                ? ADMIN_MODULE_DEFINITIONS.length
                : (user.assignedModules || []).length}
            </strong>
          </div>
          <div className="mt-0.5">
            Personal settings apply only to your account.
          </div>
        </div>
      </div>

      {/* Main Grid: Preferences + Profile & Password */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Column 1 & 2: Individual Workspace Preferences */}
        <form
          onSubmit={handleSavePreferences}
          className="xl:col-span-2 bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-6"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                Workspace & Display Preferences
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Customize your personal theme, dashboard layout, landing page, language, tables, and alerts.
              </p>
            </div>
            <button
              type="submit"
              disabled={prefsSaving}
              data-testid="save-preferences-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {prefsSaving ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>

          {prefsSuccess && (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              {prefsSuccess}
            </div>
          )}
          {prefsError && (
            <div className="px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 text-xs font-medium text-red-700 dark:text-red-300">
              {prefsError}
            </div>
          )}

          {/* Theme & Dashboard Layout */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                {prefs.themeMode === 'dark' ? (
                  <Moon className="w-3.5 h-3.5 text-[#2196F3]" />
                ) : (
                  <Sun className="w-3.5 h-3.5 text-[#2196F3]" />
                )}
                Theme Preference
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['light', 'dark'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`pref-theme-${mode}`}
                    onClick={() => {
                      setPrefs((p) => ({ ...p, themeMode: mode }));
                      onApplyThemeMode(mode);
                    }}
                    className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-semibold transition-colors capitalize ${
                      prefs.themeMode === mode
                        ? 'bg-[#EBF5FF] dark:bg-[#2196F3]/20 text-[#1565C0] dark:text-[#64B5F6] border-[#2196F3]'
                        : 'bg-[#FAFCFF] dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-[#DCE8F8] dark:border-slate-700'
                    }`}
                  >
                    {mode === 'light' ? (
                      <Sun className="w-3.5 h-3.5" />
                    ) : (
                      <Moon className="w-3.5 h-3.5" />
                    )}
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="pref-dashboard-layout"
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
              >
                <Layout className="w-3.5 h-3.5 text-[#2196F3]" />
                Dashboard Layout
              </label>
              <select
                id="pref-dashboard-layout"
                data-testid="pref-dashboard-layout"
                value={prefs.dashboardLayout}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    dashboardLayout: e.target.value as AdminPreferences['dashboardLayout'],
                  }))
                }
                className="w-full px-3 py-2.5 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
              >
                <option value="standard">Standard (KPIs + Schedules + Charts)</option>
                <option value="compact">Compact (Dense Operational Summary)</option>
                <option value="analytics_first">Analytics Focus (Charts &amp; Top Performers First)</option>
                <option value="operations_first">Operations First (Schedules &amp; Attendance Priority)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="pref-default-landing"
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
              >
                <Layout className="w-3.5 h-3.5 text-[#2196F3]" />
                Default Landing Page
              </label>
              <select
                id="pref-default-landing"
                data-testid="pref-default-landing"
                value={prefs.defaultLandingPage}
                onChange={(e) =>
                  setPrefs((p) => ({ ...p, defaultLandingPage: e.target.value }))
                }
                className="w-full px-3 py-2.5 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
              >
                {landingOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="pref-language"
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
              >
                <Globe className="w-3.5 h-3.5 text-[#2196F3]" />
                Language Preference
              </label>
              <select
                id="pref-language"
                data-testid="pref-language"
                value={prefs.language}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    language: e.target.value as AdminPreferences['language'],
                  }))
                }
                className="w-full px-3 py-2.5 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
              >
                <option value="en">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="hi">हिन्दी (Hindi)</option>
              </select>
            </div>
          </div>

          {/* Table Display Settings */}
          <div className="pt-4 border-t border-[#E6F0FC] dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#172B4D] dark:text-white mb-3">
              <Table2 className="w-4 h-4 text-[#2196F3]" />
              Table Display Settings
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Row Density
                </label>
                <select
                  data-testid="pref-table-density"
                  value={prefs.tableDensity}
                  onChange={(e) =>
                    setPrefs((p) => ({
                      ...p,
                      tableDensity: e.target.value as AdminPreferences['tableDensity'],
                    }))
                  }
                  className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                >
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                  <option value="spacious">Spacious</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Rows Per Page
                </label>
                <select
                  data-testid="pref-rows-per-page"
                  value={prefs.tableRowsPerPage}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, tableRowsPerPage: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                >
                  <option value={10}>10 rows</option>
                  <option value={20}>20 rows</option>
                  <option value={30}>30 rows</option>
                  <option value={50}>50 rows</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pb-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.showCreatorColumn}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, showCreatorColumn: e.target.checked }))
                  }
                  className="w-4 h-4 rounded border-slate-300 text-[#2196F3] focus:ring-[#2196F3]"
                />
                Show "Created By" attribution
              </label>
            </div>
          </div>

          {/* Notification Preferences */}
          <div className="pt-4 border-t border-[#E6F0FC] dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#172B4D] dark:text-white mb-3">
              <Bell className="w-4 h-4 text-[#2196F3]" />
              Notification Preferences
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  key: 'emailAlerts' as const,
                  label: 'Email Alert Notifications',
                  desc: 'Receive important institute operational notices.',
                },
                {
                  key: 'examScheduled' as const,
                  label: 'Test Published & Scheduled Alerts',
                  desc: 'Notify when exams are scheduled or published.',
                },
                {
                  key: 'absentAlerts' as const,
                  label: '10-Min Auto-Absent & Lock Alerts',
                  desc: 'Notify when students miss the entry window.',
                },
                {
                  key: 'passwordResetRequests' as const,
                  label: 'Password Reset Requests',
                  desc: 'Notify on pending reset tickets.',
                },
                {
                  key: 'securityAlerts' as const,
                  label: 'Security & Unauthorized Alerts',
                  desc: 'Alert on denied access or failed logins.',
                },
                {
                  key: 'dailyDigest' as const,
                  label: 'Daily Activity Digest',
                  desc: 'Summary of module updates and attendance.',
                },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 p-3 rounded-lg border border-[#E6F0FC] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-950 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.notifications[item.key])}
                    onChange={(e) =>
                      setPrefs((p) => ({
                        ...p,
                        notifications: {
                          ...p.notifications,
                          [item.key]: e.target.checked,
                        },
                      }))
                    }
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#2196F3] focus:ring-[#2196F3]"
                  />
                  <div>
                    <div className="text-xs font-semibold text-[#172B4D] dark:text-white">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.desc}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </form>

        {/* Column 3: Profile Information + Password Settings */}
        <div className="space-y-6">
          {/* Profile Card */}
          <form
            onSubmit={handleSaveProfile}
            className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <User className="w-4 h-4 text-[#2196F3]" />
              <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                Profile Information
              </h3>
            </div>

            {profileSuccess && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {profileSuccess}
              </p>
            )}
            {profileError && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {profileError}
              </p>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  disabled={Boolean(user.isSuperAdmin)}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60"
                />
                {user.isSuperAdmin && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Locked to the authorized developer email for Super Admin access.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Mobile Number
                </label>
                <input
                  type="text"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Designation
                  </label>
                  <input
                    type="text"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Bio / Notes
                </label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={profileSaving}
              data-testid="save-profile-btn"
              className="w-full py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
            >
              {profileSaving ? 'Updating...' : 'Save Profile'}
            </button>
          </form>

          {/* Password Settings Card */}
          <form
            onSubmit={handleChangePassword}
            className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <KeyRound className="w-4 h-4 text-[#2196F3]" />
              <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                Password Settings
              </h3>
            </div>

            {pwSuccess && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {pwSuccess}
              </p>
            )}
            {pwError && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{pwError}</p>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Current Password
                </label>
                <PasswordInput
                  id="pref-current-pw"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  toggleLabelContext="current password"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  New Password
                </label>
                <PasswordInput
                  id="pref-new-pw"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  toggleLabelContext="new password"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Confirm New Password
                </label>
                <PasswordInput
                  id="pref-confirm-pw"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  toggleLabelContext="confirm new password"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={pwSaving}
              className="w-full py-2 text-xs font-semibold text-slate-800 dark:text-white bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 border border-[#DCE8F8] dark:border-slate-700 disabled:opacity-60 rounded-lg"
            >
              {pwSaving ? 'Updating Password...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
