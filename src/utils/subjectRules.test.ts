import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSubjectCode,
  evaluateSubjectDeletion,
  filterSubjectQuestions,
  extractDistinctChaptersAndTopics,
  selectFirstNQuestionIds,
} from './subjectRules';

test('generateSubjectCode creates deterministic unique codes and avoids collisions', () => {
  assert.equal(generateSubjectCode('Cloud Computing', []), 'CLCO');
  assert.equal(generateSubjectCode('Data Structures Algorithms', []), 'DSA');
  assert.equal(generateSubjectCode('Python', []), 'PYTH');
  assert.equal(generateSubjectCode('Python', ['PYTH', 'PYTH2']), 'PYTH3');
});

test('evaluateSubjectDeletion allows hard delete only when zero historical records exist', () => {
  const safe = evaluateSubjectDeletion({
    questionCount: 0,
    examCount: 0,
    resultCount: 0,
  });
  assert.equal(safe.canHardDelete, true);
  assert.equal(safe.recommendedAction, 'delete');

  const blocked = evaluateSubjectDeletion({
    questionCount: 14,
    examCount: 2,
    resultCount: 19,
  });
  assert.equal(blocked.canHardDelete, false);
  assert.equal(blocked.recommendedAction, 'archive');
  assert.ok(blocked.reason.includes('14 questions'));
  assert.ok(blocked.reason.includes('2 examinations'));
  assert.ok(blocked.reason.includes('19 student results'));
});

test('filterSubjectQuestions and extractDistinctChaptersAndTopics isolate subject/chapter/topic questions', () => {
  const sample = [
    { id: 1, subjectId: 10, bankId: 1, chapter: 'Basics', topic: 'CPU' },
    { id: 2, subjectId: 10, bankId: 1, chapter: 'Basics', topic: 'RAM' },
    { id: 3, subjectId: 10, bankId: 2, chapter: 'Networks', topic: 'TCP/IP' },
    { id: 4, subjectId: 20, bankId: 3, chapter: 'Syntax', topic: 'Loops' },
  ];

  const sub10 = filterSubjectQuestions(sample, { subjectId: 10 });
  assert.deepEqual(
    sub10.map((q) => q.id),
    [1, 2, 3]
  );

  const basicsCpu = filterSubjectQuestions(sample, {
    subjectId: 10,
    chapter: 'Basics',
    topic: 'CPU',
  });
  assert.deepEqual(
    basicsCpu.map((q) => q.id),
    [1]
  );

  const meta = extractDistinctChaptersAndTopics(sample, 10, 'Basics');
  assert.deepEqual(meta.chapters, ['Basics', 'Networks']);
  assert.deepEqual(meta.topics, ['CPU', 'RAM']);

  assert.deepEqual(selectFirstNQuestionIds(sub10, 2), [1, 2]);
  assert.deepEqual(selectFirstNQuestionIds(sub10, 50), [1, 2, 3]);
});
