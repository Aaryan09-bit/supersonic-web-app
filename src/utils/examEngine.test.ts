import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTopicStats,
  evaluateExamAttempt,
  formatDuration,
  formatTimerClock,
  generateStudentCode,
  generateTeacherCode,
  identifyWeakTopics,
} from './examEngine';

test('evaluateExamAttempt computes standard score accurately without negative marking', () => {
  // Mirrors prompt example: 30 questions -> 24 correct, 4 incorrect, 2 skipped => 24/30 = 80%
  const questions = Array.from({ length: 30 }, (_, i) => ({
    questionId: i + 1,
    correctOption: 'A' as const,
  }));
  const answers = [
    ...Array.from({ length: 24 }, (_, i) => ({
      questionId: i + 1,
      selectedOption: 'A' as const,
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      questionId: 25 + i,
      selectedOption: 'B' as const,
    })),
  ];

  const result = evaluateExamAttempt(questions, answers, {
    marksPerQuestion: 1,
    negativeMarking: 0,
  });

  assert.equal(result.totalQuestions, 30);
  assert.equal(result.correctCount, 24);
  assert.equal(result.incorrectCount, 4);
  assert.equal(result.skippedCount, 2);
  assert.equal(result.marksObtained, 24);
  assert.equal(result.totalMarks, 30);
  assert.equal(result.percentage, 80);
  assert.equal(result.accuracy, 85.71);
});

test('evaluateExamAttempt applies optional negative marking and floors marks at zero', () => {
  const questions = [
    { questionId: 1, correctOption: 'A' as const },
    { questionId: 2, correctOption: 'B' as const },
    { questionId: 3, correctOption: 'C' as const },
    { questionId: 4, correctOption: 'D' as const },
  ];
  const answers = [
    { questionId: 1, selectedOption: 'A' as const }, // +2
    { questionId: 2, selectedOption: 'A' as const }, // -0.5
    { questionId: 3, selectedOption: 'A' as const }, // -0.5
    { questionId: 4, selectedOption: null },         // 0
  ];

  const result = evaluateExamAttempt(questions, answers, {
    marksPerQuestion: 2,
    negativeMarking: 0.5,
  });

  assert.equal(result.correctCount, 1);
  assert.equal(result.incorrectCount, 2);
  assert.equal(result.skippedCount, 1);
  assert.equal(result.marksObtained, 1);
  assert.equal(result.totalMarks, 8);
  assert.equal(result.percentage, 12.5);
  assert.equal(result.accuracy, 33.33);

  // All wrong should floor at 0 marks, not negative
  const allWrong = evaluateExamAttempt(
    questions,
    questions.map((q) => ({ questionId: q.questionId, selectedOption: 'A' as const })),
    { marksPerQuestion: 1, negativeMarking: 1 }
  );
  assert.equal(allWrong.marksObtained, 0);
  assert.equal(allWrong.percentage, 0);
});

test('computeTopicStats and identifyWeakTopics isolate struggling areas', () => {
  const stats = computeTopicStats([
    { subjectName: 'Python', topic: 'Loops', status: 'correct' },
    { subjectName: 'Python', topic: 'Loops', status: 'correct' },
    { subjectName: 'Networking', topic: 'OSI Model', status: 'incorrect' },
    { subjectName: 'Networking', topic: 'OSI Model', status: 'skipped' },
    { subjectName: 'Networking', topic: 'OSI Model', status: 'correct' },
  ]);

  assert.equal(stats.length, 2);
  assert.equal(stats[0].topic, 'OSI Model');
  assert.equal(stats[0].accuracy, 33.33);

  const weak = identifyWeakTopics(stats, 65);
  assert.equal(weak.length, 1);
  assert.equal(weak[0].topic, 'OSI Model');
});

test('ID and duration formatters produce consistent codes and clocks', () => {
  assert.equal(generateStudentCode(7, 2026), 'SSC-2026-007');
  assert.equal(generateTeacherCode(3), 'TCH-1003');
  assert.equal(formatDuration(125), '02m 05s');
  assert.equal(formatDuration(3665), '1h 01m 05s');
  assert.equal(formatTimerClock(599), '09:59');
});
