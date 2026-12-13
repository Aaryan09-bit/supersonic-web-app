import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  MinusCircle,
  Download,
  FileSpreadsheet,
  X,
  Clock,
  TrendingUp,
  AlertTriangle,
  BookOpen,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
  CartesianGrid,
} from 'recharts';
import type { DetailedResultReport } from '../types';
import { useBranding } from '../context/BrandingContext';
import { BrandLogo } from './BrandLogo';
import { SafeHtmlContent } from './SafeHtmlContent';
import { formatDuration } from '../utils/examEngine';
import {
  buildAnswerReviewFeedback,
  computeAttemptInsights,
} from '../utils/examAnalytics';
import {
  exportDetailedReportToExcel,
  exportDetailedReportToPdf,
} from '../utils/exportReports';

interface ResultDetailModalProps {
  report: DetailedResultReport;
  onClose: () => void;
  showExportButtons?: boolean;
  breadcrumbTrail?: string[];
}

export function ResultDetailModal({
  report,
  onClose,
  showExportButtons = true,
  breadcrumbTrail = ['Dashboard', 'Results', 'Answer Review & Analytics'],
}: ResultDetailModalProps) {
  const { branding } = useBranding();
  const [statusFilter, setStatusFilter] = useState<'all' | 'correct' | 'incorrect' | 'skipped'>('all');

  const computedInsights = useMemo(() => {
    if (
      report.weakTopics &&
      report.improvementSuggestions &&
      report.improvementSuggestions.length > 0
    ) {
      return {
        weakTopics: report.weakTopics,
        strongTopics: report.strongTopics || [],
        subjectBreakdown: report.subjectBreakdown || [],
        improvementSuggestions: report.improvementSuggestions,
      };
    }
    return computeAttemptInsights(report.questions, {
      percentage: report.percentage,
      accuracy: report.accuracy,
      skippedCount: report.skippedCount,
      totalQuestions: report.totalQuestions,
      timeTakenSeconds: report.timeTakenSeconds,
      durationMinutes: report.durationMinutes,
    });
  }, [report]);

  const chartData = useMemo(
    () => [
      { name: 'Correct', count: report.correctCount, fill: '#10B981' },
      { name: 'Incorrect', count: report.incorrectCount, fill: '#EF4444' },
      { name: 'Unattempted', count: report.skippedCount, fill: '#64748B' },
    ],
    [report.correctCount, report.incorrectCount, report.skippedCount]
  );

  const filteredQuestions = useMemo(() => {
    if (statusFilter === 'all') return report.questions;
    return report.questions.filter((q) => q.status === statusFilter);
  }, [report.questions, statusFilter]);

  return (
    <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-3 sm:p-6 flex justify-center items-start">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="result-detail-heading"
        data-testid="result-detail-modal"
        className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl my-4 overflow-hidden"
      >
        {/* Top-Left Back & Breadcrumb Bar */}
        <div className="px-4 sm:px-6 py-3 border-b border-[#EEF5FD] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Go back from detailed report"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
              Back
            </button>
            <nav aria-label="Report breadcrumb" className="min-w-0 overflow-x-auto">
              <ol className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                {breadcrumbTrail.map((label, idx) => (
                  <li key={`${idx}-${label}`} className="inline-flex items-center gap-1.5">
                    {idx > 0 && (
                      <ChevronRight
                        className="w-3.5 h-3.5 text-slate-400 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={
                        idx === breadcrumbTrail.length - 1
                          ? 'font-semibold text-[#172B4D] dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {label}
                    </span>
                  </li>
                ))}
              </ol>
            </nav>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close detailed report"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Header */}
        <div className="px-4 sm:px-6 py-5 border-b border-[#E6F0FC] dark:border-slate-800 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <BrandLogo variant="compact" className="mt-0.5" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[#2196F3] truncate">
                {branding.application.instituteName}
              </div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {report.studentCode} · {report.course} · Assigned Teacher:{' '}
                {report.teacherName || 'Unassigned'}
              </div>
              <h2
                id="result-detail-heading"
                className="text-lg sm:text-xl font-bold text-[#172B4D] dark:text-white mt-0.5"
              >
                {report.studentName} — {report.examTitle}
              </h2>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>Subject: {report.subjectName}</span>
                <span>·</span>
                <span>Submitted: {new Date(report.submittedAt).toLocaleString()}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 font-mono-tabular">
                  <Clock className="w-3.5 h-3.5" />
                  {formatDuration(report.timeTakenSeconds)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {showExportButtons && (
              <>
                <button
                  type="button"
                  onClick={() => exportDetailedReportToExcel(report, branding)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 border border-[#CBDDF5] dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => exportDetailedReportToPdf(report, branding)}
                  data-testid="download-result-pdf"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF Report
                </button>
              </>
            )}
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#E6F0FC] dark:divide-slate-800 bg-[#F8FBFF] dark:bg-slate-900/60 border-b border-[#E6F0FC] dark:border-slate-800">
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Marks Obtained</div>
            <div className="text-xl font-bold font-mono-tabular text-[#172B4D] dark:text-white mt-0.5">
              {report.marksObtained}/{report.totalMarks}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Percentage</div>
            <div className="text-xl font-bold font-mono-tabular text-[#2196F3] mt-0.5">
              {report.percentage}%
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Accuracy</div>
            <div className="text-xl font-bold font-mono-tabular text-[#172B4D] dark:text-white mt-0.5">
              {report.accuracy}%
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
              Correct
            </div>
            <div className="text-xl font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-0.5">
              {report.correctCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-red-700 dark:text-red-400 font-medium">Incorrect</div>
            <div className="text-xl font-bold font-mono-tabular text-red-600 dark:text-red-400 mt-0.5">
              {report.incorrectCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              Unattempted
            </div>
            <div className="text-xl font-bold font-mono-tabular text-slate-600 dark:text-slate-300 mt-0.5">
              {report.skippedCount}
            </div>
          </div>
        </div>

        {/* Scrollable Performance Analysis + Detailed Question-Wise Answer Review */}
        <div className="p-4 sm:p-6 space-y-6 max-h-[70vh] overflow-y-auto">
          {/* Performance Analysis Section: Chart + Weak Topics & Improvement Suggestions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-[#FAFCFF] dark:bg-slate-800/40 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Correct vs Incorrect vs Unattempted
                </h3>
                <span className="text-xs font-mono-tabular text-slate-500">
                  {report.totalQuestions} Qs
                </span>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                      {chartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-7 bg-[#FAFCFF] dark:bg-slate-800/40 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#2196F3]" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Performance Insights & Weak Topics
                </h3>
              </div>

              {computedInsights.weakTopics.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Topics Needing Revision
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {computedInsights.weakTopics.slice(0, 4).map((wt) => (
                      <div
                        key={`${wt.chapter}-${wt.topic}`}
                        className="px-3 py-2 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#172B4D] dark:text-white truncate">
                            {wt.topic}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {wt.chapter} · {wt.correct}/{wt.total} correct
                          </div>
                        </div>
                        <span className="font-mono-tabular font-bold text-amber-700 dark:text-amber-300 shrink-0">
                          {wt.accuracy}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                  No weak topics detected in this test — solid accuracy across all covered topics.
                </p>
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[#172B4D] dark:text-white flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[#2196F3]" />
                  Improvement Suggestions
                </div>
                <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                  {computedInsights.improvementSuggestions.map((s, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {s}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Detailed Question-Wise Answer Review */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                  Review Answers ({report.totalQuestions} Questions)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  +{report.marksPerQuestion} mark per correct ·{' '}
                  {report.negativeMarking > 0
                    ? `-${report.negativeMarking} negative marking`
                    : 'No negative marking'}
                </p>
              </div>

              {report.questions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      { id: 'all', label: `All (${report.questions.length})` },
                      { id: 'correct', label: `Correct (${report.correctCount})` },
                      { id: 'incorrect', label: `Incorrect (${report.incorrectCount})` },
                      { id: 'skipped', label: `Unattempted (${report.skippedCount})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                        statusFilter === f.id
                          ? 'bg-[#2196F3] text-white'
                          : 'bg-[#F3F8FF] dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-[#E1EFFD] dark:hover:bg-slate-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {report.questions.length === 0 ? (
              <div className="p-6 rounded-lg border border-[#DCE8F8] dark:border-slate-800 bg-[#F8FBFF] dark:bg-slate-800/40 text-sm text-slate-600 dark:text-slate-300 text-center">
                Detailed answer key review is disabled by the administrator for this examination.
              </div>
            ) : filteredQuestions.length === 0 ? (
              <div className="p-6 rounded-lg border border-[#DCE8F8] dark:border-slate-800 bg-[#F8FBFF] dark:bg-slate-800/40 text-sm text-slate-500 text-center">
                No questions match the selected filter.
              </div>
            ) : (
              <div className="space-y-4">
                {filteredQuestions.map((q) => {
                  const feedback = buildAnswerReviewFeedback(
                    q.status,
                    q.explanation,
                    report.allowAnswerReview
                  );
                  const statusTone =
                    q.status === 'correct'
                      ? {
                          badge: 'text-emerald-700 dark:text-emerald-400',
                          box: 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-100',
                          headline: 'text-emerald-800 dark:text-emerald-300',
                        }
                      : q.status === 'incorrect'
                      ? {
                          badge: 'text-red-700 dark:text-red-400',
                          box: 'border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-red-950 dark:text-red-100',
                          headline: 'text-red-800 dark:text-red-300',
                        }
                      : {
                          badge: 'text-slate-600 dark:text-slate-400',
                          box: 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200',
                          headline: 'text-slate-700 dark:text-slate-200',
                        };

                  const selectedOptionText = q.selectedOption
                    ? q.options.find((o) => o.optionKey === q.selectedOption)?.optionText || ''
                    : '';
                  const correctOptionText = q.correctOption
                    ? q.options.find((o) => o.optionKey === q.correctOption)?.optionText || ''
                    : '';

                  return (
                    <div
                      key={q.questionId}
                      data-testid={`review-question-${q.questionOrder}`}
                      className="p-5 rounded-xl border border-[#DCE8F8] dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                          <span className="font-mono-tabular font-bold text-[#172B4D] dark:text-white">
                            QUESTION {String(q.questionOrder).padStart(2, '0')}
                          </span>{' '}
                          · {q.subjectName} · {q.chapter} · {q.topic}
                        </div>
                        <div
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusTone.badge}`}
                        >
                          {q.status === 'correct' && <CheckCircle2 className="w-4 h-4" />}
                          {q.status === 'incorrect' && <XCircle className="w-4 h-4" />}
                          {q.status === 'skipped' && <MinusCircle className="w-4 h-4" />}
                          <span className="font-mono-tabular">
                            {q.status === 'correct'
                              ? `Correct (+${q.marksAwarded})`
                              : q.status === 'incorrect'
                              ? `Incorrect (${q.marksAwarded})`
                              : 'Unattempted (0)'}
                          </span>
                        </div>
                      </div>

                      <div className="text-sm font-semibold text-[#172B4D] dark:text-white leading-relaxed">
                        <SafeHtmlContent
                          html={q.questionHtml}
                          fallbackText={q.questionText}
                          imageUrl={q.imageUrl}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {q.options.map((opt) => {
                          const isSelected = q.selectedOption === opt.optionKey;
                          const isCorrect = q.correctOption === opt.optionKey;
                          let cls =
                            'border-[#E2ECF9] dark:border-slate-700 bg-[#FAFCFF] dark:bg-slate-800/50 text-[#172B4D] dark:text-slate-200';
                          if (isCorrect) {
                            cls =
                              'border-emerald-500 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-medium';
                          } else if (isSelected && !isCorrect) {
                            cls =
                              'border-red-400 dark:border-red-700 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 font-medium';
                          }
                          return (
                            <div
                              key={opt.optionKey}
                              className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-start justify-between gap-2 ${cls}`}
                            >
                              <span>
                                <strong className="font-mono-tabular mr-1.5">
                                  ({opt.optionKey})
                                </strong>
                                {opt.optionText}
                              </span>
                              {isCorrect && (
                                <span className="shrink-0 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                  Correct Answer
                                </span>
                              )}
                              {isSelected && !isCorrect && (
                                <span className="shrink-0 text-[11px] font-semibold text-red-700 dark:text-red-300">
                                  Your Answer
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Structured Answer Comparison & Educational Explanation Box */}
                      <div className={`rounded-lg border px-4 py-3 text-xs space-y-1.5 ${statusTone.box}`}>
                        <div className={`font-bold text-xs sm:text-sm ${statusTone.headline}`}>
                          {feedback.headline}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                          <span>
                            <strong>Your Answer:</strong>{' '}
                            {q.selectedOption
                              ? `(${q.selectedOption}) ${selectedOptionText}`
                              : 'Not Attempted'}
                          </span>
                          {feedback.showCorrectAnswer && q.correctOption && (
                            <span>
                              <strong>Correct Answer:</strong> ({q.correctOption}){' '}
                              {correctOptionText}
                            </span>
                          )}
                        </div>
                        <div className="leading-relaxed pt-0.5">
                          <strong>Explanation:</strong> {feedback.explanationText}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
