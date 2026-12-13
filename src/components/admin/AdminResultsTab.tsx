import React, { useEffect, useState } from 'react';
import {
  Search,
  Download,
  FileSpreadsheet,
  Eye,
  RotateCcw,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  DetailedResultReport,
  ExaminationRecord,
  ResultSummary,
  Subject,
  TeacherRecord,
} from '../../types';
import { formatDuration } from '../../utils/examEngine';
import {
  exportResultsToExcel,
  exportResultsToPdf,
} from '../../utils/exportReports';
import { ResultDetailModal } from '../ResultDetailModal';
import { useBranding } from '../../context/BrandingContext';
import type { AdminTabNavigationProps } from './AdminPortal';

export function AdminResultsTab({
  onSubViewChange,
  can,
}: AdminTabNavigationProps = {}) {
  const { branding } = useBranding();
  const [results, setResults] = useState<ResultSummary[]>([]);
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters required by prompt: Student Name, Student ID, Teacher, Exam, Date, Subject
  const [studentName, setStudentName] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [examId, setExamId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [detailReport, setDetailReport] = useState<DetailedResultReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  useEffect(() => {
    if (detailReport) {
      onSubViewChange?.({
        trail: ['Detailed Report', detailReport.studentName],
        onClose: () => setDetailReport(null),
      });
    } else {
      onSubViewChange?.(null);
    }
    return () => {
      onSubViewChange?.(null);
    };
  }, [detailReport, onSubViewChange]);

  const [error, setError] = useState('');

  async function loadMetaAndResults() {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (studentName.trim()) qs.set('studentName', studentName.trim());
      if (studentCode.trim()) qs.set('studentCode', studentCode.trim());
      if (teacherId) qs.set('teacherId', teacherId);
      if (examId) qs.set('examId', examId);
      if (subjectId) qs.set('subjectId', subjectId);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);

      const [rRes, tRes, eRes, sRes] = await Promise.all([
        apiRequest<{ results: ResultSummary[] }>(
          `/api/admin/results?${qs.toString()}`
        ),
        !can || can('teachers', 'view')
          ? apiRequest<{ teachers: TeacherRecord[] }>('/api/admin/teachers').catch(() => ({
              teachers: [],
            }))
          : Promise.resolve({ teachers: [] }),
        !can || can('tests', 'view') || can('test_scheduling', 'view')
          ? apiRequest<{ exams: ExaminationRecord[] }>('/api/admin/exams').catch(() => ({
              exams: [],
            }))
          : Promise.resolve({ exams: [] }),
        !can || can('subjects', 'view')
          ? apiRequest<{ subjects: Subject[] }>('/api/admin/subjects').catch(() => ({
              subjects: [],
            }))
          : Promise.resolve({ subjects: [] }),
      ]);
      setResults(rRes.results);
      setTeachers(tRes.teachers);
      setExams(eRes.exams);
      setSubjects(sRes.subjects);
    } catch (err: any) {
      setError(err?.message || 'Failed to load examination results.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMetaAndResults();
  }, [teacherId, examId, subjectId, dateFrom, dateTo]);

  async function handleInspect(attemptId: number) {
    setLoadingReport(true);
    setError('');
    try {
      const res = await apiRequest<{ report: DetailedResultReport }>(
        `/api/admin/results/${attemptId}`
      );
      setDetailReport(res.report);
    } catch (err: any) {
      setError(err?.message || 'Failed to load detailed result report.');
    } finally {
      setLoadingReport(false);
    }
  }

  function resetFilters() {
    setStudentName('');
    setStudentCode('');
    setTeacherId('');
    setExamId('');
    setSubjectId('');
    setDateFrom('');
    setDateTo('');
  }

  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}
      {/* Filters & Export Toolbar */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
              Student Performance Monitoring ({results.length} Records)
            </h2>
            <p className="text-xs text-slate-500">
              Filter by student, teacher, examination, subject, or date range and inspect question-wise answers.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={results.length === 0}
              onClick={() => exportResultsToExcel(results, undefined, branding)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] border border-[#CBDDF5] dark:border-slate-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              Export Excel
            </button>
            <button
              type="button"
              disabled={results.length === 0}
              onClick={() => exportResultsToPdf(results, undefined, branding)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Export PDF
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadMetaAndResults();
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
        >
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              placeholder="Student Name"
              aria-label="Filter by student name"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <input
            type="text"
            value={studentCode}
            onChange={(e) => setStudentCode(e.target.value)}
            placeholder="Student ID (e.g. SSC-2026-001)"
            aria-label="Filter by student ID"
            className="px-3 py-2 text-xs font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <select
            value={teacherId}
            onChange={(e) => setTeacherId(e.target.value)}
            aria-label="Filter by teacher"
            className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">All Assigned Teachers</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.fullName}
              </option>
            ))}
          </select>
          <select
            value={examId}
            onChange={(e) => setExamId(e.target.value)}
            aria-label="Filter by examination"
            className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">All Examinations</option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>

          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            aria-label="Filter by subject"
            className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">All Subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Date from"
            className="px-3 py-2 text-xs font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Date to"
            className="px-3 py-2 text-xs font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 py-2 px-3 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
            >
              Apply Filters
            </button>
            <button
              type="button"
              onClick={resetFilters}
              aria-label="Reset filters"
              className="p-2 rounded-lg border border-[#CBDDF5] dark:border-slate-700 hover:bg-[#F3F8FF]"
            >
              <RotateCcw className="w-4 h-4 text-slate-500" />
            </button>
          </div>
        </form>
      </div>

      {/* Results Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">Student</th>
                <th className="py-3 px-4 font-semibold">Examination & Subject</th>
                <th className="py-3 px-4 font-semibold">Teacher</th>
                <th className="py-3 px-4 font-semibold text-right">C / W / S</th>
                <th className="py-3 px-4 font-semibold text-right">Marks</th>
                <th className="py-3 px-4 font-semibold text-right">% / Acc.</th>
                <th className="py-3 px-4 font-semibold text-right">Time</th>
                <th className="py-3 px-4 font-semibold text-right">Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Loading performance records...
                  </td>
                </tr>
              ) : results.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No examination results match the selected filters.
                  </td>
                </tr>
              ) : (
                results.map((r) => (
                  <tr key={r.attemptId} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#172B4D] dark:text-white">
                        {r.studentName}
                      </div>
                      <div className="text-xs font-mono-tabular text-slate-500">
                        {r.studentCode} · {r.course}
                      </div>
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <div className="font-medium text-xs text-[#172B4D] dark:text-white">
                        {r.examTitle}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {r.subjectName} · {r.submittedAt.slice(0, 10)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {r.teacherName || 'Unassigned'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold">
                      <span className="text-emerald-600">{r.correctCount}</span> /{' '}
                      <span className="text-red-600">{r.incorrectCount}</span> /{' '}
                      <span className="text-slate-500">{r.skippedCount}</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold">
                      {r.marksObtained}/{r.totalMarks}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      <div
                        className={`text-sm font-bold ${
                          r.percentage >= 75
                            ? 'text-emerald-600'
                            : r.percentage >= 50
                            ? 'text-[#2196F3]'
                            : 'text-red-600'
                        }`}
                      >
                        {r.percentage}%
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Acc {r.accuracy}%
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs text-slate-500">
                      {formatDuration(r.timeTakenSeconds)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={loadingReport}
                        onClick={() => handleInspect(r.attemptId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 hover:bg-[#D8ECFE] rounded-lg whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {detailReport && (
        <ResultDetailModal
          report={detailReport}
          onClose={() => setDetailReport(null)}
          breadcrumbTrail={[
            'Dashboard',
            'Performance Reports',
            `${detailReport.studentName} (${detailReport.examTitle})`,
          ]}
        />
      )}
    </div>
  );
}
