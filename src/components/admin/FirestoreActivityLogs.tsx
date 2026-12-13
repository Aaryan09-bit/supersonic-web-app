import React, { Component, useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, type User as FirebaseUser } from 'firebase/auth';
import {
  Search,
  RefreshCw,
  Download,
  FileText,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  Eye,
  X,
  PlusCircle,
  Pencil,
  Upload,
  LogIn,
  KeyRound,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Lock,
  Monitor,
  Clock,
  Layers,
  FilterX,
  Cloud,
  CloudUpload,
  RotateCcw,
} from 'lucide-react';
import { auth, googleProvider } from '../../lib/firebase';
import {
  fetchFirestoreActivityLogs,
  subscribeFirestoreActivityLogs,
  syncServerLogsToFirestore,
} from '../../lib/firestoreActivityLogs';
import { apiRequest } from '../../lib/api';
import { useBranding } from '../../context/BrandingContext';
import type { ActivityLogRecord, ActivityLogsResponse } from '../../types';
import { formatAuditTimestamp } from '../../utils/auditTrail';
import {
  exportActivityLogsToCsv,
  exportActivityLogsToPdf,
} from '../../utils/exportReports';
import {
  filterAndPaginateFirestoreLogs,
  VALID_ACTION_TYPES,
  type FirestoreActivityLogDoc,
} from '../../utils/firestoreAuditHelpers';
import {
  ActivityLogDiffDrawer,
  type InspectableAuditLog,
} from './ActivityLogDiffDrawer';
import type { AdminTabNavigationProps } from './AdminPortal';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class FirestoreAuditErrorBoundary extends Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected Firestore rendering error.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Firestore Activity Logs encountered an error</span>
            </div>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 whitespace-nowrap shrink-0"
            >
              Retry
            </button>
          </div>
          <p className="mt-2 break-all font-mono text-[11px] opacity-85">
            {this.state.message}
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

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
      return { label: 'Added', colorClass: 'text-emerald-700 dark:text-emerald-400', Icon: PlusCircle };
    case 'EDITED':
    case 'UPDATED':
      return {
        label: t === 'EDITED' ? 'Edited' : 'Updated',
        colorClass: 'text-[#1565C0] dark:text-sky-400',
        Icon: Pencil,
      };
    case 'DELETED':
      return { label: 'Deleted', colorClass: 'text-rose-700 dark:text-rose-400', Icon: Trash2 };
    case 'RESTORED':
      return { label: 'Restored', colorClass: 'text-emerald-700 dark:text-emerald-400', Icon: RotateCcw };
    case 'PUBLISHED':
      return { label: 'Published', colorClass: 'text-indigo-700 dark:text-indigo-400', Icon: CheckCircle2 };
    case 'UPLOADED':
      return { label: 'Uploaded', colorClass: 'text-sky-700 dark:text-sky-400', Icon: Upload };
    case 'SUBMITTED':
      return { label: 'Submitted', colorClass: 'text-teal-700 dark:text-teal-400', Icon: CheckCircle2 };
    case 'LOGIN':
      return { label: 'Signed In', colorClass: 'text-slate-600 dark:text-slate-300', Icon: LogIn };
    case 'RESET':
      return { label: 'Reset', colorClass: 'text-amber-700 dark:text-amber-400', Icon: KeyRound };
    default:
      return { label: t, colorClass: 'text-slate-600 dark:text-slate-300', Icon: Layers };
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

function toExportableRecords(rows: FirestoreActivityLogDoc[]): ActivityLogRecord[] {
  return rows.map((row, idx) => ({
    id: idx + 1,
    actorUserId: null,
    actorName: row.actorName,
    actorIdentifier: row.actorIdentifier,
    actorRole: row.actorRole,
    actionType: row.actionType,
    action: row.action,
    module: row.module,
    entityType: row.entityType,
    entityId: row.sourceLogId,
    entityLabel: row.entityLabel,
    details: row.details,
    beforeData: row.beforeData ?? null,
    afterData: row.afterData ?? null,
    ipAddress: row.ipAddress,
    deviceInfo: row.deviceInfo,
    status: row.status,
    restoreSnapshotId: null,
    canRestore: false,
    restoredAt: null,
    restoredByName: null,
    createdAt: row.occurredAt || row.createdAtIso || new Date().toISOString(),
  }));
}

interface FirestoreActivityLogsProps extends AdminTabNavigationProps {
  onSwitchToServerView?: () => void;
}

function FirestoreActivityLogsInner({
  onSubViewChange,
  onSwitchToServerView,
}: FirestoreActivityLogsProps) {
  const { branding } = useBranding();

  // Firebase Auth readiness (never attach Firestore listeners until auth is ready)
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(auth.currentUser);
  const [connectingGoogle, setConnectingGoogle] = useState(false);

  // Firestore data state
  const [rawLogs, setRawLogs] = useState<FirestoreActivityLogDoc[]>([]);
  const [fetchLimit, setFetchLimit] = useState(150);
  const [hasMoreCloudDocs, setHasMoreCloudDocs] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Search, Date Range, Facet Filters & Table Pagination
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [actionTypeFilter, setActionTypeFilter] = useState('all');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selectedLog, setSelectedLog] = useState<FirestoreActivityLogDoc | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 200);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (!onSubViewChange) return;
    if (selectedLog) {
      onSubViewChange({
        trail: [`Firestore Log ${selectedLog.id}`],
        onClose: () => setSelectedLog(null),
      });
    } else {
      onSubViewChange(null);
    }
    return () => onSubViewChange(null);
  }, [selectedLog, onSubViewChange]);

  // Real-time Firestore subscription (guarded strictly by authReady && firebaseUser)
  useEffect(() => {
    if (!authReady || !firebaseUser?.uid) {
      setRawLogs([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    const unsubscribe = subscribeFirestoreActivityLogs(
      firebaseUser.uid,
      { fromDate, toDate, maxDocs: fetchLimit },
      (rows, hasMore) => {
        setRawLogs(rows);
        setHasMoreCloudDocs(hasMore);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        const msg = err.message || 'Unable to read activity logs from Firestore.';
        if (/Quota exceeded/i.test(msg)) {
          setErrorMsg(
            'Firestore daily free-tier quota exceeded. Quota resets tomorrow; check Firebase Console for usage details.'
          );
        } else if (/permission|PERMISSION_DENIED/i.test(msg)) {
          setErrorMsg(
            'Firestore access denied. Please connect using an authorized, email-verified Admin Google account.'
          );
        } else {
          setErrorMsg(msg);
        }
      }
    );

    return () => unsubscribe();
  }, [authReady, firebaseUser?.uid, fromDate, toDate, fetchLimit]);

  const paginated = useMemo(
    () =>
      filterAndPaginateFirestoreLogs(rawLogs, {
        search: debouncedSearch,
        fromDate,
        toDate,
        role: roleFilter,
        actionType: actionTypeFilter,
        module: moduleFilter,
        page,
        pageSize,
      }),
    [rawLogs, debouncedSearch, fromDate, toDate, roleFilter, actionTypeFilter, moduleFilter, page, pageSize]
  );

  // Keep local page state synchronized when filters shrink totalPages
  useEffect(() => {
    if (page !== paginated.page) {
      setPage(paginated.page);
    }
  }, [page, paginated.page]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      fromDate ||
      toDate ||
      roleFilter !== 'all' ||
      actionTypeFilter !== 'all' ||
      moduleFilter !== 'all'
  );

  function clearFilters() {
    setSearch('');
    setDebouncedSearch('');
    setFromDate('');
    setToDate('');
    setRoleFilter('all');
    setActionTypeFilter('all');
    setModuleFilter('all');
    setPage(1);
  }

  async function handleConnectGoogleAdmin() {
    setConnectingGoogle(true);
    setErrorMsg(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setSuccessMsg('Connected to Google Admin. Live Firestore audit trail is now active.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Google sign-in was cancelled or failed.');
    } finally {
      setConnectingGoogle(false);
    }
  }

  const handleManualRefresh = useCallback(async () => {
    if (!firebaseUser?.uid) return;
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const rows = await fetchFirestoreActivityLogs(firebaseUser.uid, {
        fromDate,
        toDate,
        maxDocs: fetchLimit,
      });
      setRawLogs(rows);
      setHasMoreCloudDocs(rows.length >= fetchLimit);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to refresh Firestore activity logs.');
    } finally {
      setRefreshing(false);
    }
  }, [firebaseUser?.uid, fromDate, toDate, fetchLimit]);

  async function handleSyncServerLogs() {
    if (!firebaseUser?.uid) return;
    setSyncing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const serverData = await apiRequest<ActivityLogsResponse>(
        '/api/admin/activity-logs?limit=100',
        { dedupe: false }
      );
      const existingIds = new Set(rawLogs.map((r) => r.id));
      const { syncedCount, skippedCount } = await syncServerLogsToFirestore(
        firebaseUser.uid,
        serverData.logs || [],
        existingIds
      );
      if (syncedCount > 0) {
        setSuccessMsg(
          `Synced ${syncedCount} new audit record(s) to Firestore (${skippedCount} already present).`
        );
      } else {
        setSuccessMsg('Firestore audit trail is already up to date with the latest server logs.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to sync audit records to Firestore.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleExport(kind: 'csv' | 'pdf') {
    if (paginated.filteredAll.length === 0) {
      setErrorMsg('No Firestore activity logs match the current filters to export.');
      return;
    }
    setExporting(kind);
    setErrorMsg(null);
    try {
      const exportRows = toExportableRecords(paginated.filteredAll);
      const summaryParts: string[] = ['Source: Firestore Cloud Audit Trail'];
      if (roleFilter !== 'all') summaryParts.push(`Role: ${roleFilter.toUpperCase()}`);
      if (moduleFilter !== 'all') summaryParts.push(`Module: ${moduleFilter}`);
      if (fromDate || toDate) {
        summaryParts.push(`Dates: ${fromDate || 'Start'} to ${toDate || 'Today'}`);
      }
      if (kind === 'csv') {
        exportActivityLogsToCsv(exportRows, branding);
      } else {
        await exportActivityLogsToPdf(exportRows, summaryParts.join(' · '), branding);
      }
      setSuccessMsg(
        `Exported ${exportRows.length} Firestore audit record(s) to ${kind.toUpperCase()}.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to export as ${kind.toUpperCase()}.`);
    } finally {
      setExporting(null);
    }
  }

  // Waiting for initial Firebase auth state check
  if (!authReady) {
    return (
      <div className="rounded-xl border border-[#DCE8F8] bg-white p-10 text-center text-xs text-[#5A6A85] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        Checking Firestore Admin authentication...
      </div>
    );
  }

  // Signed in via local password only: guide Admin to connect Google Firebase Auth cleanly
  if (!firebaseUser) {
    return (
      <div className="space-y-4">
        {errorMsg && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              aria-label="Dismiss error"
              className="text-rose-600 hover:text-rose-800 dark:text-rose-400"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="rounded-xl border border-[#DCE8F8] bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex items-start gap-2 text-[#172B4D] dark:text-white sm:items-center">
                <Cloud className="mt-0.5 h-5 w-5 shrink-0 text-[#2196F3] sm:mt-0" />
                <h3 className="text-base font-bold">
                  Connect Google Admin to Query Firestore Activity Logs
                </h3>
              </div>
              <p className="max-w-2xl text-xs leading-relaxed text-[#5A6A85] dark:text-slate-400">
                Firestore security rules restrict the <span className="font-mono font-semibold text-[#172B4D] dark:text-slate-200">/activityLogs</span> collection to verified Google Admin sessions. Connect your authorized Google Admin account to stream, search, filter by date, paginate, and sync immutable audit logs in Firestore.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleConnectGoogleAdmin}
                disabled={connectingGoogle}
                className="inline-flex items-center gap-2 rounded-lg bg-[#2196F3] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#1976D2] disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="h-4 w-4" />
                {connectingGoogle ? 'Connecting...' : 'Connect Google Admin'}
              </button>
              {onSwitchToServerView && (
                <button
                  type="button"
                  onClick={onSwitchToServerView}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE8F8] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#172B4D] hover:bg-[#F3F8FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  View Server Audit &amp; Restore
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Toolbar Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Cloud className="h-4 w-4 text-[#2196F3]" />
            <span className="text-sm font-bold text-[#172B4D] dark:text-white">
              Firestore Cloud Audit Trail
            </span>
            <span className="text-xs text-[#5A6A85] dark:text-slate-400">
              · Connected as <span className="font-medium text-[#172B4D] dark:text-slate-200">{firebaseUser.email}</span>
            </span>
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5A6A85] dark:text-slate-400">
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
              <Lock className="h-3.5 w-3.5" />
              Immutable Firestore collection (/activityLogs)
            </span>
            <span>·</span>
            <span>Real-time cloud sync with search, date range filter &amp; pagination</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSyncServerLogs}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2196F3]/40 bg-[#F3F8FF] px-3 py-2 text-xs font-semibold text-[#1565C0] transition-colors hover:bg-[#E3F2FD] disabled:opacity-60 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/70 whitespace-nowrap shrink-0"
          >
            <CloudUpload className={`h-3.5 w-3.5 ${syncing ? 'animate-pulse' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Server Logs'}
          </button>
          <button
            type="button"
            onClick={handleManualRefresh}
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
            {exporting === 'csv' ? 'Exporting...' : 'CSV'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2196F3] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1976D2] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5" />
            {exporting === 'pdf' ? 'Generating...' : 'Export PDF'}
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {errorMsg && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
            className="text-rose-600 hover:text-rose-800 dark:text-rose-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            aria-label="Dismiss message"
            className="text-emerald-700 hover:text-emerald-900 dark:text-emerald-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#DCE8F8] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Firestore Audit Records</span>
            <Cloud className="h-4 w-4 text-[#2196F3]" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
            {paginated.stats.totalCount.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            {paginated.totalFiltered.toLocaleString()} matching current filters
          </p>
        </div>

        <div className="rounded-xl border border-[#DCE8F8] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Recorded Today</span>
            <Clock className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
            {paginated.stats.todayCount.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            UTC date {new Date().toISOString().slice(0, 10)}
          </p>
        </div>

        <div className="rounded-xl border border-[#DCE8F8] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Deletion Events</span>
            <Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
            {paginated.stats.deletedCount.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            Tracked in Firestore audit log
          </p>
        </div>

        <div className="rounded-xl border border-[#DCE8F8] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6A85] dark:text-slate-400">
            <span>Security Alerts</span>
            <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 font-mono-tabular text-2xl font-bold text-[#172B4D] dark:text-white">
            {paginated.stats.securityAlertsCount.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-[#5A6A85] dark:text-slate-400">
            Failed logins &amp; blocked access
          </p>
        </div>
      </div>

      {/* Main Firestore Audit Table Card */}
      <div className="overflow-hidden rounded-xl border border-[#DCE8F8] bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Search & Date/Facet Filter Controls */}
        <div className="space-y-3 border-b border-[#E8F1FC] p-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Firestore logs by user, ID, action, module, record, or IP..."
                aria-label="Search Firestore activity logs"
                className="w-full rounded-lg border border-[#DCE8F8] bg-white py-2 pl-9 pr-3 text-xs text-[#172B4D] placeholder:text-slate-400 focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter Firestore logs by role"
              className="w-full sm:w-auto sm:min-w-[128px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Roles</option>
              <option value="admin">Admin</option>
              <option value="teacher">Teacher</option>
              <option value="student">Student</option>
              <option value="anonymous">Anonymous</option>
            </select>

            <select
              value={actionTypeFilter}
              onChange={(e) => {
                setActionTypeFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter Firestore logs by activity type"
              className="w-full sm:w-auto sm:min-w-[152px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Activity Types</option>
              {VALID_ACTION_TYPES.map((t) => (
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
              aria-label="Filter Firestore logs by module"
              className="w-full sm:w-auto sm:min-w-[144px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">All Modules</option>
              {paginated.availableModules.map((mod) => (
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
                title="Filter from date"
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
                title="Filter to date"
                aria-label="To date"
                className="w-full sm:w-[144px] rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-2 text-xs font-medium text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1565C0] hover:underline dark:text-sky-400 whitespace-nowrap shrink-0"
              >
                <FilterX className="h-3.5 w-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Audit Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E8F1FC] bg-[#F8FBFF] text-[11px] font-semibold uppercase tracking-wider text-[#5A6A85] dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                <th className="px-4 py-3">Date &amp; Time</th>
                <th className="px-4 py-3">User &amp; Role</th>
                <th className="px-4 py-3">Action &amp; Module</th>
                <th className="px-4 py-3">Details &amp; Record</th>
                <th className="px-4 py-3">IP &amp; Device</th>
                <th className="px-4 py-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF4FC] dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-xs text-[#5A6A85] dark:text-slate-400">
                    Loading Firestore activity audit trail...
                  </td>
                </tr>
              ) : paginated.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <p className="text-sm font-semibold text-[#172B4D] dark:text-white">
                      {rawLogs.length === 0
                        ? 'No Firestore audit records synced yet'
                        : 'No matching Firestore activity records'}
                    </p>
                    <p className="mt-1 text-xs text-[#5A6A85] dark:text-slate-400">
                      {rawLogs.length === 0
                        ? 'Click "Sync Server Logs" above to import your existing server audit history into Firestore.'
                        : 'Try adjusting your search query, date range, or role/module filters.'}
                    </p>
                    {rawLogs.length === 0 && (
                      <button
                        type="button"
                        onClick={handleSyncServerLogs}
                        disabled={syncing}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#2196F3] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1976D2] disabled:opacity-60"
                      >
                        <CloudUpload className="h-3.5 w-3.5" />
                        {syncing ? 'Syncing...' : 'Sync Server Logs Now'}
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                paginated.items.map((log) => {
                  const ts = formatAuditTimestamp(log.occurredAt || log.createdAtIso || '');
                  const meta = getActionMeta(log.actionType, log.status);
                  const ActionIcon = meta.Icon;
                  const isSelected = selectedLog?.id === log.id;
                  const hasSnapshot = Boolean(log.beforeData || log.afterData);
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
                      aria-label={`Inspect Firestore audit document ${log.id}: ${log.action}`}
                      className={`cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#2196F3] ${
                        isSelected
                          ? 'bg-[#EEF6FF] dark:bg-sky-950/35'
                          : 'hover:bg-[#F8FBFF] dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="font-mono-tabular font-semibold text-[#172B4D] dark:text-slate-100">
                          {ts.displayDate}
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-[11px] text-[#5A6A85] dark:text-slate-400">
                          {ts.exactTime}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-[#172B4D] dark:text-white">
                          {log.actorName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {log.actorIdentifier && (
                            <span className="font-mono-tabular text-[#5A6A85] dark:text-slate-400">
                              {log.actorIdentifier}
                            </span>
                          )}
                          <span className={`font-bold uppercase tracking-wide ${getRoleColor(log.actorRole)}`}>
                            {log.actorRole}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className={`inline-flex items-center gap-1.5 font-semibold ${meta.colorClass}`}>
                          <ActionIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{meta.label}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#5A6A85] dark:text-slate-400">
                          {log.module}
                        </div>
                      </td>

                      <td className="max-w-md px-4 py-3 align-top">
                        <div className="font-semibold text-[#172B4D] dark:text-slate-100">
                          {log.action}
                          {log.entityLabel ? (
                            <span className="font-normal text-[#5A6A85] dark:text-slate-400">
                              {' '}— {log.entityLabel}
                            </span>
                          ) : null}
                        </div>
                        {log.details && (
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-[#5A6A85] dark:text-slate-400">
                            {log.details}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="font-mono-tabular text-[11px] font-medium text-[#172B4D] dark:text-slate-200">
                          {log.ipAddress}
                        </div>
                        <div
                          className="mt-0.5 flex items-center gap-1 text-[11px] text-[#5A6A85] dark:text-slate-400 max-w-[180px] truncate"
                          title={log.deviceInfo}
                        >
                          <Monitor className="h-3 w-3 shrink-0" />
                          <span className="truncate">{log.deviceInfo}</span>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedLog(log);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#172B4D] transition-colors hover:border-[#2196F3] hover:text-[#1565C0] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-sky-500 dark:hover:text-sky-400 whitespace-nowrap shrink-0"
                        >
                          <Eye className="h-3.5 w-3.5 text-[#2196F3]" />
                          {hasSnapshot ? 'JSON Diff' : 'Details'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Table Pagination Footer */}
        <div className="flex flex-col gap-3 border-t border-[#E8F1FC] px-4 py-3 text-xs text-[#5A6A85] dark:border-slate-800 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Showing{' '}
              <strong className="font-mono-tabular text-[#172B4D] dark:text-white">
                {paginated.startIndex}–{paginated.endIndex}
              </strong>{' '}
              of{' '}
              <strong className="font-mono-tabular text-[#172B4D] dark:text-white">
                {paginated.totalFiltered.toLocaleString()}
              </strong>{' '}
              Firestore records
            </span>

            <label className="inline-flex items-center gap-1.5">
              <span>Rows:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Rows per page"
                className="rounded-md border border-[#DCE8F8] bg-white px-2 py-1 text-xs font-semibold text-[#172B4D] focus:border-[#2196F3] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </label>

            {hasMoreCloudDocs && (
              <button
                type="button"
                onClick={() => setFetchLimit((prev) => Math.min(500, prev + 150))}
                className="font-semibold text-[#1565C0] hover:underline dark:text-sky-400 whitespace-nowrap"
              >
                Load more from Firestore
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage(1)}
              disabled={paginated.page <= 1}
              aria-label="First page"
              className="inline-flex items-center rounded-lg border border-[#DCE8F8] bg-white p-1.5 text-[#172B4D] hover:bg-[#F3F8FF] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <ChevronsLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={paginated.page <= 1}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#172B4D] hover:bg-[#F3F8FF] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <span className="px-2 font-mono-tabular text-xs font-semibold text-[#172B4D] dark:text-white whitespace-nowrap">
              Page {paginated.page} / {paginated.totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(paginated.totalPages, p + 1))}
              disabled={paginated.page >= paginated.totalPages}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DCE8F8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#172B4D] hover:bg-[#F3F8FF] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPage(paginated.totalPages)}
              disabled={paginated.page >= paginated.totalPages}
              aria-label="Last page"
              className="inline-flex items-center rounded-lg border border-[#DCE8F8] bg-white p-1.5 text-[#172B4D] hover:bg-[#F3F8FF] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <ChevronsRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Slide-Over Formatted JSON Diff Inspector Side-Panel */}
      <ActivityLogDiffDrawer
        log={
          selectedLog
            ? ({
                idLabel: `DOC ${selectedLog.id}`,
                actorName: selectedLog.actorName,
                actorIdentifier: selectedLog.actorIdentifier,
                actorRole: selectedLog.actorRole,
                actionType: selectedLog.actionType,
                action: selectedLog.action,
                module: selectedLog.module,
                entityLabel: selectedLog.entityLabel,
                details: selectedLog.details,
                status: selectedLog.status,
                ipAddress: selectedLog.ipAddress,
                deviceInfo: selectedLog.deviceInfo,
                timestamp:
                  selectedLog.occurredAt ||
                  selectedLog.createdAtIso ||
                  new Date().toISOString(),
                beforeData: selectedLog.beforeData ?? null,
                afterData: selectedLog.afterData ?? null,
                canRestore: false,
                immutableNote:
                  'Firestore audit records are immutable and protected by security rules.',
              } satisfies InspectableAuditLog)
            : null
        }
        onClose={() => setSelectedLog(null)}
      />
    </div>
  );
}

export function FirestoreActivityLogs(props: FirestoreActivityLogsProps) {
  return (
    <FirestoreAuditErrorBoundary>
      <FirestoreActivityLogsInner {...props} />
    </FirestoreAuditErrorBoundary>
  );
}
