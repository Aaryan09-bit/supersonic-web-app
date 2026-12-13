import type { ExtractedDraftQuestion, OptionKey } from '../types.ts';

const VALID_KEYS = new Set<OptionKey>(['A', 'B', 'C', 'D']);

export function normalizeOptionKey(raw: string | null | undefined): OptionKey | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^OPTION\s+/i, '')
    .replace(/[^A-D]/g, '');
  if (cleaned.length >= 1 && VALID_KEYS.has(cleaned[0] as OptionKey)) {
    return cleaned[0] as OptionKey;
  }
  return null;
}

/**
 * Extracts question-number -> OptionKey mappings from an answer key block or text.
 * Supports formats like "1. A  2. C  3. B", "Q1: D", "1) (B)", "1 - C", etc.
 */
export function parseAnswerKeyText(rawText: string): Record<string, OptionKey> {
  const result: Record<string, OptionKey> = {};
  if (!rawText || !rawText.trim()) return result;

  const text = rawText.replace(/\r\n/g, '\n');

  // Match patterns like "Q1. A", "1) B", "12 - (C)", "15: D", "1. Option A"
  const pairRegex =
    /(?:^|[\s,;|])(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*(?:[.):\-–—=]|->)+\s*(?:Option\s*)?\(?([A-Da-d])\)?(?=$|[\s,;|.)])/gm;

  let match: RegExpExecArray | null;
  while ((match = pairRegex.exec(text)) !== null) {
    const num = String(parseInt(match[1], 10));
    const key = normalizeOptionKey(match[2]);
    if (num && key) {
      result[num] = key;
    }
  }

  return result;
}

/**
 * Parses plain text containing numbered MCQs with A-D options, optional inline answers,
 * optional explanations, and optional trailing answer-key section.
 */
export function parseMcqText(
  rawText: string,
  defaults: {
    subjectName?: string;
    chapter?: string;
    topic?: string;
    marksPerQuestion?: number;
    negativeMarking?: number;
  } = {}
): ExtractedDraftQuestion[] {
  const normalized = (rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const subjectName = defaults.subjectName || 'Computer Fundamentals';
  const chapter = defaults.chapter || 'General';
  const topic = defaults.topic || 'Fundamentals';
  const marks = defaults.marksPerQuestion ?? 1;
  const negativeMarks = defaults.negativeMarking ?? 0;

  // Separate optional trailing Answer Key section
  let bodyText = normalized;
  let trailingKeyMap: Record<string, OptionKey> = {};
  const keyHeadingMatch = normalized.match(
    /\n\s*(?:ANSWER\s*KEY|ANSWERS|CORRECT\s*ANSWERS)\s*[:\-]?\s*\n([\s\S]+)$/i
  );
  if (keyHeadingMatch && keyHeadingMatch.index !== undefined) {
    bodyText = normalized.slice(0, keyHeadingMatch.index).trim();
    trailingKeyMap = parseAnswerKeyText(keyHeadingMatch[1]);
  }

  // Split into numbered question chunks: "Q1.", "Q.1", "1.", "1)"
  const blockRegex =
    /(?:^|\n)\s*(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[.):\-]\s+([\s\S]*?)(?=(?:\n\s*(?:Q(?:uestion)?\.?\s*)?\d{1,4}\s*[.):\-]\s+)|$)/gi;

  const questions: ExtractedDraftQuestion[] = [];
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = blockRegex.exec(bodyText)) !== null) {
    const qNum = parseInt(match[1], 10) || seq + 1;
    const chunk = match[2].trim();
    if (!chunk) continue;

    // Extract inline explanation
    let working = chunk;
    let explanation = '';
    const expMatch = working.match(
      /(?:^|\n)\s*(?:Explanation|Solution|Hint|Reason)\s*[:\-]\s*([\s\S]+)$/i
    );
    if (expMatch && expMatch.index !== undefined) {
      explanation = expMatch[1].replace(/\s+/g, ' ').trim();
      working = working.slice(0, expMatch.index).trim();
    }

    // Extract inline answer
    let inlineAnswer: OptionKey | null = null;
    const ansMatch = working.match(
      /(?:^|\n)\s*(?:Answer|Ans|Correct\s*(?:Answer|Option)?)\s*[:\-]\s*(?:Option\s*)?\(?([A-Da-d])\)?[^\n]*/i
    );
    if (ansMatch && ansMatch.index !== undefined) {
      inlineAnswer = normalizeOptionKey(ansMatch[1]);
      working = (
        working.slice(0, ansMatch.index) +
        '\n' +
        working.slice(ansMatch.index + ansMatch[0].length)
      ).trim();
    }

    // Parse options (A)/(B)/(C)/(D) or A./B./C./D. or A)/B)/C)/D)
    const optionMarker =
      /(?:^|\n|\s{2,})\s*(?:\(([A-Da-d])\)|([A-Da-d])[.)])\s+/g;
    const positions: Array<{ key: OptionKey; start: number; textStart: number }> = [];
    let optMatch: RegExpExecArray | null;
    while ((optMatch = optionMarker.exec(working)) !== null) {
      const letter = (optMatch[1] || optMatch[2] || '').toUpperCase() as OptionKey;
      if (VALID_KEYS.has(letter)) {
        positions.push({
          key: letter,
          start: optMatch.index,
          textStart: optMatch.index + optMatch[0].length,
        });
      }
    }

    if (positions.length < 2) continue;

    const questionText = working.slice(0, positions[0].start).replace(/\s+/g, ' ').trim();
    if (!questionText) continue;

    const options: Record<OptionKey, string> = { A: '', B: '', C: '', D: '' };
    for (let i = 0; i < positions.length; i++) {
      const cur = positions[i];
      const end = i + 1 < positions.length ? positions[i + 1].start : working.length;
      const optVal = working.slice(cur.textStart, end).replace(/\s+/g, ' ').trim();
      if (!options[cur.key]) {
        options[cur.key] = optVal;
      }
    }

    const correctOption = inlineAnswer || trailingKeyMap[String(qNum)] || null;
    const warnings: string[] = [];
    if (!correctOption) {
      warnings.push('Missing answer key — please verify manually.');
    }
    if (!options.A || !options.B || !options.C || !options.D) {
      warnings.push('One or more options appear empty.');
    }

    seq++;
    questions.push({
      tempId: `txt-${Date.now()}-${seq}`,
      questionNumber: qNum,
      questionText,
      marks,
      negativeMarks,
      options,
      correctOption,
      explanation,
      explanationSource: explanation ? 'pdf' : 'manual',
      explanationStatus: 'approved',
      warnings,
      subjectName,
      chapter,
      topic,
      difficulty: 'medium',
    });
  }

  return questions;
}
