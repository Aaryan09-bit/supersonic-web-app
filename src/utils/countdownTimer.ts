export type TimerUrgency = 'normal' | 'warning' | 'critical' | 'expired';

export interface ClockAnchor {
  /** Absolute expiry timestamp in ms (server-referenced). */
  expiresAtMs: number;
  /** Offset = serverNowMs - clientNowMs so skewed client clocks stay synced to server time. */
  clockOffsetMs: number;
}

/**
 * Computes a server-skew-compensated anchor from an ISO expiresAt timestamp and optional
 * server-calculated remainingSeconds snapshot taken when the response arrived.
 */
export function createClockAnchor(
  expiresAtIso: string,
  serverRemainingSeconds?: number,
  clientNowMs = Date.now()
): ClockAnchor {
  const parsedExpires = new Date(expiresAtIso).getTime();
  const expiresAtMs = Number.isFinite(parsedExpires) ? parsedExpires : clientNowMs;

  if (
    typeof serverRemainingSeconds === 'number' &&
    Number.isFinite(serverRemainingSeconds) &&
    serverRemainingSeconds >= 0
  ) {
    const estimatedServerNowMs = expiresAtMs - serverRemainingSeconds * 1000;
    const rawOffset = estimatedServerNowMs - clientNowMs;
    // Ignore sub-2s network jitter; compensate meaningful clock skew (> 2 seconds)
    const clockOffsetMs = Math.abs(rawOffset) > 2000 ? rawOffset : 0;
    return { expiresAtMs, clockOffsetMs };
  }

  return { expiresAtMs, clockOffsetMs: 0 };
}

/**
 * Computes remaining whole seconds, floored at 0, compensating for client clock skew.
 */
export function computeRemainingSeconds(
  anchor: ClockAnchor,
  clientNowMs = Date.now()
): number {
  const effectiveNowMs = clientNowMs + anchor.clockOffsetMs;
  const diffMs = anchor.expiresAtMs - effectiveNowMs;
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / 1000);
}

/**
 * Computes the remaining fraction in [0, 1] for progress bars and SVG countdown rings.
 */
export function computeProgressRatio(
  remainingSeconds: number,
  totalDurationSeconds: number
): number {
  if (!Number.isFinite(totalDurationSeconds) || totalDurationSeconds <= 0) {
    return remainingSeconds > 0 ? 1 : 0;
  }
  const ratio = remainingSeconds / totalDurationSeconds;
  return Math.max(0, Math.min(1, ratio));
}

/**
 * Determines semantic urgency tier using adaptive thresholds so short exams
 * (e.g., 2 minutes) and long exams (e.g., 60 minutes) both transition cleanly.
 */
export function getTimerUrgency(
  remainingSeconds: number,
  totalDurationSeconds: number
): TimerUrgency {
  if (remainingSeconds <= 0) return 'expired';

  const safeTotal = Math.max(1, totalDurationSeconds);
  const criticalThreshold = Math.min(60, Math.max(15, Math.floor(safeTotal * 0.1)));
  const warningThreshold = Math.min(300, Math.max(criticalThreshold + 15, Math.floor(safeTotal * 0.25)));

  if (remainingSeconds <= criticalThreshold) return 'critical';
  if (remainingSeconds <= warningThreshold) return 'warning';
  return 'normal';
}

/**
 * Human-readable status text paired with semantic colors (never hue-only signaling).
 */
export function getUrgencyLabel(urgency: TimerUrgency, isSubmitting = false): string {
  if (urgency === 'expired') {
    return isSubmitting ? 'Auto-Submitting' : 'Time Up';
  }
  if (urgency === 'critical') return 'Ending Soon';
  if (urgency === 'warning') return 'Final Minutes';
  return 'Time Left';
}

/**
 * Returns a screen-reader milestone announcement only when crossing key thresholds.
 */
export function getMilestoneAnnouncement(
  prevSeconds: number,
  nextSeconds: number
): string | null {
  if (prevSeconds === nextSeconds) return null;
  if (prevSeconds > 300 && nextSeconds <= 300 && nextSeconds > 60) {
    return '5 minutes remaining in this examination.';
  }
  if (prevSeconds > 60 && nextSeconds <= 60 && nextSeconds > 30) {
    return '1 minute remaining. Please review your answers.';
  }
  if (prevSeconds > 30 && nextSeconds <= 30 && nextSeconds > 10) {
    return '30 seconds remaining before automatic submission.';
  }
  if (prevSeconds > 10 && nextSeconds <= 10 && nextSeconds > 0) {
    return '10 seconds remaining before automatic submission.';
  }
  if (prevSeconds > 0 && nextSeconds <= 0) {
    return 'Time is up. Submitting your examination automatically.';
  }
  return null;
}

/**
 * Computes an exam's expiresAt ISO timestamp from startedAt + durationMinutes.
 */
export function computeExamExpiresAtIso(
  startedAtIso: string,
  durationMinutes: number
): string {
  const startMs = new Date(startedAtIso).getTime();
  const safeStart = Number.isFinite(startMs) ? startMs : Date.now();
  const durationMs = Math.max(1, Number(durationMinutes) || 1) * 60 * 1000;
  return new Date(safeStart + durationMs).toISOString();
}
