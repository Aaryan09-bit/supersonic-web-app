export type SubjectStatus = 'active' | 'inactive' | 'archived';

export const SUBJECT_COURSES = [
  'All Courses',
  'DCA',
  'ADCA',
  'Python & Data Science',
  'Full-Stack Web Dev',
  'Tally Prime & GST',
  'CCC & Office Automation',
  'Networking & Cyber Security',
] as const;

export const SUBJECT_ICON_OPTIONS = [
  { key: 'monitor', label: 'Computer Fundamentals' },
  { key: 'code', label: 'Programming & Code' },
  { key: 'database', label: 'Database & SQL' },
  { key: 'globe', label: 'Web & Internet' },
  { key: 'shield', label: 'Cyber Security' },
  { key: 'calculator', label: 'Accounting & Tally' },
  { key: 'cpu', label: 'Hardware & Systems' },
  { key: 'terminal', label: 'CLI & Scripting' },
  { key: 'layers', label: 'Office Automation' },
  { key: 'book-open', label: 'General Theory' },
] as const;

export type SubjectIconKey = (typeof SUBJECT_ICON_OPTIONS)[number]['key'];

export interface SubjectHistoricalCounts {
  questionCount: number;
  examCount: number;
  resultCount: number;
}

export interface SubjectDeleteEvaluation {
  canHardDelete: boolean;
  recommendedAction: 'delete' | 'archive';
  reason: string;
}

/**
 * Auto-generates a clean, unique uppercase Subject Code when the admin leaves
 * the optional Subject Code field blank.
 */
export function generateSubjectCode(
  subjectName: string,
  existingCodes: Iterable<string> = []
): string {
  const existing = new Set(
    Array.from(existingCodes).map((c) => c.trim().toUpperCase())
  );
  const words = subjectName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let base = '';
  if (words.length >= 2) {
    base = words
      .slice(0, 4)
      .map((w) => w[0])
      .join('');
    if (base.length < 3 && words[0].length >= 2) {
      base = (words[0].slice(0, 2) + words[1].slice(0, 2)).slice(0, 4);
    }
  } else if (words.length === 1) {
    base = words[0].slice(0, 4);
  } else {
    base = 'SUB';
  }

  if (base.length < 2) base = `${base}SUB`.slice(0, 3);
  if (!existing.has(base)) return base;

  let suffix = 2;
  while (existing.has(`${base}${suffix}`)) {
    suffix++;
  }
  return `${base}${suffix}`;
}

/**
 * Enforces Section 13.C safety rule:
 * Subjects with any linked questions, examinations, or student results must NEVER
 * be permanently deleted; instead guide the admin to deactivate or archive them.
 */
export function evaluateSubjectDeletion(
  counts: SubjectHistoricalCounts
): SubjectDeleteEvaluation {
  const q = Math.max(0, Number(counts.questionCount || 0));
  const e = Math.max(0, Number(counts.examCount || 0));
  const r = Math.max(0, Number(counts.resultCount || 0));

  if (q === 0 && e === 0 && r === 0) {
    return {
      canHardDelete: true,
      recommendedAction: 'delete',
      reason: 'This subject has no linked questions, examinations, or student results and can be safely deleted.',
    };
  }

  const parts: string[] = [];
  if (q > 0) parts.push(`${q} question${q === 1 ? '' : 's'}`);
  if (e > 0) parts.push(`${e} examination${e === 1 ? '' : 's'}`);
  if (r > 0) parts.push(`${r} student result${r === 1 ? '' : 's'}`);

  return {
    canHardDelete: false,
    recommendedAction: 'archive',
    reason: `This subject contains ${parts.join(', ')}. Permanent deletion is blocked to preserve historical academic records — deactivate or archive it instead.`,
  };
}

export interface FilterableQuestion {
  id: number;
  subjectId: number;
  bankId: number | null;
  chapter: string;
  topic: string;
}

/**
 * Filters question bank entries for subject-wise examination creation.
 */
export function filterSubjectQuestions<T extends FilterableQuestion>(
  questions: T[],
  criteria: {
    subjectId?: number | string | null;
    chapter?: string;
    topic?: string;
    bankId?: number | string | null;
  }
): T[] {
  const subId = criteria.subjectId ? String(criteria.subjectId) : '';
  const bankId = criteria.bankId ? String(criteria.bankId) : '';
  const chapter = (criteria.chapter || '').trim().toLowerCase();
  const topic = (criteria.topic || '').trim().toLowerCase();

  return questions.filter((q) => {
    if (subId && String(q.subjectId) !== subId) return false;
    if (bankId && String(q.bankId ?? '') !== bankId) return false;
    if (chapter && q.chapter.trim().toLowerCase() !== chapter) return false;
    if (topic && q.topic.trim().toLowerCase() !== topic) return false;
    return true;
  });
}

export function extractDistinctChaptersAndTopics<T extends FilterableQuestion>(
  questions: T[],
  subjectId?: number | string | null,
  selectedChapter?: string
): { chapters: string[]; topics: string[] } {
  const subjectQs = filterSubjectQuestions(questions, { subjectId });
  const chapterSet = new Set<string>();
  for (const q of subjectQs) {
    if (q.chapter?.trim()) chapterSet.add(q.chapter.trim());
  }

  const topicSource = selectedChapter
    ? subjectQs.filter(
        (q) => q.chapter.trim().toLowerCase() === selectedChapter.trim().toLowerCase()
      )
    : subjectQs;
  const topicSet = new Set<string>();
  for (const q of topicSource) {
    if (q.topic?.trim()) topicSet.add(q.topic.trim());
  }

  return {
    chapters: Array.from(chapterSet).sort((a, b) => a.localeCompare(b)),
    topics: Array.from(topicSet).sort((a, b) => a.localeCompare(b)),
  };
}

export function selectFirstNQuestionIds<T extends { id: number }>(
  questions: T[],
  count: number
): number[] {
  const n = Math.max(0, Math.min(questions.length, Math.floor(count)));
  return questions.slice(0, n).map((q) => q.id);
}
