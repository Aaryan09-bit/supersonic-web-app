import React, { useEffect, useState } from 'react';
import { Shield, KeyRound, Activity, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  ActivityLogRecord,
  PasswordResetRequestRecord,
} from '../../types';

export function AdminSettingsTab() {
  const [leaderboardEnabled, setLeaderboardEnabled] = useState(true);
  const [logs, setLogs] = useState<ActivityLogRecord[]>([]);
  const [requests, setRequests] = useState<PasswordResetRequestRecord[]>([]);
  const [resetPasswords, setResetPasswords] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    try {
      const [setRes, logRes, reqRes] = await Promise.all([
        apiRequest<{ leaderboardEnabled: boolean }>('/api/admin/settings'),
        apiRequest<{ logs: ActivityLogRecord[] }>('/api/admin/activity-logs'),
        apiRequest<{ requests: PasswordResetRequestRecord[] }>(
          '/api/admin/password-requests'
        ),
      ]);
      setLeaderboardEnabled(setRes.leaderboardEnabled);
      setLogs(logRes.logs);
      setRequests(reqRes.requests);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function toggleLeaderboard() {
    const next = !leaderboardEnabled;
    const res = await apiRequest<{ leaderboardEnabled: boolean }>(
      '/api/admin/settings',
      {
        method: 'PUT',
        body: { leaderboardEnabled: next },
      }
    );
    setLeaderboardEnabled(res.leaderboardEnabled);
    setFeedback(
      `Student Performance Leaderboard is now ${res.leaderboardEnabled ? 'visible' : 'hidden'} in Student Portal.`
    );
    loadAll();
  }

  async function resolveRequest(reqItem: PasswordResetRequestRecord) {
    const newPassword = (resetPasswords[reqItem.id] || '').trim();
    await apiRequest(`/api/admin/password-requests/${reqItem.id}/resolve`, {
      method: 'POST',
      body: { newPassword },
    });
    setFeedback(
      `Resolved password reset request for ${reqItem.usernameOrCode}${
        newPassword.length >= 6 ? ' and updated their password' : ''
      }.`
    );
    loadAll();
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Platform Controls */}
      <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#2196F3]" />
          <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
            Institute Controls & Portal Visibility
          </h2>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
          <div>
            <div className="text-sm font-semibold text-[#172B4D] dark:text-white">
              Student Performance Leaderboard
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Control whether students can view top performers on their Student Dashboard.
            </div>
          </div>
          <button
            type="button"
            onClick={toggleLeaderboard}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
              leaderboardEnabled
                ? 'bg-[#2196F3] text-white hover:bg-[#1976D2]'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {leaderboardEnabled ? 'Enabled (Visible to Students)' : 'Disabled (Hidden)'}
          </button>
        </div>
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
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="New password (min 6 chars)"
                      value={resetPasswords[reqItem.id] || ''}
                      onChange={(e) =>
                        setResetPasswords((prev) => ({
                          ...prev,
                          [reqItem.id]: e.target.value,
                        }))
                      }
                      className="px-3 py-1.5 text-xs font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => resolveRequest(reqItem)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                    >
                      Set & Resolve
                    </button>
                  </div>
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

      {/* Admin Activity Audit Log */}
      <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#2196F3]" />
          <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
            System Activity Logs
          </h2>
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
                logs.map((log) => (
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
    </div>
  );
}
