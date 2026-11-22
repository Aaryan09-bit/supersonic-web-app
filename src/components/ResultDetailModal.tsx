import React from 'react';
import {
  CheckCircle2,
  XCircle,
  MinusCircle,
  Download,
  FileSpreadsheet,
  X,
  Clock,
} from 'lucide-react';
import type { DetailedResultReport } from '../types';
import { formatDuration } from '../utils/examEngine';
import {
  exportDetailedReportToExcel,
  exportDetailedReportToPdf,
} from '../utils/exportReports';

interface ResultDetailModalProps {
  report: DetailedResultReport;
  onClose: () => void;
  showExportButtons?: boolean;
}

export function ResultDetailModal({
  report,
  onClose,
  showExportButtons = true,
}: ResultDetailModalProps) {
  return (
    <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-4 sm:p-6 flex justify-center items-start">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="result-detail-heading"
        className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl my-4 overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#E6F0FC] dark:border-slate-800 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {report.studentCode} · {report.course} · Assigned Teacher: {report.teacherName || 'Unassigned'}
            </div>
            <h2
              id="result-detail-heading"
              className="text-xl font-bold text-[#172B4D] dark:text-white mt-0.5"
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

          <div className="flex items-center gap-2 shrink-0">
            {showExportButtons && (
              <>
                <button
                  type="button"
                  onClick={() => exportDetailedReportToExcel(report)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 border border-[#CBDDF5] dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => exportDetailedReportToPdf(report)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF Report
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close detailed report"
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#E6F0FC] dark:divide-slate-800 bg-[#F8FBFF] dark:bg-slate-900/60 border-b border-[#E6F0FC] dark:border-slate-800">
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Score</div>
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
            <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Correct</div>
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
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Skipped</div>
            <div className="text-xl font-bold font-mono-tabular text-slate-600 dark:text-slate-300 mt-0.5">
              {report.skippedCount}
            </div>
          </div>
        </div>

        {/* Question-Wise Analysis */}
        <div className="p-6 space-y-4 max-h-[65vh] overflow-y-auto">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
              Question-Wise Answer Breakdown ({report.totalQuestions} Questions)
            </h3>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              +{report.marksPerQuestion} mark per correct ·{' '}
              {report.negativeMarking > 0
                ? `-${report.negativeMarking} negative marking`
                : 'No negative marking'}
            </div>
          </div>

          {report.questions.length === 0 ? (
            <div className="p-6 rounded-lg border border-[#DCE8F8] dark:border-slate-800 bg-[#F8FBFF] dark:bg-slate-800/40 text-sm text-slate-600 dark:text-slate-300 text-center">
              Detailed answer key review is disabled by the administrator for this examination.
            </div>
          ) : (
            <div className="space-y-4">
              {report.questions.map((q) => {
                const statusColor =
                  q.status === 'correct'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : q.status === 'incorrect'
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-slate-500 dark:text-slate-400';

                return (
                  <div
                    key={q.questionId}
                    className="p-5 rounded-xl border border-[#DCE8F8] dark:border-slate-800 bg-white dark:bg-slate-900/50 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Question {q.questionOrder} · {q.subjectName} · {q.topic} · {q.difficulty}
                      </div>
                      <div className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusColor}`}>
                        {q.status === 'correct' && <CheckCircle2 className="w-4 h-4" />}
                        {q.status === 'incorrect' && <XCircle className="w-4 h-4" />}
                        {q.status === 'skipped' && <MinusCircle className="w-4 h-4" />}
                        <span>
                          {q.status === 'correct'
                            ? `Correct (+${q.marksAwarded})`
                            : q.status === 'incorrect'
                            ? `Incorrect (${q.marksAwarded})`
                            : 'Skipped (0)'}
                        </span>
                      </div>
                    </div>

                    <p className="text-sm font-semibold text-[#172B4D] dark:text-white leading-relaxed">
                      {q.questionText}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options.map((opt) => {
                        const isSelected = q.selectedOption === opt.optionKey;
                        const isCorrect = q.correctOption === opt.optionKey;
                        let cls =
                          'border-[#E2ECF9] dark:border-slate-700 bg-[#FAFCFF] dark:bg-slate-800/50 text-[#172B4D] dark:text-slate-200';
                        if (isCorrect) {
                          cls =
                            'border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-medium';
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
                                {opt.optionKey}.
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
                                Selected
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {q.explanation && (
                      <div className="text-xs text-slate-600 dark:text-slate-300 bg-[#F3F8FF] dark:bg-slate-800/70 rounded-lg px-3.5 py-2.5">
                        <span className="font-semibold text-[#172B4D] dark:text-white">
                          Explanation:{' '}
                        </span>
                        {q.explanation}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
