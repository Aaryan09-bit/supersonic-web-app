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
  CloudUpload,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { apiRequest } from '../../lib/api';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';

interface DashboardData {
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
  leaderboardEnabled: boolean;
}

export function AdminDashboardTab({
  onNavigate,
}: {
  onNavigate: (tab: string) => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncNotice, setSyncNotice] = useState('');

  useEffect(() => {
    setLoading(true);
    apiRequest<DashboardData>('/api/admin/dashboard')
      .then((res) => setData(res))
      .catch((err) => setError(err?.message || 'Failed to load dashboard.'))
      .finally(() => setLoading(false));
  }, []);

  async function handleCloudSnapshotBackup() {
    if (!data) return;
    if (!auth.currentUser) {
      setSyncNotice('Sign in with Google Admin to sync cloud backup snapshots.');
      return;
    }
    const snapshotId = `snapshot_${new Date().toISOString().slice(0, 10)}`;
    const path = `instituteSnapshots/${snapshotId}`;
    try {
      await setDoc(doc(db, 'instituteSnapshots', snapshotId), {
        ownerId: auth.currentUser.uid,
        instituteName: 'SUPER SONIC COMPUTERS EDUCATION',
        totalStudents: data.stats.totalStudents,
        totalTeachers: data.stats.totalTeachers,
        totalQuestions: data.stats.totalQuestions,
        totalExams: data.stats.totalExams,
        averageScore: data.stats.averageScore,
        syncedAt: serverTimestamp(),
      });
      setSyncNotice('Cloud backup snapshot synchronized.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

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

  const statCards = [
    {
      label: 'Total Students',
      value: data.stats.totalStudents,
      sub: 'Registered accounts',
      icon: GraduationCap,
      tab: 'students',
    },
    {
      label: 'Total Teachers',
      value: data.stats.totalTeachers,
      sub: 'Active faculty',
      icon: Users,
      tab: 'teachers',
    },
    {
      label: 'Total Questions',
      value: data.stats.totalQuestions,
      sub: 'Central question bank',
      icon: FileQuestion,
      tab: 'questions',
    },
    {
      label: 'Tests Conducted',
      value: data.stats.totalAttempts,
      sub: `Across ${data.stats.totalExams} exams`,
      icon: ClipboardCheck,
      tab: 'exams',
    },
    {
      label: 'Average Score',
      value: `${data.stats.averageScore}%`,
      sub: 'Institute-wide mean',
      icon: TrendingUp,
      tab: 'results',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigate(card.tab)}
              className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 hover:border-[#64B5F6] dark:hover:border-[#2196F3] transition-colors"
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

      {/* Pending Password Reset Alert */}
      {data.stats.pendingResets > 0 && (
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

      {/* Charts Row */}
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
                    fill="#2196F3"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="avgAccuracy"
                    name="Accuracy %"
                    fill="#64B5F6"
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
                    stroke="#2196F3"
                    fill="#64B5F6"
                    fillOpacity={0.35}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>

      {/* Bottom Row: Top Scoring Students & Recent Activities */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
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

        <section className="lg:col-span-5 p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-col justify-between">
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
                onClick={() => onNavigate('settings')}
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

          <div className="mt-5 pt-4 border-t border-[#E6F0FC] dark:border-slate-800 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {syncNotice || 'Cloud summary backup ready'}
            </span>
            <button
              type="button"
              onClick={handleCloudSnapshotBackup}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 border border-[#CBDDF5] dark:border-slate-700 rounded-lg whitespace-nowrap"
            >
              <CloudUpload className="w-3.5 h-3.5 text-[#2196F3]" />
              Backup Snapshot
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
