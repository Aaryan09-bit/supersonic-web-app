import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Crown,
  Edit3,
  ExternalLink,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  ActivityLogRecord,
  AdminAccountRecord,
  AdminModuleKey,
  AdminPermissionAction,
  AdminPermissionsMap,
  AdminPreferences,
  AuthUser,
} from '../../types';
import {
  ADMIN_MODULE_DEFINITIONS,
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_ROLE_PRESETS,
  createFullPermissionsMap,
  getAllowedAdminTabs,
  getDefaultAdminPreferences,
  normalizePermissionsMap,
} from '../../utils/adminRbac';
import { PasswordInput } from '../PasswordInput';
import type { AdminTabNavigationProps, InspectedWorkspaceTarget } from './AdminPortal';

interface AdminSuperAdminTabProps extends AdminTabNavigationProps {
  currentUser: AuthUser;
  inspectedWorkspaceId?: number | null;
  onOpenWorkspace?: (target: InspectedWorkspaceTarget) => void;
}

const ACTION_LABELS: Record<AdminPermissionAction, string> = {
  view: 'View',
  add: 'Add',
  edit: 'Edit',
  delete: 'Delete',
  publish: 'Publish',
  manage: 'Manage',
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatStorageBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminSuperAdminTab({
  currentUser,
  inspectedWorkspaceId,
  onOpenWorkspace,
  onSubViewChange,
}: AdminSuperAdminTabProps) {
  const [admins, setAdmins] = useState<AdminAccountRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Create / Edit Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<AdminAccountRecord | null>(null);
  const [editorTab, setEditorTab] = useState<'account' | 'permissions'>('account');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [department, setDepartment] = useState('Administration');
  const [designation, setDesignation] = useState('Administrator');
  const [bio, setBio] = useState('');
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [dataScope, setDataScope] = useState<'all' | 'own'>('own');
  const [permissions, setPermissions] = useState<AdminPermissionsMap>(() =>
    createFullPermissionsMap()
  );

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<AdminAccountRecord | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetConfirmVal, setResetConfirmVal] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetSaving, setResetSaving] = useState(false);

  // Manage Preferences Modal
  const [prefsTarget, setPrefsTarget] = useState<AdminAccountRecord | null>(null);
  const [prefsDraft, setPrefsDraft] = useState<AdminPreferences>(() =>
    getDefaultAdminPreferences()
  );
  const [prefsSaving, setPrefsSaving] = useState(false);

  // Activity Modal
  const [activityTarget, setActivityTarget] = useState<AdminAccountRecord | null>(null);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  // Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<AdminAccountRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function loadAdmins() {
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<{ admins: AdminAccountRecord[] }>('/api/admin/admins');
      setAdmins(data.admins || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load administrator accounts.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAdmins();
  }, []);

  useEffect(() => {
    if (!onSubViewChange) return;
    if (editorOpen) {
      onSubViewChange({
        trail: [editingAdmin ? `Edit ${editingAdmin.fullName}` : 'Create Admin'],
        onClose: () => setEditorOpen(false),
      });
    } else if (activityTarget) {
      onSubViewChange({
        trail: [`Activity: ${activityTarget.fullName}`],
        onClose: () => setActivityTarget(null),
      });
    } else if (prefsTarget) {
      onSubViewChange({
        trail: [`Preferences: ${prefsTarget.fullName}`],
        onClose: () => setPrefsTarget(null),
      });
    } else {
      onSubViewChange(null);
    }
  }, [editorOpen, editingAdmin, activityTarget, prefsTarget, onSubViewChange]);

  const filteredAdmins = useMemo(() => {
    const q = search.trim().toLowerCase();
    return admins.filter((a) => {
      if (statusFilter === 'active' && !a.isActive) return false;
      if (statusFilter === 'inactive' && a.isActive) return false;
      if (!q) return true;
      return (
        a.fullName.toLowerCase().includes(q) ||
        a.username.toLowerCase().includes(q) ||
        a.adminCode.toLowerCase().includes(q) ||
        (a.email || '').toLowerCase().includes(q) ||
        (a.department || '').toLowerCase().includes(q)
      );
    });
  }, [admins, search, statusFilter]);

  const stats = useMemo(() => {
    const total = admins.length;
    const active = admins.filter((a) => a.isActive).length;
    const inactive = total - active;
    const totalStorageBytes = admins.reduce(
      (sum, a) => sum + Number(a.workspaceStats?.storageBytes || 0),
      0
    );
    return { total, active, inactive, totalStorageBytes };
  }, [admins]);

  function openCreateModal() {
    setEditingAdmin(null);
    setEditorTab('account');
    setFormError('');
    setFullName('');
    setUsername('');
    setEmail('');
    setMobile('');
    setPassword('');
    setDepartment('Administration');
    setDesignation('Administrator');
    setBio('');
    setIsSuperAdmin(false);
    setDataScope('own');
    setPermissions(createFullPermissionsMap());
    setEditorOpen(true);
  }

  function openEditModal(admin: AdminAccountRecord) {
    setEditingAdmin(admin);
    setEditorTab('account');
    setFormError('');
    setFullName(admin.fullName);
    setUsername(admin.username);
    setEmail(admin.email || '');
    setMobile(admin.mobile || '');
    setPassword('');
    setDepartment(admin.department || 'Administration');
    setDesignation(admin.designation || 'Administrator');
    setBio(admin.bio || '');
    setIsSuperAdmin(admin.isSuperAdmin);
    setDataScope(admin.isSuperAdmin ? 'all' : 'own');
    setPermissions(normalizePermissionsMap(admin.permissions));
    setEditorOpen(true);
  }

  function togglePermissionCell(moduleKey: AdminModuleKey, action: AdminPermissionAction) {
    setPermissions((prev) => {
      const currentMod = { ...prev[moduleKey] };
      const nextVal = !currentMod[action];
      currentMod[action] = nextVal;
      // Granting any write action automatically grants 'view'; removing 'view' clears write actions
      if (action !== 'view' && nextVal) {
        currentMod.view = true;
      } else if (action === 'view' && !nextVal) {
        for (const a of ADMIN_PERMISSION_ACTIONS) {
          currentMod[a] = false;
        }
      }
      return { ...prev, [moduleKey]: currentMod };
    });
  }

  function setModuleAllActions(moduleKey: AdminModuleKey, enabled: boolean) {
    setPermissions((prev) => {
      const nextMod: Record<AdminPermissionAction, boolean> = {
        view: enabled,
        add: enabled,
        edit: enabled,
        delete: enabled,
        publish: enabled,
        manage: enabled,
      };
      return { ...prev, [moduleKey]: nextMod };
    });
  }

  function applyRolePreset(presetId: string) {
    const preset = ADMIN_ROLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setIsSuperAdmin(false);
    setDataScope(preset.dataScope);
    setPermissions(normalizePermissionsMap(preset.permissions));
  }

  async function handleSaveAdmin(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!fullName.trim()) {
      setFormError('Full name is required.');
      return;
    }
    if (!editingAdmin) {
      if (username.trim().length < 3) {
        setFormError('Login ID / username must be at least 3 characters.');
        return;
      }
      if (!email.trim() || !email.includes('@')) {
        setFormError('A valid unique email address is required.');
        return;
      }
      if (password.length < 8) {
        setFormError('Initial password must be at least 8 characters.');
        return;
      }
    }

    setSaving(true);
    try {
      if (editingAdmin) {
        await apiRequest(`/api/admin/admins/${editingAdmin.id}`, {
          method: 'PUT',
          body: {
            fullName: fullName.trim(),
            email: editingAdmin.isSuperAdmin ? editingAdmin.email : email.trim(),
            mobile: mobile.trim(),
            department: department.trim(),
            designation: designation.trim(),
            bio: bio.trim(),
            isSuperAdmin: Boolean(editingAdmin.isSuperAdmin),
            dataScope: editingAdmin.isSuperAdmin ? 'all' : dataScope,
            permissions,
          },
        });
        setNotice(`Updated administrator account for ${fullName.trim()}.`);
      } else {
        const res = await apiRequest<{ admin: AdminAccountRecord }>('/api/admin/admins', {
          method: 'POST',
          body: {
            fullName: fullName.trim(),
            username: username.trim(),
            email: email.trim(),
            mobile: mobile.trim(),
            password,
            department: department.trim(),
            designation: designation.trim(),
            bio: bio.trim(),
            isSuperAdmin: false,
            dataScope,
            permissions,
          },
        });
        setNotice(
          `Created admin "${res.admin.fullName}" (${res.admin.adminCode} · Login ID: ${res.admin.username}).`
        );
      }
      setEditorOpen(false);
      await loadAdmins();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save administrator account.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(admin: AdminAccountRecord) {
    setError('');
    setNotice('');
    try {
      const nextActive = !admin.isActive;
      await apiRequest(`/api/admin/admins/${admin.id}/toggle-status`, {
        method: 'POST',
        body: { isActive: nextActive },
      });
      setNotice(
        `${admin.fullName} (${admin.adminCode}) is now ${nextActive ? 'Active' : 'Deactivated'}.`
      );
      await loadAdmins();
    } catch (err: any) {
      setError(err?.message || 'Failed to update admin status.');
    }
  }

  async function handleResetPasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError('');
    if (resetPasswordVal.length < 8) {
      setResetError('New password must be at least 8 characters.');
      return;
    }
    if (resetPasswordVal !== resetConfirmVal) {
      setResetError('Passwords do not match.');
      return;
    }
    setResetSaving(true);
    try {
      await apiRequest(`/api/admin/admins/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: { newPassword: resetPasswordVal },
      });
      setNotice(`Password reset successfully for ${resetTarget.fullName} (${resetTarget.adminCode}).`);
      setResetTarget(null);
      setResetPasswordVal('');
      setResetConfirmVal('');
    } catch (err: any) {
      setResetError(err?.message || 'Failed to reset password.');
    } finally {
      setResetSaving(false);
    }
  }

  function openPrefsModal(admin: AdminAccountRecord) {
    setPrefsTarget(admin);
    setPrefsDraft({
      ...getDefaultAdminPreferences(),
      ...admin.preferences,
      notifications: {
        ...getDefaultAdminPreferences().notifications,
        ...(admin.preferences?.notifications || {}),
      },
    });
  }

  async function handleSaveTargetPrefs(e: React.FormEvent) {
    e.preventDefault();
    if (!prefsTarget) return;
    setPrefsSaving(true);
    try {
      await apiRequest(`/api/admin/admins/${prefsTarget.id}/preferences`, {
        method: 'PUT',
        body: prefsDraft,
      });
      setNotice(`Updated individual preferences for ${prefsTarget.fullName} (${prefsTarget.adminCode}).`);
      setPrefsTarget(null);
      await loadAdmins();
    } catch (err: any) {
      setError(err?.message || 'Failed to save administrator preferences.');
    } finally {
      setPrefsSaving(false);
    }
  }

  async function openActivityModal(admin: AdminAccountRecord) {
    setActivityTarget(admin);
    setActivityLogs([]);
    setActivityLoading(true);
    try {
      const data = await apiRequest<{ logs: ActivityLogRecord[] }>(
        `/api/admin/admins/${admin.id}/activity?limit=60`
      );
      setActivityLogs(data.logs || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load admin activity.');
    } finally {
      setActivityLoading(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/admin/admins/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setNotice(`Removed administrator account "${deleteTarget.fullName}" (${deleteTarget.adminCode}).`);
      setDeleteTarget(null);
      await loadAdmins();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete admin account.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const assignedModuleLabelsForTarget = useMemo(() => {
    if (!prefsTarget) return ['dashboard', 'preferences'];
    return getAllowedAdminTabs({
      isSuperAdmin: prefsTarget.isSuperAdmin,
      permissions: prefsTarget.permissions,
    });
  }, [prefsTarget]);

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#172B4D] dark:text-white tracking-tight">
            Super Admin Control Panel
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Developer-exclusive control panel to create administrator accounts, assign separate modules, enforce granular permissions, and monitor admin activity.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={loadAdmins}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-700 hover:bg-[#F3F8FF] dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            data-testid="create-admin-btn"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            Create Admin
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Workspaces
          </div>
          <div className="mt-1.5 text-2xl font-bold text-[#172B4D] dark:text-white font-mono-tabular">
            {stats.total}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Accounts
          </div>
          <div className="mt-1.5 text-2xl font-bold text-emerald-600 dark:text-emerald-400 font-mono-tabular">
            {stats.active}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Deactivated Accounts
          </div>
          <div className="mt-1.5 text-2xl font-bold text-amber-600 dark:text-amber-400 font-mono-tabular">
            {stats.inactive}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-[#2196F3]" />
            Combined Storage
          </div>
          <div className="mt-1.5 text-2xl font-bold text-[#1565C0] dark:text-[#64B5F6] font-mono-tabular">
            {formatStorageBytes(stats.totalStorageBytes)}
          </div>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-sm text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, login ID, admin code, email, or department..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
          />
        </div>
        <div className="flex items-center gap-2">
          {(['all', 'active', 'inactive'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors capitalize ${
                statusFilter === st
                  ? 'bg-[#EBF5FF] dark:bg-[#2196F3]/20 text-[#1565C0] dark:text-[#64B5F6] border-[#2196F3]'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-[#DCE8F8] dark:border-slate-700 hover:bg-[#F3F8FF] dark:hover:bg-slate-800'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Admin Accounts Table */}
      <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E6F0FC] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-900/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="px-4 py-3">Administrator</th>
                <th className="px-4 py-3">Login ID / Email</th>
                <th className="px-4 py-3">Workspace Isolation</th>
                <th className="px-4 py-3">Workspace Data & Storage</th>
                <th className="px-4 py-3">Last Login</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                    Loading administrator workspaces...
                  </td>
                </tr>
              ) : filteredAdmins.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                    No administrator accounts match the current filter.
                  </td>
                </tr>
              ) : (
                filteredAdmins.map((admin) => {
                  const isSelf = admin.id === currentUser.id;
                  const isPrimary = admin.username.toLowerCase() === 'admin';
                  const ws = admin.workspaceStats;
                  const isInspected = inspectedWorkspaceId === admin.id;
                  return (
                    <tr
                      key={admin.id}
                      data-testid={`admin-row-${admin.username}`}
                      className={`hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40 transition-colors ${
                        isInspected ? 'bg-[#EBF5FF]/60 dark:bg-[#2196F3]/10' : ''
                      }`}
                    >
                      <td className="px-4 py-3.5 align-top">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#172B4D] dark:text-white">
                            {admin.fullName}
                          </span>
                          {admin.isSuperAdmin && (
                            <Crown
                              className="w-3.5 h-3.5 text-amber-500 shrink-0"
                              aria-label="Super Admin"
                            />
                          )}
                          {isSelf && (
                            <span className="text-[11px] font-semibold text-[#1565C0] dark:text-[#64B5F6]">
                              (You)
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {admin.designation || 'Administrator'} · {admin.department || 'Administration'}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="font-mono-tabular text-xs font-semibold text-[#172B4D] dark:text-slate-200">
                          {admin.username}{' '}
                          <span className="text-slate-400 font-normal">({admin.adminCode})</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[200px]">
                          {admin.email || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="text-xs font-semibold text-[#172B4D] dark:text-slate-200 flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-[#2196F3] shrink-0" />
                          {admin.isSuperAdmin ? 'Master Super Admin' : 'Independent Workspace'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {admin.isSuperAdmin
                            ? 'All 11 Modules + Super Admin Control'
                            : `${admin.assignedModules.length} of ${ADMIN_MODULE_DEFINITIONS.length} modules · Isolated DB & Files`}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        {ws ? (
                          <div className="space-y-1 text-xs">
                            <div className="font-mono-tabular text-[#172B4D] dark:text-slate-200">
                              <span className="font-semibold">{ws.studentsCount}</span> Stu ·{' '}
                              <span className="font-semibold">{ws.teachersCount}</span> Tch ·{' '}
                              <span className="font-semibold">{ws.subjectsCount}</span> Sub ·{' '}
                              <span className="font-semibold">{ws.examinationsCount}</span> Exm
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                              {ws.questionsCount} Qs · {ws.resultsCount} Results · {ws.uploadedFilesCount} File{ws.uploadedFilesCount === 1 ? '' : 's'} ({formatStorageBytes(ws.storageBytes)})
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Workspace ready</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="text-xs font-mono-tabular text-[#172B4D] dark:text-slate-200">
                          {formatDateTime(admin.lastLoginAt)}
                        </div>
                        {admin.lastLoginIp && (
                          <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                            IP: {admin.lastLoginIp}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            admin.isActive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              admin.isActive ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                          {admin.isActive ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {onOpenWorkspace && !isSelf && (
                            <button
                              type="button"
                              data-testid={`open-workspace-${admin.username}`}
                              onClick={() =>
                                onOpenWorkspace({
                                  id: admin.id,
                                  fullName: admin.fullName,
                                  adminCode: admin.adminCode,
                                  username: admin.username,
                                })
                              }
                              title={`Open ${admin.fullName}'s independent workspace`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 mr-1 rounded-lg text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-[#2196F3]/15 hover:bg-[#DCEEFF] dark:hover:bg-[#2196F3]/25 transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Open
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(admin)}
                            title="Edit account & permissions"
                            aria-label={`Edit ${admin.fullName}`}
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-[#EBF5FF] dark:hover:bg-slate-800 hover:text-[#1565C0] dark:hover:text-[#64B5F6]"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openPrefsModal(admin)}
                            title="Manage admin preferences"
                            aria-label={`Preferences for ${admin.fullName}`}
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-[#EBF5FF] dark:hover:bg-slate-800 hover:text-[#1565C0] dark:hover:text-[#64B5F6]"
                          >
                            <Sliders className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openActivityModal(admin)}
                            title="View admin activity log"
                            aria-label={`Activity for ${admin.fullName}`}
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-[#EBF5FF] dark:hover:bg-slate-800 hover:text-[#1565C0] dark:hover:text-[#64B5F6]"
                          >
                            <Activity className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(admin);
                              setResetPasswordVal('');
                              setResetConfirmVal('');
                              setResetError('');
                            }}
                            title="Reset password"
                            aria-label={`Reset password for ${admin.fullName}`}
                            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-[#EBF5FF] dark:hover:bg-slate-800 hover:text-[#1565C0] dark:hover:text-[#64B5F6]"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                          {!isSelf && !isPrimary && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleStatus(admin)}
                                title={admin.isActive ? 'Deactivate admin' : 'Activate admin'}
                                aria-label={`${admin.isActive ? 'Deactivate' : 'Activate'} ${admin.fullName}`}
                                className={`p-1.5 rounded-lg ${
                                  admin.isActive
                                    ? 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                    : 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                }`}
                              >
                                {admin.isActive ? (
                                  <UserX className="w-4 h-4" />
                                ) : (
                                  <UserCheck className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(admin)}
                                title="Delete admin"
                                aria-label={`Delete ${admin.fullName}`}
                                className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Admin & Permissions Matrix Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/55 p-4 overflow-y-auto">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-editor-title"
            className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl shadow-2xl my-auto max-h-[92vh] flex flex-col"
          >
            <div className="px-6 py-4 border-b border-[#E6F0FC] dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3
                  id="admin-editor-title"
                  className="text-base font-bold text-[#172B4D] dark:text-white"
                >
                  {editingAdmin
                    ? `Edit Administrator — ${editingAdmin.fullName} (${editingAdmin.adminCode})`
                    : 'Create New Administrator Account'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Configure credentials, access scope, assigned modules, and granular action permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Sub-tabs */}
            <div className="px-6 pt-3 border-b border-[#E6F0FC] dark:border-slate-800 flex items-center gap-4">
              <button
                type="button"
                onClick={() => setEditorTab('account')}
                className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors ${
                  editorTab === 'account'
                    ? 'border-[#2196F3] text-[#1565C0] dark:text-[#64B5F6]'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#172B4D] dark:hover:text-white'
                }`}
              >
                1. Account & Access Scope
              </button>
              <button
                type="button"
                onClick={() => setEditorTab('permissions')}
                data-testid="admin-editor-permissions-tab"
                className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors ${
                  editorTab === 'permissions'
                    ? 'border-[#2196F3] text-[#1565C0] dark:text-[#64B5F6]'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#172B4D] dark:hover:text-white'
                }`}
              >
                2. Modules & Permissions Matrix
              </button>
            </div>

            <form onSubmit={handleSaveAdmin} className="flex-1 overflow-y-auto flex flex-col">
              <div className="p-6 space-y-5 flex-1 overflow-y-auto">
                {formError && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs font-medium text-red-700 dark:text-red-300">
                    {formError}
                  </div>
                )}

                {editorTab === 'account' ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Full Name *
                        </label>
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="e.g. Priya Sharma"
                          className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Unique Login ID (Username) *
                        </label>
                        <input
                          type="text"
                          required
                          disabled={Boolean(editingAdmin)}
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="e.g. priya.admin"
                          className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Email Address *
                        </label>
                        <input
                          type="email"
                          required
                          disabled={Boolean(editingAdmin?.isSuperAdmin)}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="admin@supersoniccomputers.edu"
                          className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60"
                        />
                        {editingAdmin?.isSuperAdmin && (
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            Locked to the authorized developer email.
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Mobile Number
                        </label>
                        <input
                          type="text"
                          value={mobile}
                          onChange={(e) => setMobile(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                        />
                      </div>
                      {!editingAdmin && (
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Initial Password (min 8 characters) *
                          </label>
                          <PasswordInput
                            id="create-admin-password"
                            required
                            minLength={8}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Set a strong password"
                            resetKey={editorOpen}
                            toggleLabelContext="admin password"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Department
                        </label>
                        <input
                          type="text"
                          value={department}
                          onChange={(e) => setDepartment(e.target.value)}
                          placeholder="Academics / Examinations"
                          className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Designation
                        </label>
                        <input
                          type="text"
                          value={designation}
                          onChange={(e) => setDesignation(e.target.value)}
                          placeholder="Content Administrator"
                          className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Profile Notes / Bio
                      </label>
                      <textarea
                        rows={2}
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        placeholder="Optional description of administrative responsibilities..."
                        className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                      />
                    </div>

                    {/* Role & Data Scope */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
                      <div className="p-3.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#FAFCFF] dark:bg-slate-950">
                        <div className="flex items-start gap-2.5">
                          {isSuperAdmin ? (
                            <Crown className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                          ) : (
                            <Shield className="w-4 h-4 text-[#2196F3] mt-0.5 shrink-0" />
                          )}
                          <div>
                            <div className="text-xs font-semibold text-[#172B4D] dark:text-white">
                              {isSuperAdmin
                                ? 'Developer Super Admin (Exclusive)'
                                : 'Full Portal Administrator'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {isSuperAdmin
                                ? 'Full access to all 11 modules, all records, and this developer-only Super Admin Portal.'
                                : 'Full management access across all 11 modules, records, and settings by default. Super Admin Control remains exclusive to the developer.'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#FAFCFF] dark:bg-slate-950">
                        <div className="flex items-start gap-2.5">
                          <Layers className="w-4 h-4 text-[#2196F3] mt-0.5 shrink-0" />
                          <div>
                            <div className="text-xs font-semibold text-[#172B4D] dark:text-white">
                              {isSuperAdmin
                                ? 'Master Control + Isolated Own Workspace'
                                : 'Strict Multi-Tenant Workspace Isolation'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {isSuperAdmin
                                ? 'Can inspect any Admin workspace and monitor all Admin logs from Super Admin Control.'
                                : 'Enforced automatically: students, teachers, subjects, questions, exams, results, files, branding, settings, and audit logs are 100% isolated to this Admin.'}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {isSuperAdmin ? (
                      <div className="p-4 rounded-xl bg-[#EBF5FF] dark:bg-[#2196F3]/15 border border-[#CBDDF5] dark:border-[#2196F3]/40 text-xs text-[#1565C0] dark:text-[#64B5F6] flex items-center gap-2.5">
                        <Shield className="w-4 h-4 shrink-0" />
                        <span>
                          Developer Super Admin privileges are enabled for this account. Full permissions across all 11 modules are automatically maintained exclusively for the developer account.
                        </span>
                      </div>
                    ) : (
                      <>
                        {/* Role Presets */}
                        <div>
                          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                            Quick Role Templates
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {ADMIN_ROLE_PRESETS.map((preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => applyRolePreset(preset.id)}
                                className="text-left p-2.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#FAFCFF] dark:bg-slate-950 hover:border-[#2196F3] transition-colors"
                              >
                                <div className="text-xs font-semibold text-[#172B4D] dark:text-white">
                                  {preset.label}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                                  {preset.description}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* 11 x 6 Permissions Matrix */}
                        <div className="border border-[#DCE8F8] dark:border-slate-800 rounded-xl overflow-hidden">
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="bg-[#FAFCFF] dark:bg-slate-950 border-b border-[#E6F0FC] dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                  <th className="px-3.5 py-2.5">Module</th>
                                  {ADMIN_PERMISSION_ACTIONS.map((action) => (
                                    <th key={action} className="px-2 py-2.5 text-center">
                                      {ACTION_LABELS[action]}
                                    </th>
                                  ))}
                                  <th className="px-3 py-2.5 text-right">Quick</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800 text-xs">
                                {ADMIN_MODULE_DEFINITIONS.map((mod) => {
                                  const modPerms = permissions[mod.key];
                                  const allChecked = ADMIN_PERMISSION_ACTIONS.every(
                                    (a) => modPerms?.[a]
                                  );
                                  return (
                                    <tr
                                      key={mod.key}
                                      className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40"
                                    >
                                      <td className="px-3.5 py-2.5">
                                        <div className="font-semibold text-[#172B4D] dark:text-white">
                                          {mod.label}
                                        </div>
                                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                          {mod.description}
                                        </div>
                                      </td>
                                      {ADMIN_PERMISSION_ACTIONS.map((action) => {
                                        const checked = Boolean(modPerms?.[action]);
                                        return (
                                          <td key={action} className="px-2 py-2.5 text-center">
                                            <input
                                              type="checkbox"
                                              aria-label={`${mod.label} ${ACTION_LABELS[action]}`}
                                              data-testid={`perm-${mod.key}-${action}`}
                                              checked={checked}
                                              onChange={() =>
                                                togglePermissionCell(mod.key, action)
                                              }
                                              className="w-4 h-4 rounded border-slate-300 text-[#2196F3] focus:ring-[#2196F3] cursor-pointer"
                                            />
                                          </td>
                                        );
                                      })}
                                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setModuleAllActions(mod.key, !allChecked)
                                          }
                                          className="text-[11px] font-semibold text-[#2196F3] hover:underline"
                                        >
                                          {allChecked ? 'Clear' : 'All'}
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-[#E6F0FC] dark:border-slate-800 flex items-center justify-between gap-3 bg-[#FAFCFF] dark:bg-slate-900/60">
                <div>
                  {editorTab === 'account' ? (
                    <button
                      type="button"
                      onClick={() => setEditorTab('permissions')}
                      className="text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] hover:underline"
                    >
                      Configure Modules & Permissions →
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditorTab('account')}
                      className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline"
                    >
                      ← Back to Account Details
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditorOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    data-testid="save-admin-btn"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {saving
                      ? 'Saving...'
                      : editingAdmin
                      ? 'Save Changes'
                      : 'Create Administrator'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Admin Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/55 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-[#E6F0FC] dark:border-slate-800">
              <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                Reset Password — {resetTarget.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Close reset password modal"
                className="p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  New Password (min 8 characters)
                </label>
                <PasswordInput
                  id="reset-admin-new-pw"
                  required
                  minLength={8}
                  value={resetPasswordVal}
                  onChange={(e) => setResetPasswordVal(e.target.value)}
                  placeholder="Enter new password"
                  resetKey={Boolean(resetTarget)}
                  toggleLabelContext="new admin password"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Confirm New Password
                </label>
                <PasswordInput
                  id="reset-admin-confirm-pw"
                  required
                  minLength={8}
                  value={resetConfirmVal}
                  onChange={(e) => setResetConfirmVal(e.target.value)}
                  placeholder="Re-enter new password"
                  resetKey={Boolean(resetTarget)}
                  toggleLabelContext="confirm admin password"
                />
              </div>
              {resetError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">{resetError}</p>
              )}
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
                >
                  {resetSaving ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Individual Admin Preferences Modal */}
      {prefsTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/55 p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-[#E6F0FC] dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                  Preferences — {prefsTarget.fullName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Changes apply strictly to {prefsTarget.adminCode} without affecting other admins.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrefsTarget(null)}
                aria-label="Close preferences modal"
                className="p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveTargetPrefs} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Theme Mode
                  </label>
                  <select
                    value={prefsDraft.themeMode}
                    onChange={(e) =>
                      setPrefsDraft((p) => ({
                        ...p,
                        themeMode: e.target.value === 'dark' ? 'dark' : 'light',
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                  >
                    <option value="light">Light Theme</option>
                    <option value="dark">Dark Theme</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Dashboard Layout
                  </label>
                  <select
                    value={prefsDraft.dashboardLayout}
                    onChange={(e) =>
                      setPrefsDraft((p) => ({
                        ...p,
                        dashboardLayout: e.target.value as AdminPreferences['dashboardLayout'],
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                  >
                    <option value="standard">Standard</option>
                    <option value="compact">Compact</option>
                    <option value="analytics_first">Analytics Focus</option>
                    <option value="operations_first">Operations First</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Default Landing Page
                  </label>
                  <select
                    value={prefsDraft.defaultLandingPage}
                    onChange={(e) =>
                      setPrefsDraft((p) => ({ ...p, defaultLandingPage: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                  >
                    {assignedModuleLabelsForTarget.map((tabId) => (
                      <option key={tabId} value={tabId}>
                        {tabId}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Language
                  </label>
                  <select
                    value={prefsDraft.language}
                    onChange={(e) =>
                      setPrefsDraft((p) => ({
                        ...p,
                        language: e.target.value as AdminPreferences['language'],
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                  >
                    <option value="en">English (US)</option>
                    <option value="en-GB">English (UK)</option>
                    <option value="hi">हिन्दी (Hindi)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Table Density
                  </label>
                  <select
                    value={prefsDraft.tableDensity}
                    onChange={(e) =>
                      setPrefsDraft((p) => ({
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
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Rows Per Page
                  </label>
                  <select
                    value={prefsDraft.tableRowsPerPage}
                    onChange={(e) =>
                      setPrefsDraft((p) => ({
                        ...p,
                        tableRowsPerPage: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white"
                  >
                    <option value={10}>10 rows</option>
                    <option value={20}>20 rows</option>
                    <option value={30}>30 rows</option>
                    <option value={50}>50 rows</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPrefsTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={prefsSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
                >
                  {prefsSaving ? 'Saving...' : 'Save Preferences'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Individual Admin Activity Modal */}
      {activityTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/55 p-4">
          <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl shadow-2xl max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 border-b border-[#E6F0FC] dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                  Audit Activity — {activityTarget.fullName} ({activityTarget.adminCode})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Last Login: {formatDateTime(activityTarget.lastLoginAt)}
                  {activityTarget.lastLoginIp ? ` · IP ${activityTarget.lastLoginIp}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivityTarget(null)}
                aria-label="Close activity modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              {activityLoading ? (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  Loading audit records...
                </div>
              ) : activityLogs.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No recorded audit activity for this administrator yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#DCE8F8] dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#FAFCFF] dark:bg-slate-950 border-b border-[#E6F0FC] dark:border-slate-800 text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                        <th className="px-3 py-2.5">Date & Time</th>
                        <th className="px-3 py-2.5">Action</th>
                        <th className="px-3 py-2.5">Module</th>
                        <th className="px-3 py-2.5">Record</th>
                        <th className="px-3 py-2.5">Details</th>
                        <th className="px-3 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800">
                      {activityLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="px-3 py-2.5 font-mono-tabular whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {formatDateTime(log.createdAt)}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-[#172B4D] dark:text-white whitespace-nowrap">
                            {log.action}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {log.module}
                          </td>
                          <td className="px-3 py-2.5 font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {log.entityId ? `#${log.entityId}` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                            {log.details}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`font-semibold uppercase text-[10px] ${
                                log.status === 'denied' || log.status === 'failed'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {log.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/55 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                  Delete Administrator Account?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  You are about to permanently remove{' '}
                  <strong>
                    {deleteTarget.fullName} ({deleteTarget.adminCode})
                  </strong>
                  . Historical audit logs and institute records created by this admin will be preserved safely.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 mt-5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg"
              >
                {deleting ? 'Deleting...' : 'Delete Administrator'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
