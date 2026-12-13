import React, { useEffect, useState } from 'react';
import { Shield, KeyRound, Activity, CheckCircle2, Palette, Save } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useBranding } from '../../context/BrandingContext';
import type {
  ActivityLogRecord,
  AdminWorkspaceSettings,
  PasswordResetRequestRecord,
} from '../../types';
import { PasswordInput } from '../PasswordInput';
import type { AdminTabNavigationProps } from './AdminPortal';

interface AdminSettingsTabProps extends AdminTabNavigationProps {
  onOpenBranding?: () => void;
  onOpenActivityLogs?: () => void;
}

export function AdminSettingsTab({
  onDirtyChange,
  onOpenBranding,
  onOpenActivityLogs,
  can,
}: AdminSettingsTabProps = {}) {
  const { refreshBranding } = useBranding();
  const canEditSettings = can ? can('settings', 'edit') || can('settings', 'manage') : true;
  const canResolvePasswords = can
    ? can('settings', 'manage') || can('students', 'manage')
    : true;
  const canViewLogs = can ? can('audit_logs', 'view') : true;
  const [leaderboardEnabled, setLeaderboardEnabled] = useState(true);
  const [instituteName, setInstituteName] = useState('SUPER SONIC COMPUTERS EDUCATION');
  const [defaultExamDuration, setDefaultExamDuration] = useState(30);
  const [defaultMarksPerQuestion, setDefaultMarksPerQuestion] = useState(1);
  const [defaultNegativeMarking, setDefaultNegativeMarking] = useState(0);
  const [defaultEntryWindowMinutes, setDefaultEntryWindowMinutes] = useState(10);
  const [allowAnswerReviewDefault, setAllowAnswerReviewDefault] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [logs, setLogs] = useState<ActivityLogRecord[]>([]);
  const [requests, setRequests] = useState<PasswordResetRequestRecord[]>([]);
  const [resetPasswords, setResetPasswords] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const hasUnsavedPasswords = Object.values(resetPasswords).some(
    (v) => v.trim().length > 0
  );

  useEffect(() => {
    onDirtyChange?.(hasUnsavedPasswords);
    return () => {
      onDirtyChange?.(false);
    };
  }, [hasUnsavedPasswords, onDirtyChange]);

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [setRes, logRes, reqRes] = await Promise.all([
        apiRequest<AdminWorkspaceSettings>('/api/admin/settings'),
        canViewLogs
          ? apiRequest<{ logs: ActivityLogRecord[] }>('/api/admin/activity-logs?limit=10').catch(
              () => ({ logs: [] })
            )
          : Promise.resolve({ logs: [] }),
        apiRequest<{ requests: PasswordResetRequestRecord[] }>(
          '/api/admin/password-requests'
        ).catch(() => ({ requests: [] })),
      ]);
      setLeaderboardEnabled(Boolean(setRes.leaderboardEnabled));
      setInstituteName(setRes.instituteName || 'SUPER SONIC COMPUTERS EDUCATION');
      setDefaultExamDuration(Number(setRes.defaultExamDuration || 30));
      setDefaultMarksPerQuestion(Number(setRes.defaultMarksPerQuestion || 1));
      setDefaultNegativeMarking(Number(setRes.defaultNegativeMarking || 0));
      setDefaultEntryWindowMinutes(Number(setRes.defaultEntryWindowMinutes || 10));
      setAllowAnswerReviewDefault(Boolean(setRes.allowAnswerReviewDefault ?? true));
      setLogs(logRes.logs);
      setRequests(reqRes.requests);
    } catch (err: any) {
      setError(err?.message || 'Failed to load workspace settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function saveWorkspaceSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditSettings) return;
    setError('');
    setFeedback('');
    setSavingSettings(true);
    try {
      const res = await apiRequest<AdminWorkspaceSettings>('/api/admin/settings', {
        method: 'PUT',
        body: {
          instituteName: instituteName.trim(),
          leaderboardEnabled,
          defaultExamDuration,
          defaultMarksPerQuestion,
          defaultNegativeMarking,
          defaultEntryWindowMinutes,
          allowAnswerReviewDefault,
        },
      });
      setLeaderboardEnabled(Boolean(res.leaderboardEnabled));
      setInstituteName(res.instituteName);
      setDefaultExamDuration(res.defaultExamDuration);
      setDefaultMarksPerQuestion(res.defaultMarksPerQuestion);
      setDefaultNegativeMarking(res.defaultNegativeMarking);
      setDefaultEntryWindowMinutes(res.defaultEntryWindowMinutes);
      setAllowAnswerReviewDefault(Boolean(res.allowAnswerReviewDefault));
      await refreshBranding();
      setFeedback('Workspace settings saved independently for your portal.');
      loadAll();
    } catch (err: any) {
      setError(err?.message || 'Could not update workspace settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function toggleLeaderboard() {
    setError('');
    const next = !leaderboardEnabled;
    try {
      const res = await apiRequest<AdminWorkspaceSettings>(
        '/api/admin/settings',
        {
          method: 'PUT',
          body: { leaderboardEnabled: next },
        }
      );
      setLeaderboardEnabled(res.leaderboardEnabled);
      setFeedback(
        `Student Performance Leaderboard is now ${res.leaderboardEnabled ? 'visible' : 'hidden'} for your workspace students.`
      );
      loadAll();
    } catch (err: any) {
      setError(err?.message || 'Could not update leaderboard visibility.');
    }
  }

  async function resolveRequest(reqItem: PasswordResetRequestRecord) {
    setError('');
    const newPassword = (resetPasswords[reqItem.id] || '').trim();
    try {
      await apiRequest(`/api/admin/password-requests/${reqItem.id}/resolve`, {
        method: 'POST',
        body: { newPassword },
      });
      setResetPasswords((prev) => {
        const next = { ...prev };
        delete next[reqItem.id];
        return next;
      });
      setFeedback(
        `Resolved password reset request for ${reqItem.usernameOrCode}${
          newPassword.length >= 6 ? ' and updated their password' : ''
        }.`
      );
      loadAll();
    } catch (err: any) {
      setError(err?.message || 'Could not resolve password reset request.');
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Workspace Controls & Independent Test Configuration */}
      <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-5">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#2196F3]" />
          <div>
            <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
              Independent Workspace Settings & Test Configuration
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All configurations here are stored exclusively for your Admin workspace and never affect other Admins.
            </p>
          </div>
        </div>

        <form
          onSubmit={saveWorkspaceSettings}
          className="space-y-4 pt-3 border-t border-[#E6F0FC] dark:border-slate-800"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Workspace / Institute Name
              </label>
              <input
                type="text"
                disabled={!canEditSettings}
                value={instituteName}
                onChange={(e) => setInstituteName(e.target.value)}
                maxLength={120}
                className="w-full px-3 py-2 text-sm bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Exam Duration (Minutes)
              </label>
              <input
                type="number"
                min={5}
                max={240}
                disabled={!canEditSettings}
                value={defaultExamDuration}
                onChange={(e) => setDefaultExamDuration(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono-tabular bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Marks per Question
              </label>
              <input
                type="number"
                min={0.25}
                max={100}
                step={0.25}
                disabled={!canEditSettings}
                value={defaultMarksPerQuestion}
                onChange={(e) => setDefaultMarksPerQuestion(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono-tabular bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Negative Marking Deduction
              </label>
              <input
                type="number"
                min={0}
                max={25}
                step={0.25}
                disabled={!canEditSettings}
                value={defaultNegativeMarking}
                onChange={(e) => setDefaultNegativeMarking(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono-tabular bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Default Entry Window (Minutes)
              </label>
              <input
                type="number"
                min={1}
                max={120}
                disabled={!canEditSettings}
                value={defaultEntryWindowMinutes}
                onChange={(e) => setDefaultEntryWindowMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono-tabular bg-[#F8FBFF] dark:bg-slate-950 border border-[#DCE8F8] dark:border-slate-700 rounded-lg text-[#172B4D] dark:text-white disabled:opacity-60"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#E6F0FC] dark:border-slate-800">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#172B4D] dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={allowAnswerReviewDefault}
                onChange={(e) => setAllowAnswerReviewDefault(e.target.checked)}
                className="rounded border-slate-300 text-[#2196F3] focus:ring-[#2196F3]"
              />
              Allow Answer Key & Solution Review by Default on New Tests
            </label>
            <button
              type="submit"
              disabled={!canEditSettings || savingSettings}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg disabled:opacity-50 transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              {savingSettings ? 'Saving...' : 'Save Workspace Settings'}
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-[#E6F0FC] dark:border-slate-800">
          <div>
            <div className="text-sm font-semibold text-[#172B4D] dark:text-white">
              Student Performance Leaderboard
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Control whether students in your workspace can view top performers on their Student Dashboard.
            </div>
          </div>
          <button
            type="button"
            disabled={!canEditSettings}
            onClick={toggleLeaderboard}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 ${
              leaderboardEnabled
                ? 'bg-[#2196F3] text-white hover:bg-[#1976D2]'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {leaderboardEnabled ? 'Enabled (Visible to Students)' : 'Disabled (Hidden)'}
          </button>
        </div>

        {onOpenBranding && (
          <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-[#E6F0FC] dark:border-slate-800">
            <div>
              <div className="text-sm font-semibold text-[#172B4D] dark:text-white">
                Workspace Appearance & Branding
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Customize all 13 theme colors, logo, favicon, application name, tagline, and footer independently for your workspace.
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenBranding}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap transition-colors"
            >
              <Palette className="w-3.5 h-3.5" />
              Open Appearance & Branding
            </button>
          </div>
        )}
      </section>

      {/* Password Reset Requests */}
      <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#2196F3]" />
          <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
            Password Reset Requests ({requests.filter((r) => r.status === 'pending').length} Pending)
          </h2>
        </div>

        {requests.length === 0 ? (
          <p className="text-xs text-slate-500">No password reset requests submitted yet.</p>
        ) : (
          <div className="space-y-3">
            {requests.map((reqItem) => (
              <div
                key={reqItem.id}
                className="p-4 rounded-lg border border-[#E6F0FC] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="text-xs">
                  <div className="font-semibold text-[#172B4D] dark:text-white">
                    {reqItem.fullName || reqItem.usernameOrCode} ({reqItem.usernameOrCode}) ·{' '}
                    <span className="uppercase">{reqItem.role}</span>
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {reqItem.note || 'No additional note'} ·{' '}
                    {new Date(reqItem.createdAt).toLocaleString()}
                  </div>
                </div>

                {reqItem.status === 'pending' ? (
                  canResolvePasswords ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <PasswordInput
                        aria-label={`New password for ${reqItem.usernameOrCode}`}
                        placeholder="New password (min 6 chars)"
                        autoComplete="new-password"
                        value={resetPasswords[reqItem.id] || ''}
                        onChange={(e) =>
                          setResetPasswords((prev) => ({
                            ...prev,
                            [reqItem.id]: e.target.value,
                          }))
                        }
                        wrapperClassName="w-56"
                        inputClassName="py-1.5 text-xs font-mono-tabular"
                        toggleLabelContext={`reset password for ${reqItem.usernameOrCode}`}
                      />
                      <button
                        type="button"
                        onClick={() => resolveRequest(reqItem)}
                        className="px-3 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                      >
                        Set & Resolve
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                      Pending (Manage permission required)
                    </span>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Resolved
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent Activity Preview */}
      {canViewLogs && (
      <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#2196F3]" />
            <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
              Recent Activity Preview
            </h2>
          </div>
          {onOpenActivityLogs && (
            <button
              type="button"
              onClick={onOpenActivityLogs}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap shrink-0 transition-colors"
            >
              <Shield className="w-3.5 h-3.5" />
              Open Full Activity Logs
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-[#E6F0FC] dark:border-slate-800 text-slate-500">
                <th className="py-2.5 pr-3 font-semibold">Timestamp</th>
                <th className="py-2.5 px-3 font-semibold">Actor</th>
                <th className="py-2.5 px-3 font-semibold">Action</th>
                <th className="py-2.5 pl-3 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    Loading logs...
                  </td>
                </tr>
              ) : (
                logs.slice(0, 10).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-500 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 font-medium">
                      {log.actorName}{' '}
                      <span className="text-slate-400">({log.actorRole})</span>
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#172B4D] dark:text-white">
                      {log.action}
                    </td>
                    <td className="py-2.5 pl-3 text-slate-600 dark:text-slate-300">
                      {log.details}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      )}
    </div>
  );
}
