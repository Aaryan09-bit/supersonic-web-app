import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Lock,
  Copy,
  Check,
  RotateCcw,
  FileDiff,
  Table2,
  Braces,
} from 'lucide-react';
import {
  buildFormattedJsonDiffLines,
  computeAuditDiff,
  formatAuditTimestamp,
  type JsonDiffLine,
} from '../../utils/auditTrail';

export interface InspectableAuditLog {
  idLabel: string;
  actorName: string;
  actorIdentifier?: string | null;
  actorRole: string;
  actionType: string;
  action: string;
  module: string;
  entityLabel?: string | null;
  details?: string | null;
  status?: string | null;
  ipAddress?: string | null;
  deviceInfo?: string | null;
  timestamp: string;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  canRestore?: boolean;
  restoredAt?: string | null;
  restoredByName?: string | null;
  immutableNote?: string;
}

interface ActivityLogDiffDrawerProps {
  log: InspectableAuditLog | null;
  onClose: () => void;
  onRestore?: () => void;
  restoring?: boolean;
}

function getLineBgClass(status: JsonDiffLine['status'], side: 'left' | 'right'): string {
  if (status === 'empty') {
    return 'bg-slate-50/80 dark:bg-slate-950/40';
  }
  if (status === 'removed' || (status === 'changed' && side === 'left')) {
    return 'bg-rose-50/90 text-rose-950 dark:bg-rose-950/40 dark:text-rose-100';
  }
  if (status === 'added' || (status === 'changed' && side === 'right')) {
    return 'bg-emerald-50/90 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100';
  }
  return 'text-[#172B4D] dark:text-slate-200';
}

function getGutterMarker(status: JsonDiffLine['status'], side: 'left' | 'right'): {
  symbol: string;
  className: string;
} {
  if (status === 'removed' || (status === 'changed' && side === 'left')) {
    return {
      symbol: '−',
      className: 'text-rose-600 dark:text-rose-400 font-bold',
    };
  }
  if (status === 'added' || (status === 'changed' && side === 'right')) {
    return {
      symbol: '+',
      className: 'text-emerald-600 dark:text-emerald-400 font-bold',
    };
  }
  return {
    symbol: '',
    className: 'text-slate-300 dark:text-slate-700',
  };
}

export function ActivityLogDiffDrawer({
  log,
  onClose,
  onRestore,
  restoring = false,
}: ActivityLogDiffDrawerProps) {
  const [viewMode, setViewMode] = useState<'json' | 'table'>('json');
  const [changedOnly, setChangedOnly] = useState(false);
  const [copiedSide, setCopiedSide] = useState<'before' | 'after' | null>(null);

  // Close drawer on Escape key
  useEffect(() => {
    if (!log) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [log, onClose]);

  // Reset local viewer state when switching inspected log
  useEffect(() => {
    setViewMode('json');
    setChangedOnly(false);
    setCopiedSide(null);
  }, [log?.idLabel]);

  const jsonDiff = useMemo(() => {
    if (!log) return null;
    return buildFormattedJsonDiffLines(log.beforeData, log.afterData, {
      changedOnly,
    });
  }, [log, changedOnly]);

  const fieldDiffs = useMemo(() => {
    if (!log) return [];
    const entries = computeAuditDiff(log.beforeData, log.afterData);
    return changedOnly ? entries.filter((e) => e.changeType !== 'unchanged') : entries;
  }, [log, changedOnly]);

  if (!log || !jsonDiff) return null;

  const ts = formatAuditTimestamp(log.timestamp);
  const hasBefore = Boolean(log.beforeData && Object.keys(log.beforeData).length > 0);
  const hasAfter = Boolean(log.afterData && Object.keys(log.afterData).length > 0);
  const hasDiffChanges =
    jsonDiff.changedKeys > 0 || jsonDiff.addedKeys > 0 || jsonDiff.removedKeys > 0;

  async function handleCopyJson(side: 'before' | 'after') {
    const payload = side === 'before' ? log?.beforeData : log?.afterData;
    const text = JSON.stringify(payload ?? null, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSide(side);
      setTimeout(() => setCopiedSide(null), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Audit inspection side-panel for ${log.idLabel}`}
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-4xl flex-col border-l border-[#DCE8F8] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E8F1FC] px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#5A6A85] dark:text-slate-400">
              <span className="font-mono-tabular font-semibold text-[#172B4D] dark:text-slate-200">
                {log.idLabel}
              </span>
              <span>·</span>
              <span className="font-semibold text-[#1565C0] dark:text-sky-400">
                {log.module}
              </span>
              <span>·</span>
              <span className="font-mono-tabular">{ts.fullDisplay}</span>
            </div>
            <h3 className="mt-1 text-base font-bold text-[#172B4D] dark:text-white">
              {log.action}
              {log.entityLabel ? ` — ${log.entityLabel}` : ''}
            </h3>
            {log.details && (
              <p className="mt-0.5 text-xs text-[#5A6A85] dark:text-slate-400">
                {log.details}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audit side-panel"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Metadata Summary Grid */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E8F1FC] bg-[#F8FBFF] p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60 sm:grid-cols-4">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#5A6A85] dark:text-slate-400">
                Performed By
              </div>
              <div className="mt-0.5 font-semibold text-[#172B4D] dark:text-white">
                {log.actorName}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#5A6A85] dark:text-slate-400">
                User ID &amp; Role
              </div>
              <div className="mt-0.5 font-mono-tabular font-semibold text-[#172B4D] dark:text-white">
                {log.actorIdentifier || 'N/A'} · {log.actorRole.toUpperCase()}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#5A6A85] dark:text-slate-400">
                IP Address
              </div>
              <div className="mt-0.5 font-mono-tabular font-semibold text-[#172B4D] dark:text-white">
                {log.ipAddress || 'Unknown'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#5A6A85] dark:text-slate-400">
                Device / Client
              </div>
              <div
                className="mt-0.5 truncate font-semibold text-[#172B4D] dark:text-white"
                title={log.deviceInfo || 'Unknown Device'}
              >
                {log.deviceInfo || 'Unknown Device'}
              </div>
            </div>
          </div>

          {/* Diff Toolbar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#172B4D] dark:text-white">
                <FileDiff className="h-4 w-4 text-[#2196F3]" />
                <span>Previous Data vs. Updated Data</span>
              </div>
              {jsonDiff.hasAnyData && (
                <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px]">
                  {jsonDiff.changedKeys > 0 && (
                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                      {jsonDiff.changedKeys} modified
                    </span>
                  )}
                  {jsonDiff.addedKeys > 0 && (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      +{jsonDiff.addedKeys} added
                    </span>
                  )}
                  {jsonDiff.removedKeys > 0 && (
                    <span className="font-semibold text-rose-700 dark:text-rose-400">
                      −{jsonDiff.removedKeys} removed
                    </span>
                  )}
                  {!hasDiffChanges && (
                    <span className="text-[#5A6A85] dark:text-slate-400">No field changes</span>
                  )}
                </div>
              )}
            </div>

            {jsonDiff.hasAnyData && (
              <div className="flex flex-wrap items-center gap-2.5">
                {jsonDiff.unchangedKeys > 0 && hasDiffChanges && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#5A6A85] dark:text-slate-300 select-none">
                    <input
                      type="checkbox"
                      checked={changedOnly}
                      onChange={(e) => setChangedOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#2196F3] focus:ring-[#2196F3]"
                    />
                    <span>Changed keys only</span>
                  </label>
                )}

                <div className="inline-flex rounded-lg border border-[#DCE8F8] bg-[#F8FBFF] p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setViewMode('json')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      viewMode === 'json'
                        ? 'bg-white text-[#1565C0] shadow-xs dark:bg-slate-900 dark:text-sky-400'
                        : 'text-[#5A6A85] hover:text-[#172B4D] dark:text-slate-400'
                    }`}
                  >
                    <Braces className="h-3.5 w-3.5" />
                    JSON Diff
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      viewMode === 'table'
                        ? 'bg-white text-[#1565C0] shadow-xs dark:bg-slate-900 dark:text-sky-400'
                        : 'text-[#5A6A85] hover:text-[#172B4D] dark:text-slate-400'
                    }`}
                  >
                    <Table2 className="h-3.5 w-3.5" />
                    Field Table
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Diff Content Area */}
          {!jsonDiff.hasAnyData ? (
            <div className="rounded-xl border border-[#DCE8F8] bg-[#F8FBFF] p-6 text-center text-xs text-[#5A6A85] dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
              <p className="font-semibold text-[#172B4D] dark:text-slate-200">
                No structured field snapshot recorded for this event
              </p>
              <p className="mt-1">
                Authentication and access events record actor, IP, device, and action metadata without entity field payloads.
              </p>
            </div>
          ) : viewMode === 'json' ? (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {/* Left Panel: Previous Data */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-rose-200/80 bg-white dark:border-rose-900/50 dark:bg-slate-950">
                <div className="flex items-center justify-between gap-2 border-b border-rose-200/70 bg-rose-50/70 px-3.5 py-2 dark:border-rose-900/50 dark:bg-rose-950/30">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                    Previous Data
                  </span>
                  {hasBefore && (
                    <button
                      type="button"
                      onClick={() => handleCopyJson('before')}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100/80 dark:text-rose-300 dark:hover:bg-rose-900/40 whitespace-nowrap shrink-0"
                    >
                      {copiedSide === 'before' ? (
                        <>
                          <Check className="h-3 w-3" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy JSON
                        </>
                      )}
                    </button>
                  )}
                </div>

                {!hasBefore ? (
                  <div className="flex flex-1 items-center justify-center p-6 text-center text-xs italic text-[#5A6A85] dark:text-slate-500">
                    {log.actionType === 'LOGIN_FAILED' ||
                    log.actionType === 'UNAUTHORIZED' ||
                    log.status === 'failed' ||
                    log.status === 'denied'
                      ? 'No previous state (authentication / security event)'
                      : 'No previous data (new record created)'}
                  </div>
                ) : (
                  <div className="max-h-[460px] overflow-y-auto overflow-x-hidden py-2 font-mono text-[12px] leading-[1.6]">
                    {jsonDiff.leftLines.map((line, idx) => {
                      const marker = getGutterMarker(line.status, 'left');
                      return (
                        <div
                          key={`l-${idx}`}
                          className={`flex items-start px-2 ${getLineBgClass(line.status, 'left')}`}
                        >
                          <span className="w-8 shrink-0 select-none pr-2 text-right text-[10px] leading-[1.9] text-slate-400 dark:text-slate-600">
                            {line.lineNumber ?? ''}
                          </span>
                          <span className={`w-4 shrink-0 select-none text-center ${marker.className}`}>
                            {marker.symbol}
                          </span>
                          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words pr-2">
                            {line.text || '\u00A0'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right Panel: Updated Data */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-emerald-200/80 bg-white dark:border-emerald-900/50 dark:bg-slate-950">
                <div className="flex items-center justify-between gap-2 border-b border-emerald-200/70 bg-emerald-50/70 px-3.5 py-2 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                    Updated Data
                  </span>
                  {hasAfter && (
                    <button
                      type="button"
                      onClick={() => handleCopyJson('after')}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100/80 dark:text-emerald-300 dark:hover:bg-emerald-900/40 whitespace-nowrap shrink-0"
                    >
                      {copiedSide === 'after' ? (
                        <>
                          <Check className="h-3 w-3" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy JSON
                        </>
                      )}
                    </button>
                  )}
                </div>

                {!hasAfter ? (
                  <div className="flex flex-1 items-center justify-center p-6 text-center text-xs italic text-[#5A6A85] dark:text-slate-500">
                    Record deleted (no updated state)
                  </div>
                ) : (
                  <div className="max-h-[460px] overflow-y-auto overflow-x-hidden py-2 font-mono text-[12px] leading-[1.6]">
                    {jsonDiff.rightLines.map((line, idx) => {
                      const marker = getGutterMarker(line.status, 'right');
                      return (
                        <div
                          key={`r-${idx}`}
                          className={`flex items-start px-2 ${getLineBgClass(line.status, 'right')}`}
                        >
                          <span className="w-8 shrink-0 select-none pr-2 text-right text-[10px] leading-[1.9] text-slate-400 dark:text-slate-600">
                            {line.lineNumber ?? ''}
                          </span>
                          <span className={`w-4 shrink-0 select-none text-center ${marker.className}`}>
                            {marker.symbol}
                          </span>
                          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words pr-2">
                            {line.text || '\u00A0'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#DCE8F8] dark:border-slate-800">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E8F1FC] bg-[#F8FBFF] text-[11px] font-semibold text-[#5A6A85] dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    <th className="w-1/4 px-3.5 py-2.5">Field</th>
                    <th className="w-[37.5%] px-3.5 py-2.5">Previous Data</th>
                    <th className="w-[37.5%] px-3.5 py-2.5">Updated Data</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4FC] dark:divide-slate-800">
                  {fieldDiffs.map((entry) => {
                    const isChanged = entry.changeType !== 'unchanged';
                    return (
                      <tr
                        key={entry.field}
                        className={isChanged ? 'bg-[#FCFDFE] dark:bg-slate-900' : 'opacity-70'}
                      >
                        <td className="px-3.5 py-2.5 align-top font-semibold text-[#172B4D] dark:text-slate-200">
                          <div>{entry.label}</div>
                          {isChanged && (
                            <div
                              className={`mt-0.5 text-[10px] font-bold uppercase tracking-wider ${
                                entry.changeType === 'added'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : entry.changeType === 'removed'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {entry.changeType}
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 align-top font-mono-tabular break-words ${
                            entry.changeType === 'removed' || entry.changeType === 'modified'
                              ? 'bg-rose-50/70 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
                              : 'text-[#5A6A85] dark:text-slate-400'
                          }`}
                        >
                          {entry.beforeValue || '—'}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 align-top font-mono-tabular break-words ${
                            entry.changeType === 'added' || entry.changeType === 'modified'
                              ? 'bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
                              : 'text-[#5A6A85] dark:text-slate-400'
                          }`}
                        >
                          {entry.afterValue || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {log.restoredAt && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
              This deleted record was restored by{' '}
              <strong>{log.restoredByName || 'Administrator'}</strong> on{' '}
              <span className="font-mono-tabular">
                {formatAuditTimestamp(log.restoredAt).fullDisplay}
              </span>
              .
            </div>
          )}
        </div>

        {/* Drawer Footer */}
        <div className="flex flex-col gap-2 border-t border-[#E8F1FC] bg-[#F8FBFF] px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex items-center gap-1.5 text-[11px] text-[#5A6A85] dark:text-slate-400">
            <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>
              {log.immutableNote ||
                'Audit records are read-only and protected against modification or deletion.'}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2">
            {log.canRestore && onRestore && (
              <button
                type="button"
                onClick={onRestore}
                disabled={restoring}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {restoring ? 'Restoring Record...' : 'Restore Deleted Record'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#DCE8F8] bg-white px-4 py-2 text-xs font-semibold text-[#172B4D] hover:bg-[#F3F8FF] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              Close
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
