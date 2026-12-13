import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Eye,
  Lock,
  RefreshCw,
  Search,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  DetailedResultReport,
  ExamAttendanceReportResponse,
  StudentAttendanceStatus,
} from '../../types';
import { ResultDetailModal } from '../ResultDetailModal';
import { formatDuration } from '../../utils/examEngine';

interface ExamAttendanceModalProps {
  examId: number;
  examTitle?: string;
  onClose: () => void;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusMeta(status: StudentAttendanceStatus) {
  switch (status) {
    case 'completed':
      return {
        label: 'Completed',
        className: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'in_progress':
      return {
        label: 'In Progress',
        className: 'text-[#1565C0] dark:text-[#64B5F6]',
      };
    case 'absent':
      return {
        label: 'ABSENT · Locked',
        className: 'text-red-700 dark:text-red-400',
      };
    default:
      return {
        label: 'Yet to Attend',
        className: 'text-amber-700 dark:text-amber-400',
      };
  }
}

export function ExamAttendanceModal({
  examId,
  examTitle,
  onClose,
}: ExamAttendanceModalProps) {
  const [report, setReport] = useState<ExamAttendanceReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | StudentAttendanceStatus>('all');
  const [detailReport, setDetailReport] = useState<DetailedResultReport | null>(null);
  const [loadingResultId, setLoadingResultId] = useState<number | null>(null);

  async function loadReport() {
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<ExamAttendanceReportResponse>(
        `/api/admin/exams/${examId}/attendance`
      );
      setReport(data);
    } catch (err: any) {
      setError(err?.message || 'Failed to load test attendance report.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReport();
  }, [examId]);

  async function handleViewStudentResult(attemptId: number) {
    setLoadingResultId(attemptId);
    setError('');
    try {
      const res = await apiRequest<{ report: DetailedResultReport }>(
        `/api/admin/results/${attemptId}`
      );
      setDetailReport(res.report);
    } catch (err: any) {
      setError(err?.message || 'Could not load student result report.');
    } finally {
      setLoadingResultId(null);
    }
  }

  const filteredStudents = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    return report.students.filter((stu) => {
      if (statusFilter !== 'all' && stu.attendanceStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        stu.studentName.toLowerCase().includes(q) ||
        stu.studentCode.toLowerCase().includes(q) ||
        stu.course.toLowerCase().includes(q) ||
        (stu.teacherName || '').toLowerCase().includes(q)
      );
    });
  }, [report, search, statusFilter]);

  return (
    <>
      <div className="fixed inset-0 z-50 bg-[#172B4D]/60 overflow-y-auto p-4 sm:p-6 flex justify-center items-start">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="attendance-modal-heading"
          className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 my-4 space-y-5"
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E6F0FC] dark:border-slate-800">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back to examinations"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" />
                Back
              </button>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Examinations → Live Attendance &amp; Performance Report
                </div>
                <h2
                  id="attendance-modal-heading"
                  className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate"
                >
                  {report?.exam.title || examTitle || 'Test Attendance Report'}
                </h2>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={loadReport}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 hover:bg-[#D9ECFF] rounded-lg"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close attendance report"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {loading && !report ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Loading server-verified attendance records...
            </div>
          ) : report ? (
            <>
              {/* Schedule Metadata Bar */}
              <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Subject &amp; Status</div>
                  <div className="font-bold text-[#172B4D] dark:text-white mt-0.5">
                    {report.exam.subjectName}
                  </div>
                  <div className="text-[11px] font-semibold text-[#2196F3] mt-0.5">
                    Status: {report.exam.computedStatus || 'Published'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Scheduled Start Time</div>
                  <div className="font-mono-tabular font-semibold text-[#172B4D] dark:text-white mt-0.5">
                    {formatDateTime(report.exam.startDate)}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                    Duration: {report.exam.durationMinutes} min
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">
                    Entry Cutoff ({report.exam.entryWindowMinutes || 10} min)
                  </div>
                  <div className="font-mono-tabular font-semibold text-red-700 dark:text-red-400 mt-0.5">
                    {report.exam.enforceEntryWindow === false
                      ? 'Open window'
                      : formatDateTime(report.exam.entryDeadline)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Auto-absent after cutoff · New users unlock Day 1
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Scheduled End &amp; Server Clock</div>
                  <div className="font-mono-tabular font-semibold text-[#172B4D] dark:text-white mt-0.5">
                    {formatDateTime(report.exam.endDate)}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    Server: {formatDateTime(report.serverTimeIso)}
                  </div>
                </div>
              </div>

              {/* Attendance Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500">Total Assigned</div>
                  <div className="text-xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white mt-1">
                    {report.summary.totalAssigned}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500">Attempted</div>
                  <div className="text-xl font-extrabold font-mono-tabular text-[#2196F3] mt-1">
                    {report.summary.attemptedCount}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500">Completed</div>
                  <div className="text-xl font-extrabold font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-1">
                    {report.summary.completedCount}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/50">
                  <div className="text-[11px] font-semibold text-red-700 dark:text-red-400">
                    Marked Absent
                  </div>
                  <div className="text-xl font-extrabold font-mono-tabular text-red-600 dark:text-red-400 mt-1">
                    {report.summary.absentCount}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500">Yet to Attend</div>
                  <div className="text-xl font-extrabold font-mono-tabular text-amber-600 dark:text-amber-400 mt-1">
                    {report.summary.yetToAttendCount}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500">Avg Score</div>
                  <div className="text-xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white mt-1">
                    {report.summary.completedCount > 0 ? `${report.summary.avgPercentage}%` : '—'}
                  </div>
                </div>
              </div>

              {/* Search & Status Filter */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search student name, ID, course..."
                    aria-label="Search assigned students"
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      ['all', `All (${report.students.length})`],
                      ['completed', `Completed (${report.summary.completedCount})`],
                      ['in_progress', `In Progress (${report.summary.inProgressCount})`],
                      ['absent', `Absent (${report.summary.absentCount})`],
                      ['yet_to_attend', `Yet to Attend (${report.summary.yetToAttendCount})`],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setStatusFilter(val)}
                      className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                        statusFilter === val
                          ? 'bg-[#2196F3] text-white'
                          : 'bg-[#F3F8FF] dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-[#E1EFFD]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Student Attendance Table */}
              <div className="rounded-xl border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full text-xs text-left">
                    <thead className="sticky top-0 bg-[#F8FBFF] dark:bg-slate-800 border-b border-[#E6F0FC] dark:border-slate-700 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Student</th>
                        <th className="py-3 px-4 font-semibold">Course / Mentor</th>
                        <th className="py-3 px-4 font-semibold">Attendance Status</th>
                        <th className="py-3 px-4 font-semibold">Joined / Marked At</th>
                        <th className="py-3 px-4 font-semibold text-right">Score</th>
                        <th className="py-3 px-4 font-semibold text-right">Performance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800">
                      {filteredStudents.map((stu) => {
                        const meta = statusMeta(stu.attendanceStatus);
                        return (
                          <tr
                            key={stu.studentId}
                            className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40"
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[#172B4D] dark:text-white">
                                {stu.studentName}
                              </div>
                              <div className="font-mono-tabular text-[11px] text-slate-500">
                                {stu.studentCode}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                              <div>{stu.course}</div>
                              <div className="text-[11px] text-slate-400">
                                {stu.teacherName || 'Unassigned'}
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <div className={`font-bold inline-flex items-center gap-1.5 ${meta.className}`}>
                                {stu.attendanceStatus === 'absent' && <Lock className="w-3.5 h-3.5" />}
                                {stu.attendanceStatus === 'completed' && <UserCheck className="w-3.5 h-3.5" />}
                                {stu.attendanceStatus === 'yet_to_attend' && <Users className="w-3.5 h-3.5" />}
                                {meta.label}
                              </div>
                              {stu.attendanceStatus === 'absent' && stu.lockReason && (
                                <div className="text-[11px] text-red-600/80 dark:text-red-400/80 mt-0.5 max-w-xs">
                                  {stu.lockReason}
                                </div>
                              )}
                              {stu.attendanceStatus === 'yet_to_attend' &&
                                stu.isNewUserDayOneUnlock && (
                                  <div className="text-[11px] font-medium text-[#1565C0] dark:text-[#64B5F6] mt-0.5 max-w-xs">
                                    Day 1 New-User Unlock · Locks Day 2 (
                                    {formatDateTime(stu.dayOneUnlockDeadlineIso)})
                                  </div>
                                )}
                            </td>
                            <td className="py-3 px-4 font-mono-tabular text-slate-500 dark:text-slate-400">
                              {stu.attendanceStatus === 'absent'
                                ? formatDateTime(stu.markedAbsentAt)
                                : formatDateTime(stu.joinedAt)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular">
                              {stu.percentage !== null ? (
                                <div>
                                  <div className="font-bold text-[#172B4D] dark:text-white">
                                    {stu.percentage}%
                                  </div>
                                  <div className="text-[11px] text-slate-400">
                                    {stu.marksObtained}/{stu.totalMarks} ·{' '}
                                    {formatDuration(stu.timeTakenSeconds || 0)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {stu.attemptId && stu.attendanceStatus === 'completed' ? (
                                <button
                                  type="button"
                                  disabled={loadingResultId === stu.attemptId}
                                  onClick={() => handleViewStudentResult(stu.attemptId!)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 hover:bg-[#D9ECFF] rounded-lg whitespace-nowrap"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  {loadingResultId === stu.attemptId ? 'Loading...' : 'View Result'}
                                </button>
                              ) : stu.attendanceStatus === 'absent' ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
                                  <UserX className="w-3.5 h-3.5" />
                                  Access Locked
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400">
                                  {stu.attendanceStatus === 'in_progress'
                                    ? 'Attempting...'
                                    : 'Pending'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredStudents.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-slate-500">
                            No students match the selected attendance filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {detailReport && (
        <ResultDetailModal
          report={detailReport}
          onClose={() => setDetailReport(null)}
          showExportButtons={true}
          breadcrumbTrail={[
            'Dashboard',
            'Examinations',
            report?.exam.title || 'Attendance',
            detailReport.studentName,
          ]}
        />
      )}
    </>
  );
}
