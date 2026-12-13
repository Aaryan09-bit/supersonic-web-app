import type {
  OptionKey,
  QuestionAnswerBreakdown,
  SubjectBreakdownItem,
  TopicInsightItem,
} from '../types.ts';

export interface AnswerKeyValidationResult {
  canPublish: boolean;
  totalQuestions: number;
  verifiedCount: number;
  missingCount: number;
  missingNumbers: number[];
}

const VALID_OPTION_KEYS = new Set<OptionKey>(['A', 'B', 'C', 'D']);

/**
 * Validates that every question in an examination has a verified answer key (A/B/C/D)
 * before allowing publication to students.
 */
export function validateExamAnswerKeysForPublish(
  questions: Array<{
    questionNumber?: number | null;
    correctOption?: OptionKey | string | null;
  }>
): AnswerKeyValidationResult {
  const missingNumbers: number[] = [];
  let verifiedCount = 0;

  questions.forEach((q, idx) => {
    const key =
      typeof q.correctOption === 'string'
        ? (q.correctOption.trim().toUpperCase() as OptionKey)
        : null;
    if (key && VALID_OPTION_KEYS.has(key)) {
      verifiedCount++;
    } else {
      const qNum =
        typeof q.questionNumber === 'number' && q.questionNumber > 0
          ? q.questionNumber
          : idx + 1;
      missingNumbers.push(qNum);
    }
  });

  return {
    canPublish: questions.length > 0 && missingNumbers.length === 0,
    totalQuestions: questions.length,
    verifiedCount,
    missingCount: missingNumbers.length,
    missingNumbers,
  };
}

export interface AttemptInsightsMeta {
  percentage: number;
  accuracy: number;
  skippedCount: number;
  totalQuestions: number;
  timeTakenSeconds: number;
  durationMinutes: number;
}

export interface AttemptInsightsResult {
  weakTopics: TopicInsightItem[];
  strongTopics: TopicInsightItem[];
  subjectBreakdown: SubjectBreakdownItem[];
  improvementSuggestions: string[];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Computes weak topics, strong topics, subject-wise breakdown, and actionable
 * improvement suggestions for a completed exam attempt.
 */
export function computeAttemptInsights(
  questions: QuestionAnswerBreakdown[],
  meta: AttemptInsightsMeta
): AttemptInsightsResult {
  const topicMap = new Map<string, TopicInsightItem>();
  const subjectMap = new Map<string, SubjectBreakdownItem>();

  for (const q of questions) {
    const subjectName = q.subjectName || 'General';
    const chapter = q.chapter || 'General';
    const topic = q.topic || 'Fundamentals';

    const tKey = `${subjectName}::${chapter}::${topic}`;
    let tEntry = topicMap.get(tKey);
    if (!tEntry) {
      tEntry = {
        chapter,
        topic,
        subjectName,
        total: 0,
        correct: 0,
        incorrect: 0,
        skipped: 0,
        accuracy: 0,
      };
      topicMap.set(tKey, tEntry);
    }
    tEntry.total++;
    if (q.status === 'correct') tEntry.correct++;
    else if (q.status === 'incorrect') tEntry.incorrect++;
    else tEntry.skipped++;

    let sEntry = subjectMap.get(subjectName);
    if (!sEntry) {
      sEntry = {
        subjectName,
        total: 0,
        correct: 0,
        incorrect: 0,
        skipped: 0,
        accuracy: 0,
      };
      subjectMap.set(subjectName, sEntry);
    }
    sEntry.total++;
    if (q.status === 'correct') sEntry.correct++;
    else if (q.status === 'incorrect') sEntry.incorrect++;
    else sEntry.skipped++;
  }

  const allTopics = Array.from(topicMap.values()).map((t) => ({
    ...t,
    accuracy: t.total > 0 ? round1((t.correct / t.total) * 100) : 0,
  }));

  const weakTopics = allTopics
    .filter((t) => t.accuracy < 65)
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);

  const strongTopics = allTopics
    .filter((t) => t.accuracy >= 75)
    .sort((a, b) => b.accuracy - a.accuracy || b.total - a.total);

  const subjectBreakdown = Array.from(subjectMap.values())
    .map((s) => ({
      ...s,
      accuracy: s.total > 0 ? round1((s.correct / s.total) * 100) : 0,
    }))
    .sort((a, b) => b.accuracy - a.accuracy);

  const improvementSuggestions: string[] = [];

  if (weakTopics.length > 0) {
    const topWeak = weakTopics
      .slice(0, 3)
      .map((t) => `${t.topic} (${t.accuracy}%)`)
      .join(', ');
    improvementSuggestions.push(
      `Focus revision on lower-scoring topics: ${topWeak}.`
    );
  } else if (questions.length > 0 && meta.percentage >= 80) {
    improvementSuggestions.push(
      'Strong mastery across tested topics — practice timed higher-difficulty sets to maintain consistency.'
    );
  }

  if (meta.skippedCount > 0 && meta.totalQuestions > 0) {
    const skippedPct = Math.round((meta.skippedCount / meta.totalQuestions) * 100);
    if (skippedPct >= 15) {
      improvementSuggestions.push(
        `You left ${meta.skippedCount} question(s) (${skippedPct}%) unattempted. Aim to review marked questions before final submission.`
      );
    }
  }

  if (meta.accuracy < 70 && meta.totalQuestions - meta.skippedCount > 0) {
    improvementSuggestions.push(
      `Overall attempt accuracy is ${meta.accuracy}%. Double-check tricky distractors before locking in options.`
    );
  }

  const totalAllowedSeconds = Math.max(60, meta.durationMinutes * 60);
  if (meta.timeTakenSeconds < totalAllowedSeconds * 0.35 && meta.percentage < 75) {
    improvementSuggestions.push(
      'You finished quickly with room to improve accuracy — use more of the allotted time to verify answers.'
    );
  } else if (meta.timeTakenSeconds >= totalAllowedSeconds * 0.95 && meta.skippedCount > 0) {
    improvementSuggestions.push(
      'Time ran close to the exam limit. Practice pacing at roughly 45–60 seconds per MCQ.'
    );
  }

  if (improvementSuggestions.length === 0) {
    improvementSuggestions.push(
      'Review each question explanation below to reinforce concepts and close any minor knowledge gaps.'
    );
  }

  return {
    weakTopics,
    strongTopics,
    subjectBreakdown,
    improvementSuggestions,
  };
}

export interface AnswerReviewFeedback {
  headline: string;
  showCorrectAnswer: boolean;
  explanationText: string;
}

/**
 * Generates consistent student-facing answer review feedback copy.
 */
export function buildAnswerReviewFeedback(
  status: 'correct' | 'incorrect' | 'skipped',
  explanation: string,
  allowAnswerReview: boolean
): AnswerReviewFeedback {
  const cleanExp = (explanation || '').trim();
  if (status === 'correct') {
    return {
      headline: 'Correct Answer — Well Done!',
      showCorrectAnswer: allowAnswerReview,
      explanationText:
        cleanExp ||
        'Your selected option matches the verified answer key.',
    };
  }
  if (status === 'incorrect') {
    return {
      headline: 'Incorrect Answer — Review Solution Below',
      showCorrectAnswer: allowAnswerReview,
      explanationText:
        cleanExp ||
        'Compare your selection with the verified correct answer above and revisit this topic.',
    };
  }
  return {
    headline: 'Question Unattempted',
    showCorrectAnswer: allowAnswerReview,
    explanationText:
      cleanExp ||
      'You skipped this question during the exam. Review the verified answer above for future practice.',
  };
}
