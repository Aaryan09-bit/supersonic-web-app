import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Clock, Loader2 } from 'lucide-react';
import { formatTimerClock } from '../../utils/examEngine';
import {
  computeProgressRatio,
  computeRemainingSeconds,
  createClockAnchor,
  getMilestoneAnnouncement,
  getTimerUrgency,
  getUrgencyLabel,
  type TimerUrgency,
} from '../../utils/countdownTimer';

export interface ExamCountdownTimerProps {
  /** Server ISO timestamp when the active examination expires. */
  expiresAt: string;
  /** Total allotted examination duration in minutes (used for visual progress ring & bar). */
  durationMinutes: number;
  /** Optional server-computed remaining seconds at fetch time to compensate for client clock skew. */
  initialRemainingSeconds?: number;
  /** Visual presentation style. */
  variant?: 'header' | 'panel' | 'compact';
  /** Prevents firing auto-submit again if already manually or automatically submitted. */
  isSubmitting?: boolean;
  /** Disables timer ticks once the exam is already finalized. */
  isCompleted?: boolean;
  /** Fires exactly once when remaining time reaches 00:00. */
  onExpire: () => void;
  /** Optional callback invoked each second with current remaining seconds & urgency. */
  onTick?: (remainingSeconds: number, urgency: TimerUrgency) => void;
}

const RING_STYLES: Record<
  TimerUrgency,
  {
    container: string;
    trackStroke: string;
    progressStroke: string;
    barFill: string;
    text: string;
    labelText: string;
  }
> = {
  normal: {
    container:
      'bg-[#F3F8FF] dark:bg-slate-800/80 border-[#CBDDF5] dark:border-slate-700',
    trackStroke: 'stroke-[#DCE8F8] dark:stroke-slate-700',
    progressStroke: 'stroke-[#2196F3]',
    barFill: 'bg-[#2196F3]',
    text: 'text-[#172B4D] dark:text-white',
    labelText: 'text-[#1565C0] dark:text-[#64B5F6]',
  },
  warning: {
    container:
      'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-800',
    trackStroke: 'stroke-amber-200 dark:stroke-amber-900/70',
    progressStroke: 'stroke-amber-500',
    barFill: 'bg-amber-500',
    text: 'text-amber-950 dark:text-amber-100',
    labelText: 'text-amber-800 dark:text-amber-300',
  },
  critical: {
    container:
      'bg-red-50 dark:bg-red-950/45 border-red-300 dark:border-red-800',
    trackStroke: 'stroke-red-200 dark:stroke-red-900/70',
    progressStroke: 'stroke-red-600 dark:stroke-red-500',
    barFill: 'bg-red-600',
    text: 'text-red-700 dark:text-red-200',
    labelText: 'text-red-700 dark:text-red-300',
  },
  expired: {
    container:
      'bg-red-50 dark:bg-red-950/55 border-red-400 dark:border-red-800',
    trackStroke: 'stroke-red-200 dark:stroke-red-900/70',
    progressStroke: 'stroke-red-600 dark:stroke-red-500',
    barFill: 'bg-red-600',
    text: 'text-red-700 dark:text-red-200',
    labelText: 'text-red-700 dark:text-red-300',
  },
};

export function ExamCountdownTimer({
  expiresAt,
  durationMinutes,
  initialRemainingSeconds,
  variant = 'header',
  isSubmitting = false,
  isCompleted = false,
  onExpire,
  onTick,
}: ExamCountdownTimerProps) {
  const totalDurationSeconds = Math.max(1, Math.round(durationMinutes * 60));

  const anchor = useMemo(
    () => createClockAnchor(expiresAt, initialRemainingSeconds),
    // Recreate clock anchor only when the exam's expiresAt timestamp changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expiresAt]
  );

  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    computeRemainingSeconds(anchor)
  );
  const [announcement, setAnnouncement] = useState('');

  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const onTickRef = useRef(onTick);
  onTickRef.current = onTick;
  const expiredFiredRef = useRef(false);
  const prevSecondsRef = useRef(remainingSeconds);

  // Reset expiry guard when switching to a different exam session
  useEffect(() => {
    expiredFiredRef.current = false;
    const initial = computeRemainingSeconds(anchor);
    prevSecondsRef.current = initial;
    setRemainingSeconds(initial);
  }, [anchor]);

  useEffect(() => {
    if (isCompleted) return;

    const evaluateTick = () => {
      const next = computeRemainingSeconds(anchor);
      const prev = prevSecondsRef.current;
      prevSecondsRef.current = next;

      setRemainingSeconds(next);

      const urgency = getTimerUrgency(next, totalDurationSeconds);
      onTickRef.current?.(next, urgency);

      const milestone = getMilestoneAnnouncement(prev, next);
      if (milestone) {
        setAnnouncement(milestone);
      }

      if (next <= 0 && !expiredFiredRef.current) {
        expiredFiredRef.current = true;
        onExpireRef.current();
      }
    };

    evaluateTick();
    const intervalId = window.setInterval(evaluateTick, 500);

    // Immediately re-sync if the student switches back from a throttled background tab
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        evaluateTick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [anchor, isCompleted, totalDurationSeconds]);

  const progressRatio = computeProgressRatio(remainingSeconds, totalDurationSeconds);
  const urgency = getTimerUrgency(remainingSeconds, totalDurationSeconds);
  const palette = RING_STYLES[urgency];
  const statusLabel = getUrgencyLabel(urgency, isSubmitting);
  const formattedClock = formatTimerClock(remainingSeconds);
  const formattedTotal = formatTimerClock(totalDurationSeconds);

  const StatusIcon =
    urgency === 'expired' && isSubmitting
      ? Loader2
      : urgency === 'critical' || urgency === 'warning' || urgency === 'expired'
      ? AlertTriangle
      : Clock;

  // Compact inline variant for active in-progress exam cards/banners in StudentPortal
  if (variant === 'compact') {
    const size = 28;
    const strokeWidth = 3;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - progressRatio);

    return (
      <div
        role="timer"
        aria-label={`Time remaining: ${formattedClock}, ${statusLabel}`}
        data-testid="exam-countdown-compact"
        data-urgency={urgency}
        className={`inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg border transition-colors ${palette.container}`}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90 shrink-0"
          aria-hidden="true"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={strokeWidth}
            className={palette.trackStroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={`${palette.progressStroke} transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none`}
          />
        </svg>
        <div className="leading-tight">
          <div className={`font-mono-tabular text-sm font-extrabold ${palette.text}`}>
            {formattedClock}
          </div>
          <div className={`text-[11px] font-semibold ${palette.labelText}`}>
            {statusLabel}
          </div>
        </div>
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </span>
      </div>
    );
  }

  // Full visual countdown panel for the Exam Sidebar
  if (variant === 'panel') {
    const size = 60;
    const strokeWidth = 5;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - progressRatio);
    const pctRemaining = Math.round(progressRatio * 100);

    return (
      <div
        role="timer"
        aria-label={`Examination countdown: ${formattedClock} remaining, ${statusLabel}`}
        data-testid="exam-countdown-panel"
        data-urgency={urgency}
        className={`p-4 rounded-xl border transition-colors ${palette.container}`}
      >
        <div className="flex items-center gap-3.5">
          <div className="relative shrink-0" style={{ width: size, height: size }}>
            <svg
              width={size}
              height={size}
              viewBox={`0 0 ${size} ${size}`}
              className="-rotate-90"
              aria-hidden="true"
            >
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                strokeWidth={strokeWidth}
                className={palette.trackStroke}
              />
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                className={`${palette.progressStroke} transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none`}
              />
            </svg>
            <span
              className={`absolute inset-0 flex items-center justify-center font-mono-tabular text-[11px] font-bold ${palette.text}`}
              aria-hidden="true"
            >
              {pctRemaining}%
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className={`inline-flex items-center gap-1.5 text-xs font-semibold ${palette.labelText}`}>
              <StatusIcon
                className={`w-3.5 h-3.5 shrink-0 ${
                  urgency === 'expired' && isSubmitting ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              <span>{statusLabel}</span>
            </div>
            <div className={`font-mono-tabular text-2xl font-extrabold tracking-tight mt-0.5 ${palette.text}`}>
              {formattedClock}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
              of {formattedTotal} total
            </div>
          </div>
        </div>

        {/* Smooth compositor-only progress bar */}
        <div
          className="mt-3 h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-700/80 overflow-hidden"
          aria-hidden="true"
        >
          <div
            className={`h-full w-full origin-left rounded-full ${palette.barFill} transition-transform duration-300 motion-reduce:transition-none`}
            style={{ transform: `scaleX(${progressRatio})` }}
          />
        </div>

        {urgency === 'critical' && (
          <p className="mt-2.5 text-[11px] font-medium text-red-700 dark:text-red-300">
            Less than 1 minute left — answers auto-submit at 00:00.
          </p>
        )}
        {urgency === 'expired' && (
          <p className="mt-2.5 text-[11px] font-semibold text-red-700 dark:text-red-300">
            Time expired — automatically submitting your saved answers.
          </p>
        )}

        <span className="sr-only" aria-live="assertive" aria-atomic="true">
          {announcement}
        </span>
      </div>
    );
  }

  // Default header variant for OnlineExamView sticky top bar
  const size = 30;
  const strokeWidth = 3;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progressRatio);

  return (
    <div
      role="timer"
      aria-label={`Time remaining: ${formattedClock}, ${statusLabel}`}
      data-testid="exam-countdown-header"
      data-urgency={urgency}
      className={`inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg border transition-colors shrink-0 ${palette.container}`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90 shrink-0"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          className={palette.trackStroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={`${palette.progressStroke} transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none`}
        />
      </svg>

      <div className="leading-tight">
        <div className={`font-mono-tabular text-sm sm:text-base font-extrabold whitespace-nowrap ${palette.text}`}>
          {formattedClock}
        </div>
        <div className={`hidden sm:flex items-center gap-1 text-[10px] font-semibold whitespace-nowrap ${palette.labelText}`}>
          <StatusIcon
            className={`w-3 h-3 shrink-0 ${
              urgency === 'expired' && isSubmitting ? 'animate-spin' : ''
            }`}
            aria-hidden="true"
          />
          <span>{statusLabel}</span>
        </div>
      </div>

      <span className="sr-only" aria-live="assertive" aria-atomic="true">
        {announcement}
      </span>
    </div>
  );
}

/**
 * Full-width 3px visual progress bar anchored cleanly under the sticky exam header.
 */
export function ExamHeaderProgressBar({
  remainingSeconds,
  durationMinutes,
}: {
  remainingSeconds: number;
  durationMinutes: number;
}) {
  const totalSeconds = Math.max(1, Math.round(durationMinutes * 60));
  const ratio = computeProgressRatio(remainingSeconds, totalSeconds);
  const urgency = getTimerUrgency(remainingSeconds, totalSeconds);
  const barFill = RING_STYLES[urgency].barFill;

  return (
    <div
      className="h-[3px] w-full bg-[#DCE8F8] dark:bg-slate-800 overflow-hidden"
      aria-hidden="true"
    >
      <div
        className={`h-full w-full origin-left ${barFill} transition-transform duration-300 motion-reduce:transition-none`}
        style={{ transform: `scaleX(${ratio})` }}
      />
    </div>
  );
}
