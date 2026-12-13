import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  RefreshCw,
  Download,
  FileSpreadsheet,
  FileText,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  RotateCcw,
  Eye,
  X,
  PlusCircle,
  Pencil,
  Upload,
  LogIn,
  LogOut,
  KeyRound,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Lock,
  Monitor,
  Clock,
  Layers,
  FilterX,
} from 'lucide-react';
import {
  ActivityLogDiffDrawer,
  type InspectableAuditLog,
} from './ActivityLogDiffDrawer';
import { apiRequest } from '../../lib/api';
import { useBranding } from '../../context/BrandingContext';
import type {
  ActivityLogRecord,
  ActivityLogsResponse,
  ActivityLogStats,
} from '../../types';
import { formatAuditTimestamp } from '../../utils/auditTrail';
import {
  exportActivityLogsToCsv,
  exportActivityLogsToExcel,
  exportActivityLogsToPdf,
} from '../../utils/exportReports';
import type { AdminTabNavigationProps } from './AdminPortal';

type ViewMode = 'all' | 'deleted' | 'security';

const ACTION_TYPE_OPTIONS = [
  'ADDED',
  'EDITED',
  'UPDATED',
  'DELETED',
  'RESTORED',
  'PUBLISHED',
  'UPLOADED',
  'SUBMITTED',
  'LOGIN',
  'LOGOUT',
  'LOGIN_FAILED',
  'UNAUTHORIZED',
  'RESET',
];

function getActionMeta(actionType: string, status?: string): {
  label: string;
  colorClass: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  const t = (actionType || 'UPDATED').toUpperCase();
  if (status === 'denied' || t === 'UNAUTHORIZED') {
    return {
      label: 'Unauthorized',
      colorClass: 'text-rose-700 dark:text-rose-400',
      Icon: ShieldAlert,
    };
  }
  if (status === 'failed' || t === 'LOGIN_FAILED') {
    return {
      label: 'Login Failed',
      colorClass: 'text-rose-600 dark:text-rose-400',
      Icon: AlertTriangle,
    };
  }
  switch (t) {
    case 'ADDED':
      return {
        label: 'Added',
        colorClass: 'text-emerald-700 dark:text-emerald-400',
        Icon: PlusCircle,
      };
    case 'EDITED':
    case 'UPDATED':
      return {
        label: t === 'EDITED' ? 'Edited' : 'Updated',
        colorClass: 'text-[#1565C0] dark:text-sky-400',
        Icon: Pencil,
      };
    case 'DELETED':
      return {
        label: 'Deleted',
        colorClass: 'text-rose-700 dark:text-rose-400',
        Icon: Trash2,
      };
    case 'RESTORED':
      return {
        label: 'Restored',
        colorClass: 'text-emerald-700 dark:text-emerald-400',
        Icon: RotateCcw,
      };
    case 'PUBLISHED':
      return {
        label: 'Published',
        colorClass: 'text-indigo-700 dark:text-indigo-400',
        Icon: CheckCircle2,
      };
    case 'UPLOADED':
      return {
        label: 'Uploaded',
        colorClass: 'text-sky-700 dark:text-sky-400',
        Icon: Upload,
      };
    case 'SUBMITTED':
      return {
        label: 'Submitted',
        colorClass: 'text-teal-700 dark:text-teal-400',
        Icon: CheckCircle2,
      };
    case 'LOGIN':
      return {
        label: 'Signed In',
        colorClass: 'text-slate-600 dark:text-slate-300',
        Icon: LogIn,
      };
    case 'LOGOUT':
      return {
        label: 'Signed Out',
        colorClass: 'text-slate-600 dark:text-slate-300',
        Icon: LogOut,
      };
    case 'RESET':
      return {
        label: 'Reset',
        colorClass: 'text-amber-700 dark:text-amber-400',
        Icon: KeyRound,
      };
    default:
      return {
        label: t,
        colorClass: 'text-slate-600 dark:text-slate-300',
        Icon: Layers,
      };
  }
}

function getRoleColor(role: string): string {
  switch (role.toLowerCase()) {
    case 'admin':
      return 'text-[#1565C0] dark:text-sky-400';
    case 'teacher':
      return 'text-indigo-700 dark:text-indigo-400';
    case 'student':
      return 'text-emerald-700 dark:text-emerald-400';
    default:
      return 'text-rose-600 dark:text-rose-400';
  }
}

export function AdminActivityLogsTab({
  onSubViewChange,
  currentUser,
  preferences,
}: AdminTabNavigationProps) {
  const { branding } = useBranding();
  const canRestoreRecords = Boolean(currentUser?.isSuperAdmin);
  const pageLimit = preferences?.tableRowsPerPage || 30;

  const [viewMode, setViewMode] = useState<ViewMode>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [actionTypeFilter, setActionTypeFilter] = useState('all');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [logs, setLogs] = useState<ActivityLogRecord[]>([]);
  const [stats, setStats] = useState<ActivityLogStats>({
    totalLogs: 0,
    todayCount: 0,
    deletedCount: 0,
    restorableCount: 0,
    securityAlertsCount: 0,
  });
  const [availableModules, setAvailableModules] = useState<string[]>([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: pageLimit,
    total: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'excel' | 'pdf' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [selectedLog, setSelectedLog] = useState<ActivityLogRecord | null>(null);
  const [pendingRestoreLog, setPendingRestoreLog] = useState<ActivityLogRecord | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Debounce search query
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  // Sync sub-view breadcrumb when inspecting a server log entry
  useEffect(() => {
    if (!onSubViewChange) return;
    if (selectedLog) {
      onSubViewChange({
        trail: [`Audit Log #${selectedLog.id}`],
        onClose: () => setSelectedLog(null),
      });
    } else {
      onSubViewChange(null);
    }
    return () => onSubViewChange(null);
  }, [selectedLog, onSubViewChange]);

  const buildQueryString = useCallback(
    (exportAll = false) => {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (roleFilter !== 'all') params.set('role', roleFilter);
      if (actionTypeFilter !== 'all') params.set('actionType', actionTypeFilter);
      if (moduleFilter !== 'all') params.set('module', moduleFilter);
      if (fromDate) params.set('fromDate', fromDate);
      if (toDate) params.set('toDate', toDate);
      if (viewMode === 'deleted') params.set('deletedOnly', 'true');
      if (viewMode === 'security') params.set('securityOnly', 'true');
      if (exportAll) {
        params.set('all', 'true');
      } else {
        params.set('page', String(page));
        params.set('limit', String(pageLimit));
      }
      return params.toString();
    },
    [
      debouncedSearch,
      roleFilter,
      actionTypeFilter,
      moduleFilter,
      fromDate,
      toDate,
      viewMode,
      page,
      pageLimit,
    ]
  );

  const fetchLogs = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setErrorMsg(null);
      try {
        const qs = buildQueryString(false);
        const data = await apiRequest<ActivityLogsResponse>(
          `/api/admin/activity-logs?${qs}`,
          { dedupe: false }
        );
        setLogs(data.logs || []);
        setPagination(data.pagination);
        setStats(data.stats);
        if (data.filters?.modules) {
          setAvailableModules(data.filters.modules);
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Failed to load activity logs.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [buildQueryString]
  );

  useEffect(() => {
    fetchLogs(false);
  }, [fetchLogs]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      roleFilter !== 'all' ||
      actionTypeFilter !== 'all' ||
      moduleFilter !== 'all' ||
      fromDate ||
      toDate ||
      viewMode !== 'all'
  );

  function clearFilters() {
    setSearch('');
    setDebouncedSearch('');
    setRoleFilter('all');
    setActionTypeFilter('all');
    setModuleFilter('all');
    setFromDate('');
    setToDate('');
    setViewMode('all');
    setPage(1);
  }

  async function handleExport(kind: 'csv' | 'excel' | 'pdf') {
    setExporting(kind);
    setErrorMsg(null);
    try {
      const qs = buildQueryString(true);
      const data = await apiRequest<ActivityLogsResponse>(
        `/api/admin/activity-logs?${qs}`,
        { dedupe: false }
      );
      const exportRows = data.logs || [];
      if (exportRows.length === 0) {
        setErrorMsg('No activity logs match the current filters to export.');
        return;
      }
      const summaryParts: string[] = [];
      if (viewMode === 'deleted') summaryParts.push('Deleted Records');
      else if (viewMode === 'security') summaryParts.push('Security & Access Events');
      if (roleFilter !== 'all') summaryParts.push(`Role: ${roleFilter.toUpperCase()}`);
      if (moduleFilter !== 'all') summaryParts.push(`Module: ${moduleFilter}`);
      if (fromDate || toDate) {
        summaryParts.push(`Dates: ${fromDate || 'Start'} to ${toDate || 'Today'}`);
      }
      const summary =
        summaryParts.length > 0 ? summaryParts.join(' · ') : 'All Recorded Activities';

      if (kind === 'csv') {
        exportActivityLogsToCsv(exportRows, branding);
      } else if (kind === 'excel') {
        exportActivityLogsToExcel(exportRows, branding);
      } else {
        await exportActivityLogsToPdf(exportRows, summary, branding);
      }
      setSuccessMsg(
        `Exported ${exportRows.length} activity log record(s) to ${kind.toUpperCase()}.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to export activity logs as ${kind.toUpperCase()}.`);
    } finally {
      setExporting(null);
    }
  }

  async function confirmRestore(log: ActivityLogRecord) {
    if (!log.restoreSnapshotId) return;
    setRestoring(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ success: boolean; message: string; label: string }>(
        `/api/admin/activity-logs/restore/${log.restoreSnapshotId}`,
        { method: 'POST', body: {} }
      );
      setSuccessMsg(res.message || `Restored "${log.entityLabel || 'record'}" successfully.`);
      setPendingRestoreLog(null);
      if (selectedLog?.id === log.id) {
        setSelectedLog(null);
      }
      await fetchLogs(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to restore the deleted record.');
    } finally {
      setRestoring(false);
    }
  }

  const selectedInspectableLog: InspectableAuditLog | null = useMemo(() => {
    if (!selectedLog) return null;
    return {
      idLabel: `LOG #${selectedLog.id}`,
      actorName: selectedLog.actorName,
      actorIdentifier:
        selectedLog.actorIdentifier ||
        (selectedLog.actorUserId ? `USR-${selectedLog.actorUserId}` : null),
      actorRole: selectedLog.actorRole,
      actionType: selectedLog.actionType || 'UPDATED',
      action: selectedLog.action,
      module: selectedLog.module || 'System',
      entityLabel: selectedLog.entityLabel,
      details: selectedLog.details,
      status: selectedLog.status,
      ipAddress: selectedLog.ipAddress,
      deviceInfo: selectedLog.deviceInfo,
      timestamp: selectedLog.createdAt,
      beforeData: selectedLog.beforeData ?? null,
      afterData: selectedLog.afterData ?? null,
      canRestore: Boolean(selectedLog.canRestore && canRestoreRecords),
      restoredAt: selectedLog.restoredAt,
      restoredByName: selectedLog.restoredByName,
      immutableNote:
        'Audit records are read-only and protected against modification or deletion.',
    };
  }, [selectedLog, canRestoreRecords]);

  return (
    <div className="space-y-5">
      {/* Top-Level Audit Source Switcher */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#172B4D] dark:text-white">
            Activity Logs &amp; Audit Trail
          </h2>
          <p className="mt-0.5 text-xs text-[#5A6A85] dark:text-slate-400">
            Inspect full immutable server-side audit history, before/after diffs, and deleted record recovery.
          </p>
        </div>
      </div>

      <div className="space-y-5">
      {/* Server Header Actions Row */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5A6A85] dark:text-slate-400">
          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
            <Lock className="h-3.5 w-3.5" />
            Immutable server-side audit log
          </span>
          <span>·</span>
          <span>Real-time tracking across Admin, Teacher &amp; Student portals</span>
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fetchLogs(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE8F8] bg-white px-3 py-2 text-xs font-semibold text-[#172B4D] transition-colors hover:bg-[#F3F8FF] disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE8F8] bg-white px-3 py-2 text-xs font-semibold text-[#172B4D] transition-colors hover:bg-[#F3F8FF] disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 text-slate-500" />
            {exporting === 'csv' ? 'Exporting…' : 'CSV'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('excel')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE8F8] bg-white px-3 py-2 text-xs font-semibold text-[#172B4D] transition-colors hover:bg-[#F3F8FF] disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            {exporting === 'excel' ? 'Exporting…' : 'Excel'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2196F3] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1976D2] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5" />
            {exporting === 'pdf' ? 'Exporting…' : 'Export PDF'}
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {errorMsg && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-500 hover:text-rose-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {successMsg && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-600 hover:text-emerald-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Summary Metric Strip (Single-Elevation Flat Cards) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setViewMode('all');
            setPage(1);
          }}
          className={`rounded-xl border p-4 text-left transition-colors ${
            viewMode === 'all'
              ? 'border-[#2196F3] bg-[#F8FBFF] dark:border-sky-500/70 dark:bg-slate-900'
              : 'border-[#DCE8F8] bg-white hover:bg-[#F8FBFF] dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Total Audit Events</span>
            <ShieldCheck className="h-4 w-4 text-[#2196F3]" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
            {stats.totalLogs.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            Permanent database history
          </p>
        </button>

        <div className="rounded-xl border border-[#DCE8F8] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Recorded Today</span>
            <Clock className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
            {stats.todayCount.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            UTC date {new Date().toISOString().slice(0, 10)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setViewMode('deleted');
            setPage(1);
          }}
          className={`rounded-xl border p-4 text-left transition-colors ${
            viewMode === 'deleted'
              ? 'border-rose-400 bg-rose-50/40 dark:border-rose-500/70 dark:bg-rose-950/20'
              : 'border-[#DCE8F8] bg-white hover:bg-[#F8FBFF] dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Deleted Records</span>
            <Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
              {stats.deletedCount.toLocaleString()}
            </span>
            <span className="font-mono-tabular text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              {stats.restorableCount} restorable
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            Click to inspect &amp; restore
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('security');
            setPage(1);
          }}
          className={`rounded-xl border p-4 text-left transition-colors ${
            viewMode === 'security'
              ? 'border-amber-400 bg-amber-50/40 dark:border-amber-500/70 dark:bg-amber-950/20'
              : 'border-[#DCE8F8] bg-white hover:bg-[#F8FBFF] dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Security &amp; Access Alerts</span>
            <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
            {stats.securityAlertsCount.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            Failed logins &amp; blocked requests
          </p>
        </button>
      </div>

      {/* Main Audit Console Card */}
      <div className="overflow-hidden rounded-xl border border-[#DCE8F8] bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Segmented View Bar & Filter Controls */}
        <div className="space-y-3 border-b border-[#E8F1FC] p-4 dark:border-slate-800">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Segmented Switcher */}
            <div className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border border-[#DCE8F8] bg-[#F8FBFF] p-0.5 dark:border-slate-700 dark:bg-slate-800/70 self-start">
              {(
                [
                  { id: 'all', label: 'All Activities' },
                  {
                    id: 'deleted',
                    label: `Deleted Records (${stats.deletedCount})`,
                  },
                  {
                    id: 'security',
                    label: `Security Alerts (${stats.securityAlertsCount})`,
                  },
                ] as Array<{ id: ViewMode; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setViewMode(tab.id);
                    setPage(1);
                  }}
                  className={`rounded-md px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === tab.id
                      ? 'bg-white text-[#1565C0] shadow-xs dark:bg-slate-900 dark:text-sky-400'
                      : 'text-[#5A6A85] hover:text-[#172B4D] dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1565C0] hover:underline dark:text-sky-400 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <FilterX className="h-3.5 w-3.5" />
                Reset all filters
              </button>
            )}
          </div>

          {/* Search & Multi-Criteria Filter Row */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by user name, ID, action, record, or IP..."
                aria-label="Search activity logs"
                className="w-full rounded-lg border border-[#DCE8F8] bg-white py-2 pl-9 pr-3 text-xs text-[#172B4D] placeholder:text-slate-400 focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by user role"
              className="w-full sm:w-auto sm:min-w-[130px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Roles</option>
              <option value="admin">Admin</option>
              <option value="teacher">Teacher</option>
              <option value="student">Student</option>
              <option value="anonymous">Anonymous / External</option>
            </select>

            <select
              value={actionTypeFilter}
              onChange={(e) => {
                setActionTypeFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by activity type"
              className="w-full sm:w-auto sm:min-w-[155px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Activity Types</option>
              {ACTION_TYPE_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t.replace('_', ' ')}
                </option>
              ))}
            </select>

            <select
              value={moduleFilter}
              onChange={(e) => {
                setModuleFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by module"
              className="w-full sm:w-auto sm:min-w-[150px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Modules</option>
              {availableModules.map((mod) => (
                <option key={mod} value={mod}>
                  {mod}
                </option>
              ))}
            </select>

            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
                title="From Date"
                aria-label="From date"
                className="w-full sm:w-[144px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
                title="To Date"
                aria-label="To date"
                className="w-full sm:w-[144px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {/* Inline Restore Confirmation Banner when triggered from Table */}
        {pendingRestoreLog && !selectedLog && (
          <div className="flex flex-col gap-3 border-b border-amber-200 bg-amber-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/50 dark:bg-amber-950/30">
            <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-semibold">
                  Confirm Record Restoration: {pendingRestoreLog.entityLabel}
                </p>
                <p className="mt-0.5 text-[11px] opacity-90">
                  Deleted by {pendingRestoreLog.actorName} on{' '}
                  {formatAuditTimestamp(pendingRestoreLog.createdAt).fullDisplay}. Restoring
                  will recreate this record and log a new audit entry.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPendingRestoreLog(null)}
                disabled={restoring}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => confirmRestore(pendingRestoreLog)}
                disabled={restoring}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {restoring ? 'Restoring…' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        )}

        {/* Responsive Table */}
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-xs text-[#5A6A85] dark:text-slate-400">
              Loading immutable audit trail…
            </div>
          ) : logs.length === 0 ? (
            <div className="p-10 text-center">
              <ShieldCheck className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
              <p className="mt-2 text-sm font-semibold text-[#172B4D] dark:text-slate-200">
                No matching activity records found
              </p>
              <p className="mt-1 text-xs text-[#5A6A85] dark:text-slate-400">
                Try adjusting your search keywords, role, module, or date range filters.
              </p>
            </div>
          ) : (
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E8F1FC] bg-[#F8FBFF] text-[11px] font-semibold uppercase tracking-wide text-[#5A6A85] dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                  <th className="px-4 py-3">Date &amp; Exact Time</th>
                  <th className="px-4 py-3">User &amp; Role</th>
                  <th className="px-4 py-3">Action &amp; Module</th>
                  <th className="px-4 py-3">Details &amp; Record</th>
                  <th className="px-4 py-3">IP &amp; Device</th>
                  <th className="px-4 py-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FC] dark:divide-slate-800/80">
                {logs.map((log) => {
                  const ts = formatAuditTimestamp(log.createdAt);
                  const meta = getActionMeta(log.actionType || 'UPDATED', log.status);
                  const ActionIcon = meta.Icon;
                  const hasSnapshot = Boolean(log.beforeData || log.afterData);

                  const isSelected = selectedLog?.id === log.id;
                  return (
                    <tr
                      key={log.id}
                      onClick={() => setSelectedLog(log)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedLog(log);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      aria-label={`Inspect audit log #${log.id}: ${log.action}`}
                      className={`cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#2196F3] ${
                        isSelected
                          ? 'bg-[#EEF6FF] dark:bg-sky-950/35'
                          : 'hover:bg-[#F8FBFF]/90 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      {/* Date & Exact Time */}
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="font-mono-tabular font-semibold text-[#172B4D] dark:text-slate-100">
                          {ts.displayDate}
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-[11px] text-[#5A6A85] dark:text-slate-400">
                          {ts.exactTime}
                        </div>
                      </td>

                      {/* User & Role */}
                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-[#172B4D] dark:text-slate-100">
                          {log.actorName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="font-mono-tabular text-[#5A6A85] dark:text-slate-400">
                            {log.actorIdentifier || (log.actorUserId ? `USR-${log.actorUserId}` : '—')}
                          </span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className={`font-semibold uppercase ${getRoleColor(log.actorRole)}`}>
                            {log.actorRole}
                          </span>
                        </div>
                      </td>

                      {/* Action & Module */}
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className={`inline-flex items-center gap-1.5 font-semibold ${meta.colorClass}`}>
                          <ActionIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{meta.label}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-medium text-[#5A6A85] dark:text-slate-400">
                          {log.module || 'System'}
                        </div>
                      </td>

                      {/* Details & Target Entity */}
                      <td className="max-w-md px-4 py-3 align-top">
                        <div className="font-semibold text-[#172B4D] dark:text-slate-100">
                          {log.action}
                          {log.entityLabel && (
                            <span className="font-normal text-[#5A6A85] dark:text-slate-400">
                              {' '}
                              — {log.entityLabel}
                            </span>
                          )}
                          {log.entityId && (
                            <span className="ml-1.5 font-mono-tabular text-[11px] font-medium text-[#2196F3] dark:text-sky-400">
                              #{log.entityId}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-[#5A6A85] dark:text-slate-400">
                          {log.details}
                        </p>
                        {log.restoredAt && (
                          <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" />
                            Restored by {log.restoredByName || 'Admin'} on{' '}
                            {formatAuditTimestamp(log.restoredAt).displayDate}
                          </p>
                        )}
                      </td>

                      {/* IP & Device */}
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="font-mono-tabular text-[11px] font-medium text-[#172B4D] dark:text-slate-200">
                          {log.ipAddress || 'Unknown'}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
                          <Monitor className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="max-w-[160px] truncate" title={log.deviceInfo}>
                            {log.deviceInfo || 'Unknown Device'}
                          </span>
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedLog(log);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#172B4D] transition-colors hover:border-[#2196F3] hover:text-[#1565C0] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-sky-500 dark:hover:text-sky-400 whitespace-nowrap shrink-0"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            {hasSnapshot ? 'JSON Diff' : 'Details'}
                          </button>

                          {log.canRestore && canRestoreRecords && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPendingRestoreLog(log);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-900/50 whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Restore
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-col gap-2 border-t border-[#E8F1FC] px-4 py-3 text-xs text-[#5A6A85] sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:text-slate-400">
          <div className="font-mono-tabular">
            Showing{' '}
            <span className="font-semibold text-[#172B4D] dark:text-slate-200">
              {pagination.total === 0
                ? 0
                : (pagination.page - 1) * pagination.limit + 1}
              –{Math.min(pagination.page * pagination.limit, pagination.total)}
            </span>{' '}
            of{' '}
            <span className="font-semibold text-[#172B4D] dark:text-slate-200">
              {pagination.total.toLocaleString()}
            </span>{' '}
            audit records
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={pagination.page <= 1 || loading}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#172B4D] disabled:opacity-45 hover:bg-[#F3F8FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <span className="font-mono-tabular text-xs font-semibold text-[#172B4D] dark:text-slate-200">
              Page {pagination.page} / {pagination.totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              disabled={pagination.page >= pagination.totalPages || loading}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#172B4D] disabled:opacity-45 hover:bg-[#F3F8FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Slide-Over Formatted JSON Diff Inspector Side-Panel */}
      <ActivityLogDiffDrawer
        log={selectedInspectableLog}
        onClose={() => setSelectedLog(null)}
        onRestore={
          selectedLog?.canRestore && canRestoreRecords
            ? () => confirmRestore(selectedLog)
            : undefined
        }
        restoring={restoring}
      />
      </div>
    </div>
  );
}
