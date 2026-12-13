import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnswerReviewFeedback,
  computeAttemptInsights,
  validateExamAnswerKeysForPublish,
} from './examAnalytics';
import type { QuestionAnswerBreakdown } from '../types';

test('validateExamAnswerKeysForPublish blocks publishing when keys are missing', () => {
  const result = validateExamAnswerKeysForPublish([
    { questionNumber: 1, correctOption: 'A' },
    { questionNumber: 2, correctOption: null },
    { questionNumber: 3, correctOption: 'D' },
  ]);
  assert.equal(result.canPublish, false);
  assert.equal(result.verifiedCount, 2);
  assert.equal(result.missingCount, 1);
  assert.deepEqual(result.missingNumbers, [2]);
});

test('validateExamAnswerKeysForPublish allows publishing when all keys are valid A-D', () => {
  const result = validateExamAnswerKeysForPublish([
    { questionNumber: 1, correctOption: 'A' },
    { questionNumber: 2, correctOption: 'B' },
    { questionNumber: 3, correctOption: 'C' },
  ]);
  assert.equal(result.canPublish, true);
  assert.equal(result.verifiedCount, 3);
  assert.equal(result.missingCount, 0);
});

test('computeAttemptInsights identifies weak topics, strong topics, and actionable suggestions', () => {
  const sampleQuestions: QuestionAnswerBreakdown[] = [
    {
      questionId: 1,
      questionOrder: 1,
      questionText: 'Q1',
      subjectName: 'MS Office & Excel',
      chapter: 'Formulas',
      topic: 'VLOOKUP',
      difficulty: 'medium',
      options: [],
      selectedOption: 'A',
      correctOption: 'B',
      status: 'incorrect',
      marksAwarded: 0,
      explanation: 'Use VLOOKUP for vertical lookup.',
      isMarkedForReview: false,
    },
    {
      questionId: 2,
      questionOrder: 2,
      questionText: 'Q2',
      subjectName: 'MS Office & Excel',
      chapter: 'Formulas',
      topic: 'VLOOKUP',
      difficulty: 'medium',
      options: [],
      selectedOption: null,
      correctOption: 'C',
      status: 'skipped',
      marksAwarded: 0,
      explanation: '',
      isMarkedForReview: false,
    },
    {
      questionId: 3,
      questionOrder: 3,
      questionText: 'Q3',
      subjectName: 'Computer Fundamentals',
      chapter: 'Memory',
      topic: 'RAM & ROM',
      difficulty: 'easy',
      options: [],
      selectedOption: 'B',
      correctOption: 'B',
      status: 'correct',
      marksAwarded: 1,
      explanation: 'RAM is volatile.',
      isMarkedForReview: false,
    },
  ];

  const insights = computeAttemptInsights(sampleQuestions, {
    percentage: 33.3,
    accuracy: 50,
    skippedCount: 1,
    totalQuestions: 3,
    timeTakenSeconds: 120,
    durationMinutes: 20,
  });

  assert.equal(insights.weakTopics.length, 1);
  assert.equal(insights.weakTopics[0].topic, 'VLOOKUP');
  assert.equal(insights.strongTopics.length, 1);
  assert.equal(insights.strongTopics[0].topic, 'RAM & ROM');
  assert.ok(insights.improvementSuggestions.length >= 2);
});

test('buildAnswerReviewFeedback returns tailored headlines and fallback explanations', () => {
  const correct = buildAnswerReviewFeedback('correct', 'Custom explanation', true);
  assert.match(correct.headline, /Correct/i);
  assert.equal(correct.explanationText, 'Custom explanation');

  const skipped = buildAnswerReviewFeedback('skipped', '', false);
  assert.equal(skipped.showCorrectAnswer, false);
  assert.match(skipped.headline, /Unattempted/i);
});
