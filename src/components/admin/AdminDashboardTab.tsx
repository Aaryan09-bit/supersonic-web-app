import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  AreaChart,
  Area,
} from 'recharts';
import {
  Users,
  GraduationCap,
  FileQuestion,
  ClipboardCheck,
  TrendingUp,
  Trophy,
  Clock,
  CalendarClock,
  BookOpen,
  UsersRound,
  RefreshCw,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useBranding } from '../../context/BrandingContext';
import type { AdminTestStatus, ExaminationRecord } from '../../types';
import { ExamAttendanceModal } from './ExamAttendanceModal';
import type { AdminTabNavigationProps } from './AdminPortal';

interface DashboardData {
  serverTimeIso?: string;
  stats: {
    totalStudents: number;
    totalTeachers: number;
    totalQuestions: number;
    totalExams: number;
    totalAttempts: number;
    averageScore: number;
    pendingResets: number;
  };
  subjectPerformance: Array<{
    subjectName: string;
    attempts: number;
    avgPercentage: number;
    avgAccuracy: number;
  }>;
  examTrend: Array<{
    examTitle: string;
    attempts: number;
    avgPercentage: number;
    topPercentage: number;
  }>;
  topStudents: Array<{
    studentId: number;
    studentCode: string;
    studentName: string;
    course: string;
    teacherName: string | null;
    testsCompleted: number;
    avgPercentage: number;
    avgAccuracy: number;
  }>;
  recentActivities: Array<{
    id: number;
    actorName: string;
    actorRole: string;
    action: string;
    details: string;
    createdAt: string;
  }>;
  schedulingSummary?: {
    totalTests: number;
    activeCount: number;
    scheduledCount: number;
    lockedCount: number;
    totalAbsentMarked: number;
  };
  scheduledExams?: ExaminationRecord[];
  leaderboardEnabled: boolean;
}

function adminStatusClass(status?: AdminTestStatus): string {
  switch (status) {
    case 'Active':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Published':
    case 'Scheduled':
      return 'text-[#1565C0] dark:text-[#64B5F6]';
    case 'Locked':
      return 'text-red-700 dark:text-red-400';
    case 'Cancelled':
      return 'text-slate-500 dark:text-slate-400 line-through';
    case 'Completed':
      return 'text-emerald-700 dark:text-emerald-400';
    default:
      return 'text-slate-600 dark:text-slate-300';
  }
}

export function AdminDashboardTab({
  onNavigate,
  onScheduleTest,
  can,
  preferences,
  currentUser,
}: {
  onNavigate: (tab: string) => void;
  onScheduleTest?: () => void;
} & AdminTabNavigationProps) {
  const { branding } = useBranding();
  const canDo = (
    module: Parameters<NonNullable<AdminTabNavigationProps['can']>>[0],
    action: Parameters<NonNullable<AdminTabNavigationProps['can']>>[1]
  ) => (can ? can(module, action) : true);
  const dashboardLayout = preferences?.dashboardLayout || 'standard';
  const canViewSubjects = canDo('subjects', 'view');
  const canScheduleTest = canDo('tests', 'add') || canDo('test_scheduling', 'add');
  const canViewExams =
    canDo('tests', 'view') || canDo('test_scheduling', 'view') || canDo('attendance', 'view');
  const canViewResults = canDo('results', 'view') || canDo('reports', 'view');
  const canViewSettings = canDo('settings', 'view') || canDo('students', 'manage');
  const canViewAudit = canDo('audit_logs', 'view');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attendanceModalExam, setAttendanceModalExam] = useState<{
    id: number;
    title: string;
  } | null>(null);

  function loadDashboard() {
    setLoading(true);
    apiRequest<DashboardData>('/api/admin/dashboard')
      .then((res) => setData(res))
      .catch((err) => setError(err?.message || 'Failed to load dashboard.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-80 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 animate-pulse" />
          <div className="h-80 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
        {error || 'Dashboard data unavailable.'}
      </div>
    );
  }

  const allStatCards = [
    {
      label: 'Total Students',
      value: data.stats.totalStudents,
      sub: 'Registered accounts',
      icon: GraduationCap,
      tab: 'students',
      visible: canDo('students', 'view'),
    },
    {
      label: 'Total Teachers',
      value: data.stats.totalTeachers,
      sub: 'Active faculty',
      icon: Users,
      tab: 'teachers',
      visible: canDo('teachers', 'view'),
    },
    {
      label: 'Total Questions',
      value: data.stats.totalQuestions,
      sub: 'Central question bank',
      icon: FileQuestion,
      tab: 'questions',
      visible: canDo('question_papers', 'view') || canViewSubjects,
    },
    {
      label: 'Tests Conducted',
      value: data.stats.totalAttempts,
      sub: `Across ${data.stats.totalExams} exams`,
      icon: ClipboardCheck,
      tab: 'exams',
      visible: canViewExams,
    },
    {
      label: 'Average Score',
      value: `${data.stats.averageScore}%`,
      sub: 'Institute-wide mean',
      icon: TrendingUp,
      tab: 'results',
      visible: canViewResults,
    },
  ];
  const statCards = allStatCards.filter((card) => card.visible);
  const kpiGridCols =
    statCards.length <= 2
      ? 'sm:grid-cols-2'
      : statCards.length === 3
      ? 'sm:grid-cols-3'
      : statCards.length === 4
      ? 'sm:grid-cols-2 lg:grid-cols-4'
      : 'sm:grid-cols-2 lg:grid-cols-5';

  const scheduledTestsSection = canViewExams ? (
      <section className={`${dashboardLayout === 'compact' ? 'p-4' : 'p-6'} rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#2196F3]" />
              <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                Scheduled Tests &amp; Live Attendance Monitoring
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Server-enforced 10-minute entry cutoff · Auto-absent tracking across assigned students
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadDashboard}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => onNavigate('exams')}
              className="text-xs font-semibold text-[#2196F3] hover:underline whitespace-nowrap"
            >
              Manage All Tests →
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-[#E6F0FC] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-3 font-semibold">Test &amp; Subject</th>
                <th className="py-2.5 px-3 font-semibold">Schedule &amp; 10m Cutoff</th>
                <th className="py-2.5 px-3 font-semibold text-right">Assigned</th>
                <th className="py-2.5 px-3 font-semibold text-right">Attempted</th>
                <th className="py-2.5 px-3 font-semibold text-right">Absent</th>
                <th className="py-2.5 px-3 font-semibold text-right">Yet to Attend</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 pl-3 font-semibold text-right">Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
              {(data.scheduledExams || []).map((ex) => (
                <tr key={ex.id} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                  <td className="py-3 pr-3 max-w-[230px]">
                    <div className="font-semibold text-[#172B4D] dark:text-white truncate">
                      {ex.title}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {ex.subjectName} · {ex.durationMinutes} min
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono-tabular text-slate-600 dark:text-slate-300">
                    <div>
                      {new Date(ex.startDate).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {ex.enforceEntryWindow === false
                        ? 'Open window'
                        : `Cutoff: ${new Date(ex.entryDeadline || ex.startDate).toLocaleTimeString(
                            undefined,
                            { hour: '2-digit', minute: '2-digit' }
                          )}`}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-[#172B4D] dark:text-white">
                    {ex.totalAssigned ?? 0}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-[#2196F3]">
                    {ex.attemptedCount ?? 0}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-red-600 dark:text-red-400">
                    {ex.absentCount ?? 0}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-amber-600 dark:text-amber-400">
                    {ex.yetToAttendCount ?? 0}
                  </td>
                  <td className="py-3 px-3">
                    <span className={`font-bold ${adminStatusClass(ex.computedStatus)}`}>
                      {ex.computedStatus || (ex.isPublished ? 'Published' : 'Scheduled')}
                    </span>
                  </td>
                  <td className="py-3 pl-3 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        setAttendanceModalExam({ id: ex.id, title: ex.title })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 hover:bg-[#D9ECFF] rounded-lg whitespace-nowrap"
                    >
                      <UsersRound className="w-3.5 h-3.5" />
                      Attendance
                    </button>
                  </td>
                </tr>
              ))}
              {(!data.scheduledExams || data.scheduledExams.length === 0) && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    No tests scheduled yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
  ) : null;

  return (
    <div className={dashboardLayout === 'compact' ? 'space-y-4' : 'space-y-6'}>
      {/* Quick Admin Command Header */}
      <div className={`${dashboardLayout === 'compact' ? 'p-4' : 'p-5'} rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
            {currentUser?.isSuperAdmin
              ? 'Examination & Academic Operations'
              : `${currentUser?.fullName || 'Administrator'} — Workspace Overview`}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {currentUser?.adminCode
              ? `${currentUser.adminCode} · ${currentUser.designation || (currentUser.isSuperAdmin ? 'Super Administrator' : 'Module Administrator')} · Scope: ${currentUser.dataScope === 'own' ? 'Own Records' : 'Institute-Wide'}`
              : 'Schedule timed tests with strict 10-minute automatic attendance & lock enforcement, or manage institute subjects.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canViewSubjects && (
            <button
              type="button"
              onClick={() => onNavigate('subjects')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 border border-[#CBDDF5] dark:border-slate-700 rounded-lg whitespace-nowrap"
            >
              <BookOpen className="w-4 h-4 text-[#2196F3]" />
              Manage Subjects
            </button>
          )}
          {canScheduleTest && (
            <button
              type="button"
              onClick={() => (onScheduleTest ? onScheduleTest() : onNavigate('exams'))}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors whitespace-nowrap"
            >
              <CalendarClock className="w-4 h-4" />
              Schedule Test
            </button>
          )}
        </div>
      </div>

      {/* Top KPI Strip */}
      {statCards.length > 0 && (
        <div className={`grid grid-cols-1 ${kpiGridCols} gap-4`}>
          {statCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.label}
                type="button"
                onClick={() => onNavigate(card.tab)}
                className={`text-left ${dashboardLayout === 'compact' ? 'p-4' : 'p-5'} rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 hover:border-[#64B5F6] dark:hover:border-[#2196F3] transition-colors`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {card.label}
                  </span>
                  <Icon className="w-4 h-4 text-[#2196F3]" />
                </div>
                <div className="mt-2.5 text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white">
                  {card.value}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {card.sub}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Pending Password Reset Alert */}
      {data.stats.pendingResets > 0 && canViewSettings && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-amber-900 dark:text-amber-200">
            <strong className="font-mono-tabular">{data.stats.pendingResets}</strong> pending password reset request(s) require administrator review.
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
          >
            Review Requests
          </button>
        </div>
      )}

      {/* Scheduled Tests & Attendance Monitoring (top for standard/compact/operations_first) */}
      {dashboardLayout !== 'analytics_first' && scheduledTestsSection}
      {/* Charts Row */}
      {dashboardLayout !== 'compact' && (canViewResults || canViewSubjects || canViewExams) && (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                Subject-Wise Average Performance
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Average score percentage and accuracy across subjects
              </p>
            </div>
          </div>
          <div className="h-72">
            {data.subjectPerformance.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No examination results recorded yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.subjectPerformance}
                  margin={{ top: 10, right: 16, left: -12, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                  <XAxis
                    dataKey="subjectName"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    interval={0}
                    angle={-12}
                    textAnchor="end"
                  />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip />
                  <Bar
                    dataKey="avgPercentage"
                    name="Avg Score %"
                    fill={branding.theme.primaryColor}
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="avgAccuracy"
                    name="Accuracy %"
                    fill={branding.theme.secondaryColor}
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                Examination Score Benchmarks
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Average vs. highest score achieved per examination
              </p>
            </div>
          </div>
          <div className="h-72">
            {data.examTrend.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                Publish an examination to view score trends.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data.examTrend.map((e) => ({
                    ...e,
                    shortTitle:
                      e.examTitle.length > 22
                        ? e.examTitle.slice(0, 22) + '…'
                        : e.examTitle,
                  }))}
                  margin={{ top: 10, right: 16, left: -12, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                  <XAxis
                    dataKey="shortTitle"
                    tick={{ fontSize: 11, fill: '#475569' }}
                  />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="topPercentage"
                    name="Top Score %"
                    stroke="#16A34A"
                    fill="#DCFCE7"
                    fillOpacity={0.5}
                  />
                  <Area
                    type="monotone"
                    dataKey="avgPercentage"
                    name="Avg Score %"
                    stroke={branding.theme.primaryColor}
                    fill={branding.theme.primaryColor}
                    fillOpacity={0.22}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>
      )}

      {/* Scheduled Tests below charts for Analytics-First layout */}
      {dashboardLayout === 'analytics_first' && scheduledTestsSection}

      {/* Bottom Row: Top Scoring Students & Recent Activities */}
      {(canViewResults || canViewAudit) && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canViewResults && (
        <section className={`${canViewAudit ? 'lg:col-span-7' : 'lg:col-span-12'} p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800`}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-[#2196F3]" />
              <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                Highest Scoring Students
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('results')}
              className="text-xs font-semibold text-[#2196F3] hover:underline"
            >
              View All Results
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-3 font-semibold">Rank</th>
                  <th className="py-2.5 px-3 font-semibold">Student</th>
                  <th className="py-2.5 px-3 font-semibold">Course</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Tests</th>
                  <th className="py-2.5 pl-3 font-semibold text-right">Avg Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
                {data.topStudents.map((stu, idx) => (
                  <tr key={stu.studentId} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                    <td className="py-3 pr-3 font-mono-tabular font-bold text-[#2196F3]">
                      #{idx + 1}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#172B4D] dark:text-white">
                        {stu.studentName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {stu.studentCode} · {stu.teacherName || 'Unassigned'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">
                      {stu.course}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular text-slate-700 dark:text-slate-300">
                      {stu.testsCompleted}
                    </td>
                    <td className="py-3 pl-3 text-right font-mono-tabular font-bold text-emerald-600 dark:text-emerald-400">
                      {stu.avgPercentage}%
                    </td>
                  </tr>
                ))}
                {data.topStudents.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-sm text-slate-500">
                      No completed examination attempts yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        )}

        {canViewAudit && (
        <section className={`${canViewResults ? 'lg:col-span-5' : 'lg:col-span-12'} p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-col justify-between`}>
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#2196F3]" />
                <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                  Recent Examination Activities
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('activity-logs')}
                className="text-xs font-semibold text-[#2196F3] hover:underline"
              >
                Full Log
              </button>
            </div>

            <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
              {data.recentActivities.map((act) => (
                <div
                  key={act.id}
                  className="pb-3 border-b border-[#EEF5FD] dark:border-slate-800/80 last:border-0 last:pb-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#172B4D] dark:text-white">
                      {act.action}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono-tabular shrink-0">
                      {new Date(act.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    {act.details}
                  </p>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {act.actorName} · {act.actorRole}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
        )}
      </div>
      )}

      {attendanceModalExam && (
        <ExamAttendanceModal
          examId={attendanceModalExam.id}
          examTitle={attendanceModalExam.title}
          onClose={() => setAttendanceModalExam(null)}
        />
      )}
    </div>
  );
}
