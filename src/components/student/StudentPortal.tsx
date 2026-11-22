import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  ClipboardList,
  Award,
  Bell,
  Clock,
  Play,
  Trophy,
  Eye,
  CheckCircle2,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { apiRequest } from '../../lib/api';
import type {
  ActiveExamSession,
  AuthUser,
  DetailedResultReport,
  NotificationRecord,
} from '../../types';
import { PortalShell, type NavItem } from '../PortalShell';
import { OnlineExamView } from './OnlineExamView';
import { ResultDetailModal } from '../ResultDetailModal';
import { formatDuration } from '../../utils/examEngine';

interface StudentPortalProps {
  user: AuthUser;
  onLogout: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export function StudentPortal({
  user,
  onLogout,
  darkMode,
  onToggleDarkMode,
}: StudentPortalProps) {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [dashData, setDashData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Exam Instruction Modal & Live Exam Session
  const [instructionExam, setInstructionExam] = useState<any | null>(null);
  const [startingExam, setStartingExam] = useState(false);
  const [activeSession, setActiveSession] = useState<ActiveExamSession | null>(null);

  // Result Detail Modal
  const [detailReport, setDetailReport] = useState<DetailedResultReport | null>(null);

  async function loadDashboard() {
    setLoading(true);
    try {
      const data = await apiRequest('/api/student/dashboard');
      setDashData(data);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load student dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  async function handleStartExam(examId: number) {
    setStartingExam(true);
    setErrorMsg('');
    try {
      const res = await apiRequest<{ session: ActiveExamSession }>(
        `/api/student/exams/${examId}/start`,
        { method: 'POST' }
      );
      setInstructionExam(null);
      setActiveSession(res.session);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start examination.');
      setInstructionExam(null);
      loadDashboard();
    } finally {
      setStartingExam(false);
    }
  }

  async function handleOpenResult(attemptId: number) {
    try {
      const res = await apiRequest<{ report: DetailedResultReport }>(
        `/api/student/results/${attemptId}`
      );
      setDetailReport(res.report);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load examination result.');
    }
  }

  async function handleMarkNotificationsRead() {
    await apiRequest('/api/student/notifications/read-all', { method: 'POST' });
    loadDashboard();
  }

  // If currently inside an active examination, render the distraction-free Exam Interface
  if (activeSession) {
    return (
      <OnlineExamView
        session={activeSession}
        studentName={user.fullName}
        studentCode={user.studentCode || user.username}
        onSubmitted={(report) => {
          setActiveSession(null);
          setDetailReport(report);
          setActiveTab('results');
          loadDashboard();
        }}
        onExit={() => {
          setActiveSession(null);
          loadDashboard();
        }}
      />
    );
  }

  const unreadNotifs = (dashData?.notifications || []).filter(
    (n: NotificationRecord) => !n.isRead
  ).length;

  const STUDENT_NAV: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    {
      id: 'exams',
      label: 'Examinations',
      icon: ClipboardList,
      badge: dashData?.stats?.availableExams || 0,
    },
    { id: 'results', label: 'My Results', icon: Award },
  ];

  return (
    <PortalShell
      user={user}
      portalLabel="Student Portal"
      navItems={STUDENT_NAV}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={onLogout}
      darkMode={darkMode}
      onToggleDarkMode={onToggleDarkMode}
    >
      {errorMsg && (
        <div className="mb-4 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* STUDENT DASHBOARD */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          {loading || !dashData ? (
            <div className="h-48 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 animate-pulse" />
          ) : (
            <>
              {/* Welcome Banner */}
              <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-mono-tabular text-[#2196F3] font-semibold">
                    Student ID: {dashData.profile.studentCode} · Course: {dashData.profile.course}
                  </div>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-[#172B4D] dark:text-white mt-1">
                    Welcome back, {dashData.profile.fullName}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                    Assigned Mentor / Teacher:{' '}
                    <strong className="text-[#172B4D] dark:text-white">
                      {dashData.profile.teacherName || 'Unassigned'}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('exams')}
                  className="px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                >
                  View Available Exams ({dashData.stats.availableExams})
                </button>
              </section>

              {/* KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Available Examinations
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#2196F3]">
                    {dashData.stats.availableExams}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Ready to attempt</div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Completed Examinations
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white">
                    {dashData.stats.completedExams}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Submitted & graded</div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Overall Performance
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-emerald-600 dark:text-emerald-400">
                    {dashData.stats.completedExams > 0
                      ? `${dashData.stats.avgPercentage}%`
                      : '—'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Avg Accuracy: {dashData.stats.avgAccuracy}%
                  </div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Latest Result
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white">
                    {dashData.stats.latestResult
                      ? `${dashData.stats.latestResult.percentage}%`
                      : '—'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 truncate">
                    {dashData.stats.latestResult?.examTitle || 'No tests yet'}
                  </div>
                </div>
              </div>

              {/* Notifications + Performance Chart */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <h3 className="text-base font-bold text-[#172B4D] dark:text-white mb-1">
                    My Score Progression
                  </h3>
                  <p className="text-xs text-slate-500 mb-4">
                    Percentage and accuracy across your completed examinations
                  </p>
                  <div className="h-60">
                    {dashData.scoreTrend.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">
                        Complete your first examination to track your performance chart.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={dashData.scoreTrend}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Line
                            type="monotone"
                            dataKey="percentage"
                            name="Score %"
                            stroke="#2196F3"
                            strokeWidth={2.5}
                          />
                          <Line
                            type="monotone"
                            dataKey="accuracy"
                            name="Accuracy %"
                            stroke="#16A34A"
                            strokeWidth={2}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </section>

                <section className="lg:col-span-5 p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[#2196F3]" />
                      <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                        Notifications ({unreadNotifs} unread)
                      </h3>
                    </div>
                    {unreadNotifs > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkNotificationsRead}
                        className="text-xs font-semibold text-[#2196F3] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="space-y-2.5 max-h-60 overflow-y-auto">
                    {(dashData.notifications || []).map((n: NotificationRecord) => (
                      <div
                        key={n.id}
                        className={`p-3 rounded-lg border text-xs ${
                          n.isRead
                            ? 'border-[#EEF5FD] dark:border-slate-800 bg-white dark:bg-slate-900/50'
                            : 'border-[#90CAF9] dark:border-[#2196F3]/40 bg-[#F3F8FF] dark:bg-[#2196F3]/10'
                        }`}
                      >
                        <div className="font-semibold text-[#172B4D] dark:text-white">
                          {n.title}
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                          {n.message}
                        </p>
                      </div>
                    ))}
                    {(dashData.notifications || []).length === 0 && (
                      <p className="text-xs text-slate-500 py-6 text-center">
                        No notifications right now.
                      </p>
                    )}
                  </div>
                </section>
              </div>

              {/* Optional Admin-Controlled Leaderboard */}
              {dashData.leaderboardEnabled && dashData.leaderboard.length > 0 && (
                <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="flex items-center gap-2 mb-4">
                    <Trophy className="w-4 h-4 text-[#2196F3]" />
                    <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                      Institute Top Performers
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    {dashData.leaderboard.map((item: any, idx: number) => (
                      <div
                        key={item.studentId}
                        className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800"
                      >
                        <div className="text-xs font-mono-tabular font-bold text-[#2196F3]">
                          Rank #{idx + 1}
                        </div>
                        <div className="text-sm font-bold text-[#172B4D] dark:text-white mt-1 truncate">
                          {item.studentName}
                        </div>
                        <div className="text-xs text-slate-500">{item.course}</div>
                        <div className="mt-2 font-mono-tabular text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                          {item.avgPercentage}%
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* AVAILABLE EXAMINATIONS TAB */}
      {activeTab === 'exams' && dashData && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(dashData.exams || []).map((ex: any) => {
              const canAttempt =
                ex.status === 'available' || ex.status === 'in_progress';
              return (
                <div
                  key={ex.id}
                  className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500">{ex.subjectName}</span>
                      <span
                        className={`font-semibold ${
                          ex.status === 'completed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : ex.status === 'in_progress'
                            ? 'text-amber-600'
                            : ex.status === 'available'
                            ? 'text-[#2196F3]'
                            : 'text-slate-400'
                        }`}
                      >
                        {ex.status === 'in_progress'
                          ? 'In Progress'
                          : ex.status.charAt(0).toUpperCase() + ex.status.slice(1)}
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-[#172B4D] dark:text-white mt-1.5">
                      {ex.title}
                    </h3>
                    {ex.description && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                        {ex.description}
                      </p>
                    )}

                    <div className="mt-4 pt-3 border-t border-[#EEF5FD] dark:border-slate-800 grid grid-cols-3 gap-2 text-xs font-mono-tabular">
                      <div>
                        <div className="text-slate-400 font-sans">Questions</div>
                        <div className="font-bold">{ex.questionCount}</div>
                      </div>
                      <div>
                        <div className="text-slate-400 font-sans">Total Marks</div>
                        <div className="font-bold">{ex.totalMarks}</div>
                      </div>
                      <div>
                        <div className="text-slate-400 font-sans">Duration</div>
                        <div className="font-bold">{ex.durationMinutes} min</div>
                      </div>
                    </div>

                    <div className="mt-2 text-[11px] text-slate-500">
                      {ex.negativeMarking > 0
                        ? `Negative Marking: -${ex.negativeMarking} per wrong answer`
                        : 'No negative marking'}
                      {' · '}Valid until {ex.endDate.slice(0, 10)}
                    </div>
                  </div>

                  <div>
                    {canAttempt ? (
                      <button
                        type="button"
                        onClick={() => setInstructionExam(ex)}
                        className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors"
                      >
                        <Play className="w-4 h-4" />
                        {ex.status === 'in_progress'
                          ? 'Resume Examination'
                          : 'View Instructions & Start'}
                      </button>
                    ) : ex.status === 'completed' ? (
                      <button
                        type="button"
                        onClick={() => handleOpenResult(ex.attemptId)}
                        className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 rounded-lg transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Completed ({ex.percentage}%) — View Result
                      </button>
                    ) : (
                      <div className="text-center py-2 text-xs font-medium text-slate-400">
                        Examination {ex.status}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {(dashData.exams || []).length === 0 && (
              <div className="col-span-full p-10 text-center rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 text-sm text-slate-500">
                No examinations are currently assigned to you.
              </div>
            )}
          </div>
        </div>
      )}

      {/* MY RESULTS & PERFORMANCE TAB */}
      {activeTab === 'results' && dashData && (
        <div className="space-y-6">
          {dashData.subjectPerformance.length > 0 && (
            <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
              <h3 className="text-base font-bold text-[#172B4D] dark:text-white mb-4">
                Subject-Wise Accuracy Breakdown
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashData.subjectPerformance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                    <XAxis dataKey="subjectName" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar
                      dataKey="avgAccuracy"
                      name="Accuracy %"
                      fill="#2196F3"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <section className="rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
            <div className="p-5 border-b border-[#E6F0FC] dark:border-slate-800">
              <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                My Examination Results ({dashData.history.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-3 px-4 font-semibold">Examination</th>
                    <th className="py-3 px-4 font-semibold text-right">C / W / S</th>
                    <th className="py-3 px-4 font-semibold text-right">Marks</th>
                    <th className="py-3 px-4 font-semibold text-right">Percentage</th>
                    <th className="py-3 px-4 font-semibold text-right">Accuracy</th>
                    <th className="py-3 px-4 font-semibold text-right">Time Taken</th>
                    <th className="py-3 px-4 font-semibold text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
                  {dashData.history.map((h: any) => (
                    <tr key={h.attemptId} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#172B4D] dark:text-white">
                          {h.examTitle}
                        </div>
                        <div className="text-xs text-slate-500">
                          {h.subjectName} · {h.submittedAt.slice(0, 10)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold">
                        <span className="text-emerald-600">{h.correctCount}</span> /{' '}
                        <span className="text-red-600">{h.incorrectCount}</span> /{' '}
                        <span className="text-slate-500">{h.skippedCount}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold">
                        {h.marksObtained}/{h.totalMarks}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-bold text-[#2196F3]">
                        {h.percentage}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs">
                        {h.accuracy}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs text-slate-500">
                        {formatDuration(h.timeTakenSeconds)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenResult(h.attemptId)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 rounded-lg"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Result
                        </button>
                      </td>
                    </tr>
                  ))}
                  {dashData.history.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        You have not completed any examinations yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* PRE-EXAMINATION INSTRUCTIONS MODAL */}
      {instructionExam && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="exam-instructions-title"
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#2196F3]">
                  SUPER SONIC COMPUTERS EDUCATION · EXAMINATION INSTRUCTIONS
                </div>
                <h3
                  id="exam-instructions-title"
                  className="text-lg font-bold text-[#172B4D] dark:text-white mt-1"
                >
                  {instructionExam.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInstructionExam(null)}
                aria-label="Close instructions"
                className="p-1.5 rounded-lg text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center text-xs bg-[#F8FBFF] dark:bg-slate-800/50 p-3.5 rounded-lg border border-[#E6F0FC] dark:border-slate-800">
              <div>
                <div className="text-slate-500">Questions</div>
                <div className="font-mono-tabular text-base font-bold">
                  {instructionExam.questionCount}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Duration</div>
                <div className="font-mono-tabular text-base font-bold inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#2196F3]" />
                  {instructionExam.durationMinutes}m
                </div>
              </div>
              <div>
                <div className="text-slate-500">Total Marks</div>
                <div className="font-mono-tabular text-base font-bold">
                  {instructionExam.totalMarks}
                </div>
              </div>
            </div>

            <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-2 list-disc pl-5">
              <li>
                Each correct answer awards{' '}
                <strong className="font-mono-tabular">
                  +{instructionExam.marksPerQuestion}
                </strong>{' '}
                mark(s).{' '}
                {instructionExam.negativeMarking > 0
                  ? `Incorrect answers deduct -${instructionExam.negativeMarking} mark(s).`
                  : 'There is no negative marking for incorrect answers.'}
              </li>
              <li>
                Every selected answer is saved automatically. If your page refreshes or internet disconnects briefly, your saved progress will be preserved.
              </li>
              <li>
                The examination submits automatically when the countdown timer reaches 00:00.
              </li>
              <li>
                Answers cannot be changed after final submission.
              </li>
            </ul>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInstructionExam(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={startingExam}
                onClick={() => handleStartExam(instructionExam.id)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
              >
                <Play className="w-3.5 h-3.5" />
                {startingExam
                  ? 'Starting Examination...'
                  : instructionExam.status === 'in_progress'
                  ? 'Resume Examination'
                  : 'Begin Examination Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RESULT DETAIL MODAL */}
      {detailReport && (
        <ResultDetailModal
          report={detailReport}
          onClose={() => setDetailReport(null)}
          showExportButtons={false}
        />
      )}
    </PortalShell>
  );
}
