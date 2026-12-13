import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  LayoutDashboard,
  BookOpen,
  ClipboardList,
  Award,
  Bell,
  Clock,
  Play,
  Trophy,
  Eye,
  CheckCircle2,
  Lock,
  AlertTriangle,
  CalendarClock,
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
  StudentSubjectSummary,
} from '../../types';
import { PortalShell, type NavItem } from '../PortalShell';
import { OnlineExamView } from './OnlineExamView';
import { ExamCountdownTimer } from './ExamCountdownTimer';
import { ResultDetailModal } from '../ResultDetailModal';
import { SubjectIconBadge } from '../SubjectIconBadge';
import { formatDuration } from '../../utils/examEngine';
import { computeExamExpiresAtIso } from '../../utils/countdownTimer';
import {
  ABSENT_LOCK_MESSAGE,
  formatCountdownClock,
} from '../../utils/testScheduleRules';
import { usePortalNavigation } from '../../hooks/usePortalNavigation';
import { useBranding } from '../../context/BrandingContext';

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
  const { branding } = useBranding();
  const [dashData, setDashData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Exam Instruction Modal & Live Exam Session
  const [instructionExam, setInstructionExam] = useState<any | null>(null);
  const [startingExam, setStartingExam] = useState(false);
  const [activeSession, setActiveSession] = useState<ActiveExamSession | null>(null);

  // Result Detail Modal
  const [detailReport, setDetailReport] = useState<DetailedResultReport | null>(null);

  // Server-time-synced clock offset so countdowns never rely on student device clock
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowServerMs, setNowServerMs] = useState(() => Date.now());
  const [examStatusFilter, setExamStatusFilter] = useState<string>('all');
  const transitionTriggeredRef = React.useRef<Set<string>>(new Set());

  const STUDENT_NAV: NavItem[] = useMemo(
    () => [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      {
        id: 'subjects',
        label: 'My Subjects',
        icon: BookOpen,
      },
      {
        id: 'exams',
        label: 'Examinations',
        icon: ClipboardList,
        badge: dashData?.stats?.availableExams || 0,
      },
      { id: 'results', label: 'My Results', icon: Award },
    ],
    [dashData?.stats?.availableExams]
  );

  const nav = usePortalNavigation(STUDENT_NAV, 'dashboard');
  const activeTab = nav.activeTab;

  useEffect(() => {
    if (detailReport) {
      nav.setSubView({
        trail: ['Result Report', detailReport.examTitle],
        onClose: () => setDetailReport(null),
      });
    } else if (instructionExam) {
      nav.setSubView({
        trail: ['Exam Instructions', instructionExam.title],
        onClose: () => setInstructionExam(null),
      });
    } else {
      nav.setSubView(null);
    }
  }, [detailReport, instructionExam, nav.setSubView]);

  async function loadDashboard() {
    setLoading(true);
    try {
      const data = await apiRequest<any>('/api/student/dashboard');
      if (data?.serverTimeIso) {
        const parsedServer = Date.parse(data.serverTimeIso);
        if (Number.isFinite(parsedServer)) {
          const offset = parsedServer - Date.now();
          setServerOffsetMs(offset);
          setNowServerMs(parsedServer);
        }
      }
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

  // Tick server-synced clock every second while not inside an exam
  useEffect(() => {
    if (activeSession) return;
    const id = window.setInterval(() => {
      setNowServerMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeSession, serverOffsetMs]);

  // Auto-reconcile with server when a scheduled exam starts OR its 10-minute entry cutoff expires
  useEffect(() => {
    if (activeSession || !dashData?.exams?.length) return;
    let shouldRefresh = false;
    for (const ex of dashData.exams) {
      if (ex.status === 'upcoming' && ex.startDate) {
        const startMs = Date.parse(ex.startDate);
        if (Number.isFinite(startMs) && nowServerMs >= startMs) {
          const key = `start-${ex.id}-${ex.startDate}`;
          if (!transitionTriggeredRef.current.has(key)) {
            transitionTriggeredRef.current.add(key);
            shouldRefresh = true;
          }
        }
      } else if (
        ex.status === 'available' &&
        Boolean(ex.enforceEntryWindow) &&
        ex.entryDeadline
      ) {
        const deadlineMs = Date.parse(ex.entryDeadline);
        if (Number.isFinite(deadlineMs) && nowServerMs >= deadlineMs) {
          const key = `cutoff-${ex.id}-${ex.entryDeadline}`;
          if (!transitionTriggeredRef.current.has(key)) {
            transitionTriggeredRef.current.add(key);
            shouldRefresh = true;
          }
        }
      }
    }
    if (shouldRefresh) {
      loadDashboard();
    }
  }, [nowServerMs, dashData, activeSession]);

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

  const [autoSubmittingExamIds, setAutoSubmittingExamIds] = useState<number[]>([]);

  async function handleAutoSubmitExpiredExam(examId: number) {
    if (autoSubmittingExamIds.includes(examId)) return;
    setAutoSubmittingExamIds((prev) => [...prev, examId]);
    try {
      const res = await apiRequest<{ report: DetailedResultReport }>(
        `/api/student/exams/${examId}/submit`,
        {
          method: 'POST',
          body: { autoSubmitted: true },
          maxRetries: 2,
        }
      );
      if (res?.report) {
        setDetailReport(res.report);
        nav.navigateTo('results');
      }
    } catch {
      // Backend will also finalize on next dashboard load
    } finally {
      await loadDashboard();
      setAutoSubmittingExamIds((prev) => prev.filter((id) => id !== examId));
    }
  }

  async function handleMarkNotificationsRead() {
    try {
      await apiRequest('/api/student/notifications/read-all', { method: 'POST' });
      loadDashboard();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not mark notifications as read.');
    }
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
          nav.navigateTo('results');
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

  return (
    <PortalShell
      user={user}
      portalLabel="Student Portal"
      navItems={STUDENT_NAV}
      activeTab={activeTab}
      onSelectTab={nav.navigateTo}
      onBack={nav.goBack}
      backDestinationLabel={nav.backDestinationLabel}
      breadcrumbs={nav.breadcrumbs}
      onBreadcrumbClick={nav.handleBreadcrumbClick}
      unsavedModalProps={nav.unsavedModalProps}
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
                  onClick={() => nav.navigateTo('exams')}
                  className="px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                >
                  View Available Exams ({dashData.stats.availableExams})
                </button>
              </section>

              {/* Active In-Progress Examination Countdown Banner */}
              {(dashData.exams || [])
                .filter((ex: any) => ex.status === 'in_progress' && ex.startedAt)
                .map((ex: any) => (
                  <section
                    key={`active-exam-${ex.id}`}
                    aria-label={`Active examination countdown for ${ex.title}`}
                    className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#64B5F6] dark:border-[#2196F3]/60 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#2196F3]">
                        Active Examination In Progress · {ex.subjectName}
                      </div>
                      <h3 className="text-base font-bold text-[#172B4D] dark:text-white mt-0.5 truncate">
                        {ex.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Your timer continues running and will auto-submit your saved answers when it reaches 00:00.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <ExamCountdownTimer
                        expiresAt={computeExamExpiresAtIso(ex.startedAt, ex.durationMinutes)}
                        durationMinutes={ex.durationMinutes}
                        variant="compact"
                        isSubmitting={autoSubmittingExamIds.includes(ex.id)}
                        onExpire={() => handleAutoSubmitExpiredExam(ex.id)}
                      />
                      <button
                        type="button"
                        disabled={startingExam || autoSubmittingExamIds.includes(ex.id)}
                        onClick={() => handleStartExam(ex.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Resume Examination
                      </button>
                    </div>
                  </section>
                ))}

              {/* KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Available Tests
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#2196F3]">
                    {dashData.stats.availableExams}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Open for entry</div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Completed Tests
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white">
                    {dashData.stats.completedExams}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Submitted &amp; graded</div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Absent / Locked
                  </div>
                  <div
                    className={`mt-2 text-2xl font-extrabold font-mono-tabular ${
                      (dashData.stats.absentExams || 0) > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {dashData.stats.absentExams || 0}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Missed entry window</div>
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
                            stroke={branding.theme.primaryColor}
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

              {/* Subject-Wise Overview on Student Dashboard (Section 13.F) */}
              {Array.isArray(dashData.subjectOverview) &&
                dashData.subjectOverview.length > 0 && (
                  <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                          My Subjects ({dashData.subjectOverview.length})
                        </h3>
                        <p className="text-xs text-slate-500">
                          Completed & pending examinations, average marks, and accuracy by subject
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => nav.navigateTo('subjects')}
                        className="text-xs font-semibold text-[#2196F3] hover:underline whitespace-nowrap"
                      >
                        View Subject Progress Graphs →
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {(dashData.subjectOverview as StudentSubjectSummary[])
                        .slice(0, 6)
                        .map((sub) => (
                          <div
                            key={sub.id}
                            className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 space-y-3"
                          >
                            <div className="flex items-start gap-3">
                              <SubjectIconBadge
                                iconKey={sub.iconKey}
                                subjectName={sub.name}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-[#172B4D] dark:text-white truncate">
                                  {sub.name}
                                </div>
                                <div className="text-[11px] font-mono-tabular text-slate-500">
                                  {sub.code}
                                  {sub.assignedTeachers.length > 0
                                    ? ` · ${sub.assignedTeachers[0]}`
                                    : ''}
                                </div>
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E6F0FC] dark:border-slate-800">
                                <div className="text-[10px] text-slate-500">Completed / Pending</div>
                                <div className="font-bold font-mono-tabular text-[#172B4D] dark:text-white mt-0.5">
                                  {sub.completedExams} /{' '}
                                  <span className="text-[#2196F3]">{sub.pendingExams}</span>
                                </div>
                              </div>
                              <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E6F0FC] dark:border-slate-800">
                                <div className="text-[10px] text-slate-500">Avg Marks / Accuracy</div>
                                <div className="font-bold font-mono-tabular text-emerald-600 mt-0.5">
                                  {sub.completedExams > 0
                                    ? `${sub.avgMarks} (${sub.accuracy}%)`
                                    : '—'}
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                    </div>
                  </section>
                )}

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

      {/* MY SUBJECTS TAB — Full Subject-Wise Performance & Progress Graphs (Section 13.F) */}
      {activeTab === 'subjects' && dashData && (
        <div className="space-y-6">
          <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
            <h2 className="text-base font-bold text-[#172B4D] dark:text-white mb-1">
              Subject-Wise Score & Accuracy Progress
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Compare your average score percentage and accuracy across available subjects
            </p>
            {((dashData.subjectOverview || []) as StudentSubjectSummary[]).filter(
              (s) => s.completedExams > 0
            ).length === 0 ? (
              <div className="py-6 px-4 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 text-center text-xs sm:text-sm text-slate-500">
                Complete an examination in any subject to visualize your subject-wise progress graph.
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={(dashData.subjectOverview as StudentSubjectSummary[]).filter(
                      (s) => s.completedExams > 0
                    )}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar
                      dataKey="avgPercentage"
                      name="Avg Score %"
                      fill={branding.theme.primaryColor}
                      radius={[6, 6, 0, 0]}
                    />
                    <Bar
                      dataKey="accuracy"
                      name="Accuracy %"
                      fill="#16A34A"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {((dashData.subjectOverview || []) as StudentSubjectSummary[]).map((sub) => (
              <article
                key={sub.id}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <SubjectIconBadge iconKey={sub.iconKey} subjectName={sub.name} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-[#172B4D] dark:text-white truncate">
                          {sub.name}
                        </h3>
                        <span className="text-xs font-mono-tabular font-semibold text-[#2196F3]">
                          {sub.code}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {sub.course}
                        {sub.assignedTeachers.length > 0
                          ? ` · Faculty: ${sub.assignedTeachers.join(', ')}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  {sub.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {sub.description}
                    </p>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Completed</div>
                      <div className="text-sm font-bold font-mono-tabular text-[#172B4D] dark:text-white">
                        {sub.completedExams}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Pending</div>
                      <div className="text-sm font-bold font-mono-tabular text-[#2196F3]">
                        {sub.pendingExams}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Avg Marks</div>
                      <div className="text-sm font-bold font-mono-tabular text-[#172B4D] dark:text-white">
                        {sub.completedExams > 0 ? sub.avgMarks : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Accuracy</div>
                      <div className="text-sm font-bold font-mono-tabular text-emerald-600">
                        {sub.completedExams > 0 ? `${sub.accuracy}%` : '—'}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#EEF5FD] dark:border-slate-800 text-xs">
                  <span className="text-slate-500 font-mono-tabular whitespace-nowrap">
                    Avg Score: {sub.completedExams > 0 ? `${sub.avgPercentage}%` : 'No attempts yet'}
                  </span>
                  <button
                    type="button"
                    onClick={() => nav.navigateTo(sub.pendingExams > 0 ? 'exams' : 'results')}
                    className="font-semibold text-[#2196F3] hover:underline whitespace-nowrap shrink-0"
                  >
                    {sub.pendingExams > 0 ? 'Attempt Pending Exam →' : 'View Results →'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* AVAILABLE EXAMINATIONS TAB */}
      {activeTab === 'exams' && dashData && (
        <div className="space-y-4">
          {/* Student Exam Status Filter Bar */}
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['available', 'Available'],
                  ['upcoming', 'Upcoming'],
                  ['in_progress', 'Attempted'],
                  ['completed', 'Completed'],
                  ['absent', 'Absent / Locked'],
                ] as const
              ).map(([key, label]) => {
                const count =
                  key === 'all'
                    ? (dashData.exams || []).length
                    : (dashData.exams || []).filter((e: any) => e.status === key).length;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setExamStatusFilter(key)}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                      examStatusFilter === key
                        ? 'bg-[#2196F3] text-white'
                        : 'bg-[#F3F8FF] dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-[#E1EFFD]'
                    }`}
                  >
                    {label} ({count})
                  </button>
                );
              })}
            </div>
            <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#2196F3]" />
              Server Time:{' '}
              {new Date(nowServerMs).toLocaleTimeString(undefined, {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(dashData.exams || [])
              .filter((ex: any) =>
                examStatusFilter === 'all' ? true : ex.status === examStatusFilter
              )
              .map((ex: any) => {
                const isUpcoming = ex.status === 'upcoming';
                const isAvailable = ex.status === 'available';
                const isAttempted = ex.status === 'in_progress';
                const isCompleted = ex.status === 'completed';
                const isAbsentLocked = ex.status === 'absent' || ex.isEntryLocked;

                const startMs = Date.parse(ex.startDate);
                const deadlineMs = ex.entryDeadline ? Date.parse(ex.entryDeadline) : NaN;
                const startsInSec = Number.isFinite(startMs)
                  ? Math.max(0, Math.ceil((startMs - nowServerMs) / 1000))
                  : 0;
                const entryRemainSec = Number.isFinite(deadlineMs)
                  ? Math.max(0, Math.floor((deadlineMs - nowServerMs) / 1000))
                  : 0;
                const enforcesWindow = Boolean(ex.enforceEntryWindow);
                const entryWindowExpired =
                  isAvailable &&
                  enforcesWindow &&
                  Number.isFinite(deadlineMs) &&
                  nowServerMs >= deadlineMs;

                const effectiveLocked = isAbsentLocked || entryWindowExpired;
                const canAttempt =
                  !effectiveLocked && (isAvailable || isAttempted);

                const statusLabel = effectiveLocked
                  ? 'Absent · Locked'
                  : isCompleted
                  ? 'Completed'
                  : isAttempted
                  ? 'Attempted'
                  : isAvailable
                  ? ex.isNewUserDayOneUnlock
                    ? 'Available · Day 1 Unlock'
                    : 'Available'
                  : isUpcoming
                  ? 'Upcoming'
                  : 'Locked';

                const statusColor = effectiveLocked
                  ? 'text-red-700 dark:text-red-400'
                  : isCompleted
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : isAttempted
                  ? 'text-amber-600 dark:text-amber-400'
                  : isAvailable
                  ? 'text-[#2196F3]'
                  : 'text-slate-600 dark:text-slate-300';

                return (
                  <div
                    key={ex.id}
                    className={`p-6 rounded-xl bg-white dark:bg-slate-900 border flex flex-col justify-between gap-4 ${
                      effectiveLocked
                        ? 'border-red-200 dark:border-red-900/60'
                        : 'border-[#DCE8F8] dark:border-slate-800'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500">{ex.subjectName}</span>
                        <span className={`font-bold inline-flex items-center gap-1 ${statusColor}`}>
                          {effectiveLocked && <Lock className="w-3.5 h-3.5" />}
                          {statusLabel}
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

                      {/* Schedule & Entry Window Info */}
                      <div className="mt-3 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                        <div className="font-mono-tabular">
                          Starts:{' '}
                          {new Date(ex.startDate).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {enforcesWindow && ex.entryDeadline
                            ? ex.isNewUserDayOneUnlock
                              ? ` · Day 1 Unlock Until: ${new Date(
                                  ex.entryDeadline
                                ).toLocaleString(undefined, {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : ` · Entry Cutoff: ${new Date(
                                  ex.entryDeadline
                                ).toLocaleTimeString(undefined, {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                            : ' · Open Practice Window'}
                        </div>
                        <div>
                          {ex.negativeMarking > 0
                            ? `Negative Marking: -${ex.negativeMarking} per wrong answer`
                            : 'No negative marking'}
                        </div>
                      </div>

                      {/* Live Entry Window Countdown for Available Tests */}
                      {isAvailable &&
                        !effectiveLocked &&
                        enforcesWindow &&
                        entryRemainSec > 0 && (
                          <div
                            className={`mt-3 p-3 rounded-lg border flex items-center justify-between gap-2 text-xs ${
                              ex.isNewUserDayOneUnlock
                                ? 'bg-[#EEF6FF] dark:bg-[#1565C0]/20 border-[#90CAF9] dark:border-[#2196F3]/50'
                                : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            <span
                              className={`font-medium inline-flex items-center gap-1.5 ${
                                ex.isNewUserDayOneUnlock
                                  ? 'text-[#1565C0] dark:text-[#90CAF9]'
                                  : 'text-amber-900 dark:text-amber-200'
                              }`}
                            >
                              <Clock
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  ex.isNewUserDayOneUnlock ? 'text-[#2196F3]' : 'text-amber-600'
                                }`}
                              />
                              {ex.isNewUserDayOneUnlock
                                ? 'New User Day 1 Unlock · Locks on Day 2 in'
                                : '10-min entry window closes in'}
                            </span>
                            <span
                              className={`font-mono-tabular font-extrabold ${
                                ex.isNewUserDayOneUnlock
                                  ? 'text-[#1565C0] dark:text-[#64B5F6]'
                                  : 'text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {formatCountdownClock(entryRemainSec)}
                            </span>
                          </div>
                        )}

                      {/* Live Start Countdown for Upcoming Tests */}
                      {isUpcoming && (
                        <div className="mt-3 p-3 rounded-lg bg-[#F3F8FF] dark:bg-slate-800/60 border border-[#CBDDF5] dark:border-slate-700 flex items-center justify-between gap-2 text-xs">
                          <span className="text-[#172B4D] dark:text-slate-200 font-medium inline-flex items-center gap-1.5">
                            <CalendarClock className="w-3.5 h-3.5 text-[#2196F3] shrink-0" />
                            Scheduled test starts in
                          </span>
                          <span className="font-mono-tabular font-extrabold text-[#1565C0] dark:text-[#64B5F6]">
                            {formatCountdownClock(startsInSec)}
                          </span>
                        </div>
                      )}

                      {/* Permanent Absent / Locked Alert Banner */}
                      {effectiveLocked && (
                        <div
                          role="alert"
                          className="mt-3 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/70 flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300"
                        >
                          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                          <div>
                            <div className="font-bold">
                              {ex.lockMessage || ABSENT_LOCK_MESSAGE}
                            </div>
                            <div className="text-[11px] text-red-700/80 dark:text-red-400/80 mt-0.5">
                              {ex.isNewUserDayOneUnlock
                                ? 'Access to this test was automatically locked on Day 2 because it was not started during your Day 1 unlock window.'
                                : `Access to this test is permanently locked because the ${ex.entryWindowMinutes || 10}-minute entry deadline passed.`}
                            </div>
                          </div>
                        </div>
                      )}

                      {isAttempted && ex.startedAt && (
                        <div className="mt-3 flex items-center justify-between gap-3 pt-3 border-t border-[#EEF5FD] dark:border-slate-800">
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Admitted on time · Auto-submits at 00:00
                          </span>
                          <ExamCountdownTimer
                            expiresAt={computeExamExpiresAtIso(ex.startedAt, ex.durationMinutes)}
                            durationMinutes={ex.durationMinutes}
                            variant="compact"
                            isSubmitting={autoSubmittingExamIds.includes(ex.id)}
                            onExpire={() => handleAutoSubmitExpiredExam(ex.id)}
                          />
                        </div>
                      )}
                    </div>

                    <div>
                      {canAttempt ? (
                        <button
                          type="button"
                          disabled={startingExam || autoSubmittingExamIds.includes(ex.id)}
                          onClick={() =>
                            isAttempted
                              ? handleStartExam(ex.id)
                              : setInstructionExam(ex)
                          }
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg transition-colors"
                        >
                          <Play className="w-4 h-4" />
                          {isAttempted
                            ? 'Resume Examination'
                            : 'View Instructions & Start'}
                        </button>
                      ) : isCompleted ? (
                        <button
                          type="button"
                          onClick={() => handleOpenResult(ex.attemptId)}
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 rounded-lg transition-colors"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Completed ({ex.percentage}%) — View Result
                        </button>
                      ) : effectiveLocked ? (
                        <button
                          type="button"
                          disabled
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg cursor-not-allowed"
                        >
                          <Lock className="w-4 h-4" />
                          Locked — Marked ABSENT
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-slate-500 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-not-allowed"
                        >
                          <CalendarClock className="w-4 h-4" />
                          Upcoming — Opens at{' '}
                          {new Date(ex.startDate).toLocaleTimeString(undefined, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            {(dashData.exams || []).filter((ex: any) =>
              examStatusFilter === 'all' ? true : ex.status === examStatusFilter
            ).length === 0 && (
              <div className="col-span-full p-10 text-center rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 text-sm text-slate-500">
                No examinations match this status filter.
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
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setInstructionExam(null)}
                  aria-label="Go back to examinations"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-[#2196F3] truncate">
                    Dashboard → Examinations → Instructions
                  </div>
                  <h3
                    id="exam-instructions-title"
                    className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    {instructionExam.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstructionExam(null)}
                aria-label="Close instructions"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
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
              {instructionExam.enforceEntryWindow !== false && (
                <li>
                  {instructionExam.isNewUserDayOneUnlock ? (
                    <>
                      <strong>Day 1 New-User Unlock:</strong> Previously locked tests are unlocked for you on Day 1. If you skip this test today, access will automatically lock on Day 2. Once started, you receive your full{' '}
                      <strong className="font-mono-tabular">
                        {instructionExam.durationMinutes}-minute
                      </strong>{' '}
                      duration uninterrupted.
                    </>
                  ) : (
                    <>
                      <strong>10-Minute Attendance Rule:</strong> You must begin this test within 10 minutes of its scheduled start time. Once admitted, you receive your full{' '}
                      <strong className="font-mono-tabular">
                        {instructionExam.durationMinutes}-minute
                      </strong>{' '}
                      duration uninterrupted.
                    </>
                  )}
                </li>
              )}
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
          breadcrumbTrail={[
            'Dashboard',
            activeTab === 'exams' ? 'Examinations' : 'My Results',
            detailReport.examTitle,
          ]}
        />
      )}
    </PortalShell>
  );
}
