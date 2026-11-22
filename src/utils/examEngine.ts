import type { OptionKey } from '../types';

export interface ExamEvaluationQuestion {
  questionId: number;
  correctOption: OptionKey | null;
  topic?: string;
  subjectName?: string;
}

export interface ExamEvaluationAnswer {
  questionId: number;
  selectedOption: OptionKey | null;
}

export interface ExamEvaluationConfig {
  marksPerQuestion: number;
  negativeMarking: number;
}

export interface EvaluatedQuestionItem {
  questionId: number;
  selectedOption: OptionKey | null;
  correctOption: OptionKey | null;
  status: 'correct' | 'incorrect' | 'skipped';
  marksAwarded: number;
}

export interface ExamEvaluationResult {
  totalQuestions: number;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  marksObtained: number;
  totalMarks: number;
  percentage: number;
  accuracy: number;
  items: EvaluatedQuestionItem[];
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

/**
 * Pure deterministic evaluation engine for objective MCQ examinations.
 * Supports configurable marks per question and optional negative marking.
 */
export function evaluateExamAttempt(
  questions: ExamEvaluationQuestion[],
  answers: ExamEvaluationAnswer[],
  config: ExamEvaluationConfig
): ExamEvaluationResult {
  const answerMap = new Map<number, OptionKey | null>();
  for (const ans of answers) {
    answerMap.set(ans.questionId, ans.selectedOption);
  }

  const marksPerQ = Math.max(0.25, config.marksPerQuestion || 1);
  const negMark = Math.max(0, config.negativeMarking || 0);

  let correctCount = 0;
  let incorrectCount = 0;
  let skippedCount = 0;
  let rawMarks = 0;

  const items: EvaluatedQuestionItem[] = questions.map((q) => {
    const selected = answerMap.get(q.questionId) ?? null;
    if (!selected) {
      skippedCount += 1;
      return {
        questionId: q.questionId,
        selectedOption: null,
        correctOption: q.correctOption,
        status: 'skipped',
        marksAwarded: 0,
      };
    }

    if (q.correctOption && selected === q.correctOption) {
      correctCount += 1;
      rawMarks += marksPerQ;
      return {
        questionId: q.questionId,
        selectedOption: selected,
        correctOption: q.correctOption,
        status: 'correct',
        marksAwarded: round2(marksPerQ),
      };
    }

    incorrectCount += 1;
    rawMarks -= negMark;
    return {
      questionId: q.questionId,
      selectedOption: selected,
      correctOption: q.correctOption,
      status: 'incorrect',
      marksAwarded: round2(-negMark),
    };
  });

  const totalQuestions = questions.length;
  const totalMarks = round2(totalQuestions * marksPerQ);
  const marksObtained = round2(Math.max(0, rawMarks));
  const percentage =
    totalMarks > 0 ? round2((marksObtained / totalMarks) * 100) : 0;
  const attemptedCount = correctCount + incorrectCount;
  const accuracy =
    attemptedCount > 0 ? round2((correctCount / attemptedCount) * 100) : 0;

  return {
    totalQuestions,
    correctCount,
    incorrectCount,
    skippedCount,
    marksObtained,
    totalMarks,
    percentage,
    accuracy,
    items,
  };
}

export interface TopicAccuracyStat {
  topic: string;
  subjectName: string;
  total: number;
  correct: number;
  incorrect: number;
  skipped: number;
  accuracy: number;
}

/**
 * Aggregates question-level outcomes by topic and identifies weak topics (< threshold%).
 */
export function computeTopicStats(
  records: Array<{
    topic: string;
    subjectName: string;
    status: 'correct' | 'incorrect' | 'skipped';
  }>
): TopicAccuracyStat[] {
  const map = new Map<string, TopicAccuracyStat>();
  for (const r of records) {
    const topicLabel = (r.topic || 'General').trim();
    const subjectLabel = (r.subjectName || 'General').trim();
    const key = `${subjectLabel}::${topicLabel}`;
    const existing = map.get(key) ?? {
      topic: topicLabel,
      subjectName: subjectLabel,
      total: 0,
      correct: 0,
      incorrect: 0,
      skipped: 0,
      accuracy: 0,
    };
    existing.total += 1;
    if (r.status === 'correct') existing.correct += 1;
    else if (r.status === 'incorrect') existing.incorrect += 1;
    else existing.skipped += 1;
    existing.accuracy = round2((existing.correct / existing.total) * 100);
    map.set(key, existing);
  }
  return Array.from(map.values()).sort((a, b) => a.accuracy - b.accuracy);
}

export function identifyWeakTopics(
  stats: TopicAccuracyStat[],
  thresholdPercent = 65
): TopicAccuracyStat[] {
  return stats.filter((s) => s.total > 0 && s.accuracy < thresholdPercent);
}

export function generateStudentCode(sequenceNumber: number, year = 2026): string {
  const padded = String(Math.max(1, sequenceNumber)).padStart(3, '0');
  return `SSC-${year}-${padded}`;
}

export function generateTeacherCode(sequenceNumber: number): string {
  const num = 1000 + Math.max(1, sequenceNumber);
  return `TCH-${num}`;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

export function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
