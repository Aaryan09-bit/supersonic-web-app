import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Flag,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  Grid,
  X,
  Save,
  Loader2,
  List,
  Square,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useBranding } from '../../context/BrandingContext';
import type {
  ActiveExamSession,
  DetailedResultReport,
  OptionKey,
} from '../../types';
import { BrandLogo } from '../BrandLogo';
import { SafeHtmlContent } from '../SafeHtmlContent';
import {
  ExamCountdownTimer,
  ExamHeaderProgressBar,
} from './ExamCountdownTimer';

interface OnlineExamViewProps {
  session: ActiveExamSession;
  studentName: string;
  studentCode: string;
  onSubmitted: (report: DetailedResultReport) => void;
  onExit: () => void;
}

export function OnlineExamView({
  session,
  studentName,
  studentCode,
  onSubmitted,
  onExit,
}: OnlineExamViewProps) {
  const { branding } = useBranding();
  const draftKey = `ssc_exam_draft_${session.attemptId}`;

  // Merge server-saved answers with any newer localStorage offline draft
  const [answers, setAnswers] = useState<
    Record<number, { selectedOption: OptionKey | null; isMarkedForReview: boolean }>
  >(() => {
    const base: Record<
      number,
      { selectedOption: OptionKey | null; isMarkedForReview: boolean }
    > = {};
    for (const q of session.questions) {
      base[q.questionId] = {
        selectedOption: q.selectedOption,
        isMarkedForReview: q.isMarkedForReview,
      };
    }
    try {
      const saved = localStorage.getItem(draftKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        for (const q of session.questions) {
          if (parsed[q.questionId]) {
            base[q.questionId] = {
              selectedOption:
                parsed[q.questionId].selectedOption ?? base[q.questionId].selectedOption,
              isMarkedForReview: Boolean(
                parsed[q.questionId].isMarkedForReview ??
                  base[q.questionId].isMarkedForReview
              ),
            };
          }
        }
      }
    } catch {
      // ignore localStorage read errors
    }
    return base;
  });

  const [currentIndex, setCurrentIndex] = useState(0);
  const [viewMode, setViewMode] = useState<'single' | 'all'>('single');
  const [remainingSeconds, setRemainingSeconds] = useState(
    session.remainingSeconds
  );
  const [timeExpired, setTimeExpired] = useState(session.remainingSeconds <= 0);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'offline'>('saved');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [autoSubmittedNotice, setAutoSubmittedNotice] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const submittedRef = useRef(false);
  const dirtyMapRef = useRef<
    Map<number, { questionId: number; selectedOption: OptionKey | null; isMarkedForReview: boolean }>
  >(new Map());
  const flushTimerRef = useRef<number | null>(null);
  const flushingRef = useRef(false);

  // Sync any local draft answers to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify(answers));
    } catch {
      // ignore storage quota errors
    }
  }, [answers, draftKey]);

  async function flushDirtyAnswers() {
    if (flushingRef.current || submittedRef.current || dirtyMapRef.current.size === 0) {
      return;
    }
    flushingRef.current = true;
    setSaveState('saving');

    // Snapshot & clear dirty queue so any clicks while in-flight are captured for the next flush
    const batch = Array.from(dirtyMapRef.current.values());
    dirtyMapRef.current.clear();

    try {
      await apiRequest(`/api/student/exams/${session.examId}/answers`, {
        method: 'PUT',
        body: batch.length === 1 ? batch[0] : { answers: batch },
        maxRetries: 3,
      });
      setSaveState('saved');
    } catch (err: any) {
      if (String(err?.message).includes('Time expired')) {
        handleFinalSubmit(true);
        return;
      }
      // Restore failed items back into dirty queue unless a newer click already superseded them
      for (const item of batch) {
        if (!dirtyMapRef.current.has(item.questionId)) {
          dirtyMapRef.current.set(item.questionId, item);
        }
      }
      setSaveState('offline');
    } finally {
      flushingRef.current = false;
      if (dirtyMapRef.current.size > 0 && !submittedRef.current) {
        scheduleFlush(saveState === 'offline' ? 2000 : 250);
      }
    }
  }

  function scheduleFlush(delayMs = 300) {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
    }
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      flushDirtyAnswers();
    }, delayMs);
  }

  // Re-sync any offline dirty answers automatically when browser reconnects, and clean up timers on unmount
  useEffect(() => {
    const onOnline = () => {
      if (dirtyMapRef.current.size > 0) {
        flushDirtyAnswers();
      }
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
      }
    };
  }, [session.examId]);

  function persistAnswer(
    questionId: number,
    selectedOption: OptionKey | null,
    isMarkedForReview: boolean
  ) {
    dirtyMapRef.current.set(questionId, {
      questionId,
      selectedOption,
      isMarkedForReview,
    });
    setSaveState('saving');
    scheduleFlush(300);
  }

  function handleSelectOptionForQuestion(questionId: number, option: OptionKey) {
    if (timeExpired || submitting) return;
    const current = answers[questionId] || {
      selectedOption: null,
      isMarkedForReview: false,
    };
    const next = { ...current, selectedOption: option };
    setAnswers((prev) => ({ ...prev, [questionId]: next }));
    persistAnswer(questionId, next.selectedOption, next.isMarkedForReview);
  }

  function handleClearResponseForQuestion(questionId: number) {
    if (timeExpired || submitting) return;
    const current = answers[questionId] || {
      selectedOption: null,
      isMarkedForReview: false,
    };
    const next = { ...current, selectedOption: null };
    setAnswers((prev) => ({ ...prev, [questionId]: next }));
    persistAnswer(questionId, null, next.isMarkedForReview);
  }

  function handleToggleReviewForQuestion(questionId: number) {
    if (timeExpired || submitting) return;
    const current = answers[questionId] || {
      selectedOption: null,
      isMarkedForReview: false,
    };
    const next = { ...current, isMarkedForReview: !current.isMarkedForReview };
    setAnswers((prev) => ({ ...prev, [questionId]: next }));
    persistAnswer(questionId, next.selectedOption, next.isMarkedForReview);
  }

  function handleSelectOption(option: OptionKey) {
    handleSelectOptionForQuestion(session.questions[currentIndex].questionId, option);
  }

  function handleClearResponse() {
    handleClearResponseForQuestion(session.questions[currentIndex].questionId);
  }

  function handleToggleReview() {
    handleToggleReviewForQuestion(session.questions[currentIndex].questionId);
  }

  const handleFinalSubmit = useCallback(
    async (isAuto = false) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (isAuto) {
        setTimeExpired(true);
        setAutoSubmittedNotice(true);
        setConfirmOpen(false);
      }
      setSubmitting(true);
      setSubmitError('');
      try {
        const batch = session.questions.map((q) => {
          const entry = answersRef.current[q.questionId];
          return {
            questionId: q.questionId,
            selectedOption: entry?.selectedOption ?? null,
            isMarkedForReview: Boolean(entry?.isMarkedForReview),
          };
        });
        const res = await apiRequest<{ report: DetailedResultReport }>(
          `/api/student/exams/${session.examId}/submit`,
          {
            method: 'POST',
            body: { answers: batch, autoSubmitted: isAuto },
            maxRetries: 3,
          }
        );
        try {
          localStorage.removeItem(draftKey);
        } catch {
          // ignore
        }
        onSubmitted(res.report);
      } catch (err: any) {
        submittedRef.current = false;
        setSubmitting(false);
        setSubmitError(err?.message || 'Submission failed. Please retry.');
      }
    },
    [draftKey, onSubmitted, session.examId, session.questions]
  );

  const handleTimerExpire = useCallback(() => {
    handleFinalSubmit(true);
  }, [handleFinalSubmit]);

  const handleTimerTick = useCallback((secs: number) => {
    setRemainingSeconds(secs);
  }, []);

  const currentQuestion = session.questions[currentIndex];
  const currentAnswer = answers[currentQuestion.questionId] || {
    selectedOption: null,
    isMarkedForReview: false,
  };

  const answeredCount = session.questions.filter(
    (q) => Boolean(answers[q.questionId]?.selectedOption)
  ).length;
  const markedCount = session.questions.filter(
    (q) => Boolean(answers[q.questionId]?.isMarkedForReview)
  ).length;
  const unansweredCount = session.questions.length - answeredCount;

  const paletteGrid = (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
          Question Navigator
        </h3>
        <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">
            <div className="font-mono-tabular font-bold text-sm">{answeredCount}</div>
            <div>Answered</div>
          </div>
          <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
            <div className="font-mono-tabular font-bold text-sm">{unansweredCount}</div>
            <div>Left</div>
          </div>
          <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300">
            <div className="font-mono-tabular font-bold text-sm">{markedCount}</div>
            <div>Review</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-5 gap-2">
        {session.questions.map((q, idx) => {
          const st = answers[q.questionId];
          const isCurrent = idx === currentIndex;
          const isAnswered = Boolean(st?.selectedOption);
          const isMarked = Boolean(st?.isMarkedForReview);

          let style =
            'bg-white dark:bg-slate-800 border-[#CBDDF5] dark:border-slate-700 text-[#172B4D] dark:text-slate-200';
          if (isMarked) {
            style =
              'bg-amber-100 dark:bg-amber-900/50 border-amber-400 text-amber-900 dark:text-amber-200';
          } else if (isAnswered) {
            style =
              'bg-emerald-600 border-emerald-600 text-white';
          }
          if (isCurrent) {
            style += ' ring-2 ring-[#2196F3] ring-offset-1 dark:ring-offset-slate-900';
          }

          return (
            <button
              key={q.questionId}
              type="button"
              onClick={() => {
                setCurrentIndex(idx);
                setMobilePaletteOpen(false);
              }}
              aria-label={`Go to Question ${idx + 1}${isAnswered ? ', answered' : ', unanswered'}${isMarked ? ', marked for review' : ''}`}
              className={`h-10 rounded-lg border text-xs font-mono-tabular font-bold transition-all ${style}`}
            >
              {idx + 1}
            </button>
          );
        })}
      </div>

      <div className="pt-3 border-t border-[#E6F0FC] dark:border-slate-800 space-y-2 text-[11px] text-slate-500">
        <div className="flex items-center gap-2">
          <span className="w-3 h-3 rounded bg-emerald-600 inline-block" />
          Answered
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3 h-3 rounded bg-amber-300 inline-block" />
          Marked for Review
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3 h-3 rounded border border-[#CBDDF5] bg-white inline-block" />
          Not Answered Yet
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          setMobilePaletteOpen(false);
          setConfirmOpen(true);
        }}
        className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
      >
        Submit Examination
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F3F8FF] dark:bg-slate-950 text-[#172B4D] dark:text-slate-100 flex flex-col">
      {/* Exam Top Bar with Visual Countdown & Edge Progress */}
      <header className="sticky top-0 z-30 bg-[var(--app-header-bg)] dark:bg-slate-900 border-b border-[var(--app-header-border)] dark:border-slate-800 text-[var(--app-header-text)] dark:text-slate-100">
        <div className="px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setExitConfirmOpen(true)}
              aria-label="Go back to Student Portal"
              title="Back to Student Portal"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-[var(--app-border)] dark:border-slate-700 bg-[var(--app-card-bg)] dark:bg-slate-800 hover:bg-[var(--app-active-menu-bg)] dark:hover:bg-slate-700 text-[var(--app-heading)] dark:text-white text-xs sm:text-sm font-semibold transition-colors shrink-0 whitespace-nowrap disabled:opacity-50"
            >
              <ArrowLeft className="w-4 h-4 text-[var(--app-primary-text)] shrink-0" aria-hidden="true" />
              <span>Back</span>
            </button>
            <div className="hidden sm:flex items-center shrink-0">
              <BrandLogo variant="compact" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[var(--app-primary-text)] truncate">
                {branding.application.instituteName} · {studentName} ({studentCode})
              </div>
              <h1 className="text-sm sm:text-base font-bold text-[var(--app-header-text)] dark:text-white truncate">
                {session.title}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500">
              <Save className="w-3.5 h-3.5 text-[#2196F3]" />
              <span>
                {saveState === 'saving'
                  ? 'Saving...'
                  : saveState === 'offline'
                  ? 'Saved locally (offline)'
                  : 'Auto-saved'}
              </span>
            </div>

            <ExamCountdownTimer
              expiresAt={session.expiresAt}
              durationMinutes={session.durationMinutes}
              initialRemainingSeconds={session.remainingSeconds}
              variant="header"
              isSubmitting={submitting}
              isCompleted={submittedRef.current && !submitError}
              onExpire={handleTimerExpire}
              onTick={handleTimerTick}
            />

            <button
              type="button"
              onClick={() => setMobilePaletteOpen(true)}
              aria-label="Open question navigator"
              className="lg:hidden p-2 rounded-lg border border-[#CBDDF5] dark:border-slate-700"
            >
              <Grid className="w-4 h-4" />
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmOpen(true)}
              className="hidden sm:inline-flex px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg whitespace-nowrap"
            >
              Submit Exam
            </button>
          </div>
        </div>
        <ExamHeaderProgressBar
          remainingSeconds={remainingSeconds}
          durationMinutes={session.durationMinutes}
        />
      </header>

      {/* Auto-Submit Notice Banner on Expiry */}
      {autoSubmittedNotice && (
        <div
          role="alert"
          className="bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 px-4 sm:px-6 py-3"
        >
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-red-800 dark:text-red-200">
            <div className="flex items-center gap-2 font-semibold">
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>
                {submitError
                  ? `Time expired, but submission encountered an error: ${submitError}`
                  : 'Time expired — automatically submitting your examination and evaluating your answers...'}
              </span>
            </div>
            {submitError && !submitting && (
              <button
                type="button"
                onClick={() => handleFinalSubmit(true)}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
              >
                Retry Submission
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Question Workspace (Single Question or All Questions View) */}
        <section className="lg:col-span-8 space-y-4">
          {/* View Switcher Bar */}
          <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {session.subjectName} · {session.questions.length} Questions · {session.totalMarks} Marks
            </div>
            <div className="inline-flex rounded-lg border border-[#CBDDF5] dark:border-slate-700 overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setViewMode('single')}
                data-testid="exam-view-single"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold whitespace-nowrap transition-colors ${
                  viewMode === 'single'
                    ? 'bg-[#2196F3] text-white'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-[#F3F8FF] dark:hover:bg-slate-800'
                }`}
              >
                <Square className="w-3.5 h-3.5" />
                One Question
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all')}
                data-testid="exam-view-all"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold whitespace-nowrap transition-colors ${
                  viewMode === 'all'
                    ? 'bg-[#2196F3] text-white'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-[#F3F8FF] dark:hover:bg-slate-800'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                All Questions
              </button>
            </div>
          </div>

          {viewMode === 'single' ? (
            <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F0FC] dark:border-slate-800 pb-4">
                <div className="text-xs font-semibold text-slate-500">
                  <span className="text-[#2196F3] font-mono-tabular text-sm font-bold">
                    Question {currentIndex + 1} of {session.questions.length}
                  </span>{' '}
                  {currentQuestion.sectionName ? `· ${currentQuestion.sectionName} ` : ''}
                  · {currentQuestion.subjectName} · {currentQuestion.topic}
                </div>
                <div className="text-xs font-mono-tabular text-slate-500">
                  +{currentQuestion.marks || session.marksPerQuestion} mark{' '}
                  {session.negativeMarking > 0 ? `/ -${session.negativeMarking} wrong` : ''}
                </div>
              </div>

              <div className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white leading-relaxed">
                <SafeHtmlContent
                  html={currentQuestion.questionHtml}
                  fallbackText={currentQuestion.questionText}
                  imageUrl={currentQuestion.imageUrl}
                />
              </div>

              {/* Four MCQ Options */}
              <div role="radiogroup" aria-label="Answer options" className="space-y-3">
                {currentQuestion.options.map((opt) => {
                  const selected = currentAnswer.selectedOption === opt.optionKey;
                  return (
                    <button
                      key={opt.optionKey}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleSelectOption(opt.optionKey)}
                      className={`w-full text-left p-4 rounded-xl border transition-all flex items-start gap-3.5 ${
                        selected
                          ? 'border-[#2196F3] bg-[#EBF5FF] dark:bg-[#2196F3]/20 text-[#172B4D] dark:text-white ring-1 ring-[#2196F3]'
                          : 'border-[#DCE8F8] dark:border-slate-700 bg-white dark:bg-slate-800/40 hover:border-[#64B5F6] text-[#172B4D] dark:text-slate-200'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-mono-tabular font-bold shrink-0 ${
                          selected
                            ? 'bg-[#2196F3] text-white'
                            : 'bg-[#F3F8FF] dark:bg-slate-800 text-[#172B4D] dark:text-slate-300'
                        }`}
                      >
                        {opt.optionKey}
                      </span>
                      <span className="text-sm leading-relaxed pt-0.5">{opt.optionText}</span>
                    </button>
                  );
                })}
              </div>

              {/* Question Footer Controls */}
              <div className="pt-4 border-t border-[#E6F0FC] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleReview}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      currentAnswer.isMarkedForReview
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 text-amber-800 dark:text-amber-200'
                        : 'bg-white dark:bg-slate-800 border-[#CBDDF5] dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-[#F3F8FF]'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    {currentAnswer.isMarkedForReview
                      ? 'Marked for Review'
                      : 'Mark for Review'}
                  </button>

                  {currentAnswer.selectedOption && (
                    <button
                      type="button"
                      onClick={handleClearResponse}
                      className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                    >
                      Clear Response
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentIndex === 0}
                    onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1 px-4 py-2 text-sm font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] disabled:opacity-40 rounded-lg"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous
                  </button>
                  {currentIndex < session.questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentIndex((i) =>
                          Math.min(session.questions.length - 1, i + 1)
                        )
                      }
                      className="inline-flex items-center gap-1 px-5 py-2 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                    >
                      Next
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Finish & Submit
                    </button>
                  )}
                </div>
              </div>

              <div className="flex justify-between items-center text-[11px] text-slate-400">
                <span>Progress auto-saves continuously. Refreshing will resume your attempt.</span>
                <button
                  type="button"
                  onClick={() => setExitConfirmOpen(true)}
                  className="text-slate-500 hover:text-[#2196F3] underline"
                >
                  Pause & Return to Portal (timer continues)
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {session.questions.map((q, idx) => {
                const qAns = answers[q.questionId] || {
                  selectedOption: null,
                  isMarkedForReview: false,
                };
                return (
                  <div
                    key={q.questionId}
                    id={`exam-q-${idx + 1}`}
                    className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F0FC] dark:border-slate-800 pb-3">
                      <div className="text-xs font-semibold text-slate-500">
                        <span className="text-[#2196F3] font-mono-tabular text-sm font-bold">
                          Question {idx + 1}
                        </span>{' '}
                        {q.sectionName ? `· ${q.sectionName} ` : ''}· {q.topic}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleReviewForQuestion(q.questionId)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border ${
                            qAns.isMarkedForReview
                              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 text-amber-800 dark:text-amber-200'
                              : 'bg-white dark:bg-slate-800 border-[#CBDDF5] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Flag className="w-3 h-3" />
                          {qAns.isMarkedForReview ? 'Marked' : 'Review'}
                        </button>
                        {qAns.selectedOption && (
                          <button
                            type="button"
                            onClick={() => handleClearResponseForQuestion(q.questionId)}
                            className="text-[11px] font-medium text-slate-500 hover:text-red-600 px-2 py-1"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="text-sm sm:text-base font-bold text-[#172B4D] dark:text-white leading-relaxed">
                      <SafeHtmlContent
                        html={q.questionHtml}
                        fallbackText={q.questionText}
                        imageUrl={q.imageUrl}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {q.options.map((opt) => {
                        const selected = qAns.selectedOption === opt.optionKey;
                        return (
                          <button
                            key={opt.optionKey}
                            type="button"
                            onClick={() => {
                              setCurrentIndex(idx);
                              handleSelectOptionForQuestion(q.questionId, opt.optionKey);
                            }}
                            className={`w-full text-left p-3 rounded-xl border transition-all flex items-start gap-2.5 ${
                              selected
                                ? 'border-[#2196F3] bg-[#EBF5FF] dark:bg-[#2196F3]/20 text-[#172B4D] dark:text-white ring-1 ring-[#2196F3]'
                                : 'border-[#DCE8F8] dark:border-slate-700 bg-white dark:bg-slate-800/40 hover:border-[#64B5F6] text-[#172B4D] dark:text-slate-200'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-mono-tabular font-bold shrink-0 ${
                                selected
                                  ? 'bg-[#2196F3] text-white'
                                  : 'bg-[#F3F8FF] dark:bg-slate-800 text-[#172B4D] dark:text-slate-300'
                              }`}
                            >
                              {opt.optionKey}
                            </span>
                            <span className="text-xs sm:text-sm leading-relaxed pt-0.5">
                              {opt.optionText}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Finish & Submit Examination
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Desktop Countdown Gauge & Question Navigator Sidebar */}
        <aside className="hidden lg:block lg:col-span-4 space-y-4 sticky top-20">
          <ExamCountdownTimer
            expiresAt={session.expiresAt}
            durationMinutes={session.durationMinutes}
            initialRemainingSeconds={session.remainingSeconds}
            variant="panel"
            isSubmitting={submitting}
            isCompleted={submittedRef.current && !submitError}
            onExpire={handleTimerExpire}
          />
          <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5">
            {paletteGrid}
          </div>
        </aside>
      </main>

      {/* Mobile Navigator Drawer */}
      {mobilePaletteOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 lg:hidden flex justify-end">
          <div className="w-80 max-w-[90vw] h-full bg-white dark:bg-slate-900 p-5 overflow-y-auto">
            <div className="flex justify-end mb-2">
              <button
                type="button"
                onClick={() => setMobilePaletteOpen(false)}
                aria-label="Close question navigator"
                className="p-1.5 rounded-lg text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {paletteGrid}
          </div>
        </div>
      )}

      {/* Submission Confirmation Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-submit-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3
                  id="confirm-submit-title"
                  className="text-lg font-bold text-[#172B4D] dark:text-white"
                >
                  Confirm Examination Submission
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Once submitted, you cannot modify your answers. Your score will be evaluated automatically.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">
                <div className="font-mono-tabular text-lg font-bold">{answeredCount}</div>
                <div>Answered</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                <div className="font-mono-tabular text-lg font-bold">{unansweredCount}</div>
                <div>Unanswered</div>
              </div>
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300">
                <div className="font-mono-tabular text-lg font-bold">{markedCount}</div>
                <div>Marked Review</div>
              </div>
            </div>

            {submitError && (
              <p className="text-xs text-red-600 dark:text-red-400">{submitError}</p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 rounded-lg"
              >
                Continue Exam
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalSubmit(false)}
                className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg"
              >
                {submitting ? 'Evaluating...' : 'Yes, Submit Final Answers'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Leave Active Exam Confirmation Modal */}
      {exitConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="leave-exam-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h3
                  id="leave-exam-title"
                  className="text-base font-bold text-[#172B4D] dark:text-white"
                >
                  Return to Student Portal?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Your selected answers are saved automatically, and you can resume anytime before the countdown ends. Note that the examination timer continues running while you are away.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setExitConfirmOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
              >
                Stay in Exam
              </button>
              <button
                type="button"
                onClick={() => {
                  setExitConfirmOpen(false);
                  onExit();
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
              >
                Return to Portal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
