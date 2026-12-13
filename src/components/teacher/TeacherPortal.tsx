import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  LayoutDashboard,
  BookOpen,
  Users,
  BarChart3,
  Search,
  Eye,
  AlertCircle,
  MessageSquarePlus,
  Download,
  FileSpreadsheet,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { apiRequest } from '../../lib/api';
import type {
  AuthUser,
  DetailedResultReport,
  ResultSummary,
  StudentRecord,
  Subject,
  TeacherSubjectSummary,
} from '../../types';
import { PortalShell, type NavItem } from '../PortalShell';
import { ResultDetailModal } from '../ResultDetailModal';
import { SubjectIconBadge } from '../SubjectIconBadge';
import { formatDuration } from '../../utils/examEngine';
import {
  exportResultsToExcel,
  exportResultsToPdf,
} from '../../utils/exportReports';
import { usePortalNavigation } from '../../hooks/usePortalNavigation';
import { useBranding } from '../../context/BrandingContext';

const TEACHER_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'subjects', label: 'My Subjects', icon: BookOpen },
  { id: 'students', label: 'My Students', icon: Users },
  { id: 'results', label: 'Student Result Analysis', icon: BarChart3 },
];

interface TeacherPortalProps {
  user: AuthUser;
  onLogout: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export function TeacherPortal({
  user,
  onLogout,
  darkMode,
  onToggleDarkMode,
}: TeacherPortalProps) {
  const { branding } = useBranding();
  const nav = usePortalNavigation(TEACHER_NAV, 'dashboard');
  const activeTab = nav.activeTab;

  const [dashData, setDashData] = useState<any | null>(null);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [results, setResults] = useState<ResultSummary[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);

  const [studentSearch, setStudentSearch] = useState('');
  const [resultSearch, setResultSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');

  // Individual Student Profile + Remarks
  const [selectedStudent, setSelectedStudent] = useState<any | null>(null);
  const [remarkText, setRemarkText] = useState('');
  const [savingRemark, setSavingRemark] = useState(false);

  // Detailed Question-Wise Report
  const [detailReport, setDetailReport] = useState<DetailedResultReport | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const hasUnsavedRemark = Boolean(selectedStudent && remarkText.trim().length > 0);

  useEffect(() => {
    nav.setIsDirty(hasUnsavedRemark);
  }, [hasUnsavedRemark, nav.setIsDirty]);

  useEffect(() => {
    if (detailReport) {
      nav.setSubView({
        trail: selectedStudent
          ? [selectedStudent.profile.fullName, 'Question Breakdown']
          : ['Question Analysis', detailReport.studentName],
        onClose: () => setDetailReport(null),
      });
    } else if (selectedStudent) {
      nav.setSubView({
        trail: ['Student Profile', selectedStudent.profile.fullName],
        onClose: () => {
          setSelectedStudent(null);
          setRemarkText('');
        },
      });
    } else {
      nav.setSubView(null);
    }
  }, [detailReport, selectedStudent, nav.setSubView]);

  function requestCloseStudentProfile() {
    nav.guardAction(() => {
      setSelectedStudent(null);
      setRemarkText('');
    }, hasUnsavedRemark);
  }

  async function loadDashboard() {
    setLoading(true);
    try {
      const res = await apiRequest('/api/teacher/dashboard');
      setDashData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load teacher dashboard.');
    } finally {
      setLoading(false);
    }
  }

  async function loadStudents() {
    setLoading(true);
    try {
      const qs = studentSearch.trim()
        ? `?search=${encodeURIComponent(studentSearch.trim())}`
        : '';
      const res = await apiRequest<{ students: StudentRecord[] }>(
        `/api/teacher/students${qs}`
      );
      setStudents(res.students);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load assigned students.');
    } finally {
      setLoading(false);
    }
  }

  async function loadResults() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (resultSearch.trim()) qs.set('search', resultSearch.trim());
      if (subjectFilter) qs.set('subjectId', subjectFilter);
      const res = await apiRequest<{
        results: ResultSummary[];
        subjects: Subject[];
      }>(`/api/teacher/results?${qs.toString()}`);
      setResults(res.results);
      setSubjects(res.subjects);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load results.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab === 'dashboard' || activeTab === 'subjects') loadDashboard();
    else if (activeTab === 'students') loadStudents();
    else if (activeTab === 'results') loadResults();
  }, [activeTab, subjectFilter]);

  async function openStudentProfile(studentId: number) {
    setErrorMsg('');
    try {
      const data = await apiRequest(`/api/teacher/students/${studentId}`);
      setSelectedStudent(data);
      setRemarkText('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load student profile.');
    }
  }

  async function handleAddRemark(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent || !remarkText.trim()) return;
    setSavingRemark(true);
    try {
      const created = await apiRequest(
        `/api/teacher/students/${selectedStudent.profile.id}/remarks`,
        {
          method: 'POST',
          body: { remark: remarkText.trim() },
        }
      );
      setSelectedStudent((prev: any) =>
        prev ? { ...prev, remarks: [created, ...prev.remarks] } : prev
      );
      setRemarkText('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save remark.');
    } finally {
      setSavingRemark(false);
    }
  }

  async function openAttemptReport(attemptId: number) {
    try {
      const res = await apiRequest<{ report: DetailedResultReport }>(
        `/api/teacher/results/${attemptId}`
      );
      setDetailReport(res.report);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to inspect examination attempt.');
    }
  }

  return (
    <PortalShell
      user={user}
      portalLabel="Teacher Portal"
      navItems={TEACHER_NAV}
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

      {/* TEACHER DASHBOARD */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          {loading || !dashData ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Total Assigned Students
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white">
                    {dashData.stats.totalAssignedStudents}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Department: {user.department || 'Faculty'}
                  </div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Tests Completed
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-[#2196F3]">
                    {dashData.stats.testsCompleted}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Across your assigned students
                  </div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Average Student Performance
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-emerald-600 dark:text-emerald-400">
                    {dashData.stats.avgPerformance}%
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Assigned roster mean score
                  </div>
                </div>
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-500">
                    Students Requiring Improvement
                  </div>
                  <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-red-600 dark:text-red-400">
                    {dashData.stats.requiringImprovementCount}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Average score below 65%
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Subject Performance Chart */}
                <section className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <h2 className="text-base font-bold text-[#172B4D] dark:text-white mb-1">
                    Assigned Students Subject Performance
                  </h2>
                  <p className="text-xs text-slate-500 mb-4">
                    Average score percentage by subject for your roster
                  </p>
                  <div className="h-64">
                    {dashData.subjectPerformance.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-slate-500">
                        No examination attempts yet.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={dashData.subjectPerformance}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                          <XAxis dataKey="subjectName" tick={{ fontSize: 11 }} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Bar
                            dataKey="avgPercentage"
                            name="Avg Score %"
                            fill={branding.theme.primaryColor}
                            radius={[6, 6, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </section>

                {/* Students Requiring Improvement */}
                <section className="lg:col-span-5 p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="flex items-center gap-2 mb-3">
                    <AlertCircle className="w-4 h-4 text-red-600" />
                    <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                      Students Requiring Attention
                    </h2>
                  </div>
                  {dashData.studentsRequiringImprovement.length === 0 ? (
                    <p className="text-sm text-emerald-700 dark:text-emerald-400 py-6">
                      All tested students in your roster are scoring 65% or above.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {dashData.studentsRequiringImprovement.map((s: any) => (
                        <div
                          key={s.id}
                          className="p-3.5 rounded-lg bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900 flex items-center justify-between gap-3"
                        >
                          <div>
                            <div className="text-sm font-semibold text-[#172B4D] dark:text-white">
                              {s.fullName}
                            </div>
                            <div className="text-xs font-mono-tabular text-slate-500">
                              {s.studentCode} · {s.course} · Avg {s.avgPercentage}%
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openStudentProfile(s.id)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                          >
                            Review
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Assigned Subjects Quick Overview (Section 13.F) */}
              {Array.isArray(dashData.assignedSubjects) &&
                dashData.assignedSubjects.length > 0 && (
                  <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                          Assigned Subjects ({dashData.assignedSubjects.length})
                        </h2>
                        <p className="text-xs text-slate-500">
                          Monitor student performance across subjects assigned to you
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => nav.navigateTo('subjects')}
                        className="text-xs font-semibold text-[#2196F3] hover:underline whitespace-nowrap"
                      >
                        Open Subject Overview
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {(dashData.assignedSubjects as TeacherSubjectSummary[])
                        .slice(0, 6)
                        .map((sub) => (
                          <div
                            key={sub.id}
                            className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 flex flex-col justify-between gap-3"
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
                                  {sub.code} · {sub.course}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
                              <span className="text-slate-500 font-mono-tabular">
                                {sub.completedAttempts} attempt{sub.completedAttempts === 1 ? '' : 's'} · {sub.questionCount} Qs
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setSubjectFilter(String(sub.id));
                                  nav.navigateTo('results');
                                }}
                                className="font-semibold text-[#2196F3] hover:underline"
                              >
                                {sub.completedAttempts > 0 ? `${sub.avgPercentage}% avg` : 'View'}
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  </section>
                )}

              {/* Recent Test Results */}
              <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                    Recent Test Results (Assigned Students)
                  </h2>
                  <button
                    type="button"
                    onClick={() => nav.navigateTo('results')}
                    className="text-xs font-semibold text-[#2196F3] hover:underline"
                  >
                    View All Analysis
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500">
                        <th className="py-2.5 pr-3 font-semibold">Student</th>
                        <th className="py-2.5 px-3 font-semibold">Examination</th>
                        <th className="py-2.5 px-3 font-semibold text-right">C / W / S</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Score</th>
                        <th className="py-2.5 pl-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
                      {dashData.recentResults.map((r: any) => (
                        <tr key={r.attemptId}>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-[#172B4D] dark:text-white">
                              {r.studentName}
                            </div>
                            <div className="text-xs font-mono-tabular text-slate-500">
                              {r.studentCode}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-xs">
                            <div className="font-medium">{r.examTitle}</div>
                            <div className="text-slate-400">{r.subjectName}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular text-xs font-semibold">
                            <span className="text-emerald-600">{r.correctCount}</span> /{' '}
                            <span className="text-red-600">{r.incorrectCount}</span> /{' '}
                            <span className="text-slate-500">{r.skippedCount}</span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular font-bold text-[#2196F3]">
                            {r.percentage}%
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <button
                              type="button"
                              onClick={() => openAttemptReport(r.attemptId)}
                              className="text-xs font-semibold text-[#2196F3] hover:underline"
                            >
                              Analyze Answers
                            </button>
                          </td>
                        </tr>
                      ))}
                      {dashData.recentResults.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-sm text-slate-500">
                            No recent test submissions from your assigned students.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* MY SUBJECTS TAB (Section 13.F) */}
      {activeTab === 'subjects' && (
        <div className="space-y-6">
          {loading || !dashData ? (
            <div className="h-48 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 animate-pulse" />
          ) : (
            <>
              <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                    My Assigned Subjects ({(dashData.assignedSubjects || []).length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Track student examination scores, accuracy, and question banks across every subject assigned to you.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => nav.navigateTo('results')}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                >
                  Full Result Analysis
                </button>
              </div>

              {(dashData.assignedSubjects || []).length === 0 ? (
                <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 text-center text-sm text-slate-500">
                  No subjects have been assigned to your account yet. Contact the institute administrator.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {(dashData.assignedSubjects as TeacherSubjectSummary[]).map((sub) => (
                    <article
                      key={sub.id}
                      className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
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
                              {sub.course} · {sub.isDirectlyAssigned ? 'Assigned Subject' : 'Student Activity'}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            sub.status === 'active'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-600'
                          }`}
                        >
                          {sub.status.charAt(0).toUpperCase() + sub.status.slice(1)}
                        </span>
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
                            {sub.completedAttempts}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                          <div className="text-[11px] text-slate-500">Avg Score</div>
                          <div className="text-sm font-bold font-mono-tabular text-[#2196F3]">
                            {sub.completedAttempts > 0 ? `${sub.avgPercentage}%` : '—'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                          <div className="text-[11px] text-slate-500">Accuracy</div>
                          <div className="text-sm font-bold font-mono-tabular text-emerald-600">
                            {sub.completedAttempts > 0 ? `${sub.avgAccuracy}%` : '—'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                          <div className="text-[11px] text-slate-500">Question Bank</div>
                          <div className="text-sm font-bold font-mono-tabular text-[#172B4D] dark:text-white">
                            {sub.questionCount} Qs
                          </div>
                        </div>
                      </div>

                      <div className="flex justify-end pt-2 border-t border-[#EEF5FD] dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => {
                            setSubjectFilter(String(sub.id));
                            nav.navigateTo('results');
                          }}
                          className="text-xs font-semibold text-[#2196F3] hover:underline"
                        >
                          Monitor Student Results in {sub.name} →
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* MY STUDENTS TAB */}
      {activeTab === 'students' && (
        <div className="space-y-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                My Assigned Students ({students.length})
              </h2>
              <p className="text-xs text-slate-500">
                You only see students officially assigned to you by the Administrator.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadStudents();
              }}
              className="flex items-center gap-2"
            >
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Search assigned students..."
                  className="pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#2196F3] rounded-lg"
              >
                Search
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {students.map((stu) => (
              <div
                key={stu.id}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="text-xs font-mono-tabular text-slate-500">
                    {stu.studentCode} · {stu.course}
                  </div>
                  <h3 className="text-base font-bold text-[#172B4D] dark:text-white mt-0.5">
                    {stu.fullName}
                  </h3>
                  <div className="text-xs text-slate-500 mt-1">
                    {stu.email || 'No email'} · {stu.mobile || 'No mobile'}
                  </div>

                  <div className="mt-4 pt-3 border-t border-[#EEF5FD] dark:border-slate-800 grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-slate-500">Tests Completed</div>
                      <div className="font-mono-tabular text-base font-bold mt-0.5">
                        {stu.testsCompleted}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Average Score</div>
                      <div
                        className={`font-mono-tabular text-base font-bold mt-0.5 ${
                          stu.testsCompleted === 0
                            ? 'text-slate-400'
                            : stu.avgPercentage >= 65
                            ? 'text-emerald-600'
                            : 'text-red-600'
                        }`}
                      >
                        {stu.testsCompleted > 0 ? `${stu.avgPercentage}%` : '—'}
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openStudentProfile(stu.id)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Open Profile, Charts & Remarks
                </button>
              </div>
            ))}
            {!loading && students.length === 0 && (
              <div className="col-span-full p-10 text-center rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 text-sm text-slate-500">
                No students are currently assigned to your account.
              </div>
            )}
          </div>
        </div>
      )}

      {/* STUDENT RESULT ANALYSIS TAB */}
      {activeTab === 'results' && (
        <div className="space-y-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadResults();
              }}
              className="flex flex-wrap items-center gap-2.5 flex-1"
            >
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={resultSearch}
                  onChange={(e) => setResultSearch(e.target.value)}
                  placeholder="Student name, ID, or exam..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">All Subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-semibold bg-[#F3F8FF] dark:bg-slate-800 rounded-lg"
              >
                Filter
              </button>
            </form>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={results.length === 0}
                onClick={() =>
                  exportResultsToExcel(results, 'Teacher_Student_Results.xlsx', branding)
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#F3F8FF] dark:bg-slate-800 border border-[#CBDDF5] dark:border-slate-700 rounded-lg disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Excel
              </button>
              <button
                type="button"
                disabled={results.length === 0}
                onClick={() =>
                  exportResultsToPdf(results, `Faculty Report — ${user.fullName}`, branding)
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2196F3] rounded-lg disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                PDF
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-3 px-4 font-semibold">Student</th>
                    <th className="py-3 px-4 font-semibold">Examination</th>
                    <th className="py-3 px-4 font-semibold text-right">C / W / S</th>
                    <th className="py-3 px-4 font-semibold text-right">Marks</th>
                    <th className="py-3 px-4 font-semibold text-right">%</th>
                    <th className="py-3 px-4 font-semibold text-right">Time</th>
                    <th className="py-3 px-4 font-semibold text-right">Analysis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
                  {results.map((r) => (
                    <tr key={r.attemptId} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#172B4D] dark:text-white">
                          {r.studentName}
                        </div>
                        <div className="text-xs font-mono-tabular text-slate-500">
                          {r.studentCode}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-medium">{r.examTitle}</div>
                        <div className="text-slate-400">{r.subjectName}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold">
                        <span className="text-emerald-600">{r.correctCount}</span> /{' '}
                        <span className="text-red-600">{r.incorrectCount}</span> /{' '}
                        <span className="text-slate-500">{r.skippedCount}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs">
                        {r.marksObtained}/{r.totalMarks}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-bold text-[#2196F3]">
                        {r.percentage}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-xs text-slate-500">
                        {formatDuration(r.timeTakenSeconds)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openAttemptReport(r.attemptId)}
                          className="px-3 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 rounded-lg"
                        >
                          Question Analysis
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && results.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        No results found for your assigned students.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* INDIVIDUAL ASSIGNED STUDENT PROFILE & REMARKS MODAL */}
      {selectedStudent && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-4 sm:p-6 flex justify-center items-start">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="teacher-student-profile-title"
            className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl my-4 overflow-hidden"
          >
            {/* Top-Left Back & Breadcrumb Bar */}
            <div className="px-4 sm:px-6 py-3 border-b border-[#EEF5FD] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-900/70 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseStudentProfile}
                  aria-label="Go back from student profile"
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <nav aria-label="Student profile breadcrumb" className="min-w-0 overflow-x-auto">
                  <ol className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                    <li className="text-slate-500 dark:text-slate-400">Dashboard</li>
                    <li className="inline-flex items-center gap-1.5">
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      <span className="text-slate-500 dark:text-slate-400">
                        {activeTab === 'students' ? 'My Students' : 'Student Roster'}
                      </span>
                    </li>
                    <li className="inline-flex items-center gap-1.5">
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      <span className="font-semibold text-[#172B4D] dark:text-white">
                        {selectedStudent.profile.fullName}
                      </span>
                    </li>
                  </ol>
                </nav>
              </div>
              <button
                type="button"
                onClick={requestCloseStudentProfile}
                aria-label="Close student profile"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 sm:px-6 py-4 border-b border-[#E6F0FC] dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <div className="text-xs font-mono-tabular text-slate-500">
                  {selectedStudent.profile.studentCode} · {selectedStudent.profile.course}
                </div>
                <h2
                  id="teacher-student-profile-title"
                  className="text-xl font-bold text-[#172B4D] dark:text-white mt-0.5"
                >
                  {selectedStudent.profile.fullName}
                </h2>
              </div>
            </div>

            <div className="p-6 space-y-6 max-h-[78vh] overflow-y-auto">
              {/* Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="p-4 rounded-xl border border-[#DCE8F8] dark:border-slate-800">
                  <h3 className="text-sm font-bold mb-3">
                    Previous Test Scores & Improvement Trend
                  </h3>
                  <div className="h-52">
                    {selectedStudent.scoreTrend.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-xs text-slate-500">
                        No completed exams yet.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={selectedStudent.scoreTrend}>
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
                </div>

                <div className="p-4 rounded-xl border border-[#DCE8F8] dark:border-slate-800">
                  <h3 className="text-sm font-bold mb-3">Subject-Wise Accuracy</h3>
                  <div className="h-52">
                    {selectedStudent.subjectPerformance.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-xs text-slate-500">
                        No subject data yet.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={selectedStudent.subjectPerformance}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                          <XAxis dataKey="subjectName" tick={{ fontSize: 10 }} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Bar
                            dataKey="avgAccuracy"
                            name="Accuracy %"
                            fill="#64B5F6"
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>
              </div>

              {/* Weak Topics */}
              <div>
                <h3 className="text-sm font-bold mb-2">
                  Weak Topics Requiring Revision (&lt; 65% Accuracy)
                </h3>
                {selectedStudent.weakTopics.length === 0 ? (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    No weak topics identified yet across attempted exams.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {selectedStudent.weakTopics.map((wt: any) => (
                      <div
                        key={`${wt.subjectName}-${wt.topic}`}
                        className="p-3 rounded-lg bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900 text-xs"
                      >
                        <div className="font-semibold text-[#172B4D] dark:text-white">
                          {wt.topic}
                        </div>
                        <div className="text-slate-500">{wt.subjectName}</div>
                        <div className="font-mono-tabular font-bold text-red-600 mt-1">
                          {wt.accuracy}% accuracy ({wt.correct}/{wt.total} correct)
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Examination History */}
              <div>
                <h3 className="text-sm font-bold mb-2">Examination History</h3>
                <div className="border border-[#DCE8F8] dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FBFF] dark:bg-slate-800/60 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Examination</th>
                        <th className="py-2.5 px-3 font-semibold text-right">C / W / S</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Score</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800">
                      {selectedStudent.history.map((h: any) => (
                        <tr key={h.attemptId}>
                          <td className="py-2.5 px-3 font-medium">{h.examTitle}</td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular">
                            <span className="text-emerald-600">{h.correctCount}</span> /{' '}
                            <span className="text-red-600">{h.incorrectCount}</span> /{' '}
                            <span className="text-slate-500">{h.skippedCount}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-[#2196F3]">
                            {h.marksObtained}/{h.totalMarks} ({h.percentage}%)
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => openAttemptReport(h.attemptId)}
                              className="text-[#2196F3] font-semibold hover:underline"
                            >
                              Question Breakdown
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Private Academic Remarks */}
              <div className="pt-2 border-t border-[#E6F0FC] dark:border-slate-800 space-y-3">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <MessageSquarePlus className="w-4 h-4 text-[#2196F3]" />
                  Private Academic Remarks
                </h3>
                <form onSubmit={handleAddRemark} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={remarkText}
                    onChange={(e) => setRemarkText(e.target.value)}
                    placeholder="Add private academic observation or coaching note for this student..."
                    aria-label="Private academic remark"
                    className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    disabled={savingRemark}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                  >
                    {savingRemark ? 'Saving...' : 'Add Remark'}
                  </button>
                </form>

                <div className="space-y-2">
                  {selectedStudent.remarks.map((r: any) => (
                    <div
                      key={r.id}
                      className="p-3.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800 text-xs"
                    >
                      <div className="font-semibold text-[#172B4D] dark:text-white">
                        {r.teacherName} · {new Date(r.createdAt).toLocaleString()}
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 mt-1">{r.remark}</p>
                    </div>
                  ))}
                  {selectedStudent.remarks.length === 0 && (
                    <p className="text-xs text-slate-500">
                      No remarks added yet for this student.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {detailReport && (
        <ResultDetailModal
          report={detailReport}
          onClose={() => setDetailReport(null)}
          breadcrumbTrail={
            selectedStudent
              ? ['Dashboard', 'My Students', selectedStudent.profile.fullName, 'Question Breakdown']
              : ['Dashboard', 'Student Result Analysis', detailReport.studentName]
          }
        />
      )}
    </PortalShell>
  );
}
