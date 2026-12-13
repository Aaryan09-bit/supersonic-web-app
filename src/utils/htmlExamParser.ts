import type {
  ExtractedDraftQuestion,
  HtmlImportSummaryDto,
  OptionKey,
} from '../types.ts';
import { normalizeOptionKey, parseAnswerKeyText, parseMcqText } from './pdfTextParser.ts';

export interface HtmlExamParseResult {
  detectedTitle: string;
  instructions: string[];
  questions: ExtractedDraftQuestion[];
  summary: HtmlImportSummaryDto;
  warnings: string[];
  sanitizedArchiveHtml: string;
}

const ENTITY_MAP: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&ndash;': '–',
  '&mdash;': '—',
  '&times;': '×',
  '&divide;': '÷',
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos|ndash|mdash|times|divide|#39);/gi, (m) => {
      return ENTITY_MAP[m.toLowerCase()] ?? m;
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    });
}

export function stripHtmlTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6]|section|article|blockquote)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Removes executable scripts, iframes, embeds, event handlers, and unsafe URL schemes.
 * Returns sanitized HTML and the count of stripped unsafe blocks/attributes.
 */
export function sanitizeExamHtml(rawHtml: string): {
  sanitizedHtml: string;
  removedCount: number;
} {
  let removedCount = 0;
  let html = String(rawHtml || '');

  const dangerousTagRegex =
    /<(script|style|iframe|object|embed|svg|form|link|meta|base)\b[^>]*>[\s\S]*?<\/\1>/gi;
  html = html.replace(dangerousTagRegex, () => {
    removedCount++;
    return '';
  });

  const selfClosingDangerousRegex =
    /<(script|iframe|object|embed|input|link|meta|base)\b[^>]*\/?>/gi;
  html = html.replace(selfClosingDangerousRegex, () => {
    removedCount++;
    return '';
  });

  // Strip inline on* event handlers (onclick, onerror, onload, etc.)
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => {
    removedCount++;
    return '';
  });

  // Neutralize javascript: / vbscript: href & src attributes
  html = html.replace(
    /\s+(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|file):[^"']*\2/gi,
    () => {
      removedCount++;
      return '';
    }
  );

  return { sanitizedHtml: html.trim(), removedCount };
}

function extractFirstSafeImageUrl(html: string): string {
  const imgMatch = html.match(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/i);
  if (!imgMatch) return '';
  const src = imgMatch[1].trim();
  if (
    /^https:\/\//i.test(src) ||
    /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(src) ||
    (src.startsWith('/api/') && !src.includes('..'))
  ) {
    return src;
  }
  return '';
}

function cleanLeadingQuestionNumber(text: string): {
  detectedNumber: number | null;
  cleaned: string;
} {
  const m = text.match(/^\s*(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[.):\-]\s+([\s\S]+)$/i);
  if (m) {
    return {
      detectedNumber: parseInt(m[1], 10),
      cleaned: m[2].trim(),
    };
  }
  return { detectedNumber: null, cleaned: text.trim() };
}

function parseSingleQuestionBlock(
  blockHtml: string,
  seqIndex: number,
  defaults: {
    sectionName: string;
    subjectName: string;
    chapter: string;
    marksPerQuestion: number;
    negativeMarking: number;
    trailingKeyMap: Record<string, OptionKey>;
  }
): ExtractedDraftQuestion | null {
  let workingHtml = blockHtml;

  // Detect optional data-question-number attribute
  let explicitNumber: number | null = null;
  const numAttr = blockHtml.match(/data-question-number\s*=\s*["'](\d+)["']/i);
  if (numAttr) {
    explicitNumber = parseInt(numAttr[1], 10);
  }

  // Extract explanation block (<p class="explanation">...</p> or <div class="solution">...</div>)
  let explanation = '';
  workingHtml = workingHtml.replace(
    /<(?:p|div|span)\b[^>]*class\s*=\s*["'][^"']*\b(?:explanation|solution|rationale)\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:p|div|span)>/gi,
    (_m, inner) => {
      const txt = stripHtmlTags(inner)
        .replace(/^(?:Explanation|Solution|Hint)\s*[:\-]\s*/i, '')
        .trim();
      if (txt) explanation = txt;
      return '';
    }
  );

  // Extract answer block (<p class="answer">Answer: C</p>)
  let correctOption: OptionKey | null = null;
  workingHtml = workingHtml.replace(
    /<(?:p|div|span)\b[^>]*class\s*=\s*["'][^"']*\b(?:answer|correct-answer|ans)\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:p|div|span)>/gi,
    (_m, inner) => {
      const txt = stripHtmlTags(inner);
      const ansMatch = txt.match(/(?:Answer|Ans|Correct(?:\s*Option)?)?\s*[:\-]?\s*\(?([A-Da-d])\)?/i);
      if (ansMatch) {
        correctOption = normalizeOptionKey(ansMatch[1]);
      }
      return '';
    }
  );

  // Extract options list (<ul class="options"> or <ol> or any <ul> with <li> items)
  const options: Record<OptionKey, string> = { A: '', B: '', C: '', D: '' };
  let optionsFound = 0;

  workingHtml = workingHtml.replace(
    /<(?:ul|ol)\b[^>]*>([\s\S]*?)<\/(?:ul|ol)>/gi,
    (fullMatch, listInner) => {
      const liMatches = Array.from(
        listInner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)
      ) as RegExpMatchArray[];
      if (liMatches.length >= 2 && liMatches.length <= 6 && optionsFound === 0) {
        const keys: OptionKey[] = ['A', 'B', 'C', 'D'];
        liMatches.slice(0, 4).forEach((li, idx) => {
          const rawItem = stripHtmlTags(li[1]);
          const labeled = rawItem.match(/^\s*(?:\(([A-Da-d])\)|([A-Da-d])[.):\-])\s+([\s\S]+)$/);
          if (labeled) {
            const k = (labeled[1] || labeled[2]).toUpperCase() as OptionKey;
            options[k] = labeled[3].trim();
          } else {
            options[keys[idx]] = rawItem;
          }
          optionsFound++;
        });
        return '';
      }
      return fullMatch;
    }
  );

  // Fallback: extract inline A-D options from text if no <ul>/<ol> options list existed
  let promptHtml = workingHtml.trim();
  if (optionsFound < 2) {
    const plain = stripHtmlTags(workingHtml);
    const parsedFromText = parseMcqText(`Q${explicitNumber || seqIndex}. ${plain}`, {
      subjectName: defaults.subjectName,
      chapter: defaults.chapter,
      marksPerQuestion: defaults.marksPerQuestion,
      negativeMarking: defaults.negativeMarking,
    });
    if (parsedFromText.length > 0) {
      const first = parsedFromText[0];
      return {
        ...first,
        tempId: `html-${Date.now()}-${seqIndex}`,
        questionNumber: explicitNumber || first.questionNumber || seqIndex,
        sectionName: defaults.sectionName,
        correctOption: correctOption || first.correctOption || defaults.trailingKeyMap[String(explicitNumber || seqIndex)] || null,
        explanation: explanation || first.explanation,
        explanationSource: 'html',
        explanationStatus: 'approved',
      };
    }
    return null;
  }

  // Also check if an inline Answer: X or Explanation: ... remained in prompt text
  const plainPromptRaw = stripHtmlTags(promptHtml);
  let plainPrompt = plainPromptRaw;

  if (!explanation) {
    const expInline = plainPrompt.match(/(?:^|\n)\s*(?:Explanation|Solution)\s*[:\-]\s*([\s\S]+)$/i);
    if (expInline && expInline.index !== undefined) {
      explanation = expInline[1].trim();
      plainPrompt = plainPrompt.slice(0, expInline.index).trim();
    }
  }
  if (!correctOption) {
    const ansInline = plainPrompt.match(/(?:^|\n)\s*(?:Answer|Ans)\s*[:\-]\s*\(?([A-Da-d])\)?/i);
    if (ansInline) {
      correctOption = normalizeOptionKey(ansInline[1]);
      plainPrompt = plainPrompt.replace(ansInline[0], '').trim();
    }
  }

  const { detectedNumber, cleaned } = cleanLeadingQuestionNumber(plainPrompt);
  const questionNumber = explicitNumber || detectedNumber || seqIndex;
  const finalCorrect =
    correctOption || defaults.trailingKeyMap[String(questionNumber)] || null;

  // Strip outer wrapper div if present and keep clean rich HTML when tables/sup/sub/img/code exist
  const hasRich = /<(?:table|sup|sub|strong|em|b|i|u|code|pre|img|br)\b/i.test(promptHtml);
  const imageUrl = extractFirstSafeImageUrl(promptHtml);

  const warnings: string[] = [];
  if (!finalCorrect) {
    warnings.push(`Q${questionNumber}: Missing verified answer key.`);
  }
  if (!options.A || !options.B || !options.C || !options.D) {
    warnings.push(`Q${questionNumber}: Incomplete option set (A–D).`);
  }

  return {
    tempId: `html-${Date.now()}-${seqIndex}`,
    questionNumber,
    questionText: cleaned || plainPrompt,
    questionHtml: hasRich ? promptHtml : '',
    imageUrl,
    sectionName: defaults.sectionName,
    marks: defaults.marksPerQuestion,
    negativeMarks: defaults.negativeMarking,
    options,
    correctOption: finalCorrect,
    explanation,
    explanationSource: explanation ? 'html' : 'manual',
    explanationStatus: 'approved',
    warnings,
    subjectName: defaults.subjectName,
    chapter: defaults.chapter,
    topic: defaults.sectionName || defaults.chapter || 'General',
    difficulty: 'medium',
  };
}

/**
 * Sanitizes and parses a full HTML examination paper into structured MCQs,
 * preserving safe rich HTML (tables, superscripts/subscripts, safe images),
 * instructions, sections, answer keys, explanations, and audit summary.
 */
export function parseHtmlExamPaper(
  rawHtml: string,
  options: {
    subjectName?: string;
    chapter?: string;
    marksPerQuestion?: number;
    negativeMarking?: number;
  } = {}
): HtmlExamParseResult {
  const { sanitizedHtml, removedCount } = sanitizeExamHtml(rawHtml);

  const subjectName = options.subjectName || 'Computer Fundamentals';
  const chapter = options.chapter || 'General';
  const marksPerQuestion = options.marksPerQuestion ?? 1;
  const negativeMarking = options.negativeMarking ?? 0;

  // Extract <title> or <h1>
  let detectedTitle = '';
  const titleMatch = sanitizedHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    detectedTitle = stripHtmlTags(titleMatch[1]);
  }
  if (!detectedTitle) {
    const h1Match = sanitizedHtml.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match) detectedTitle = stripHtmlTags(h1Match[1]);
  }

  // Extract body content if present
  const bodyMatch = sanitizedHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1] : sanitizedHtml;

  // Extract instructions blocks
  const instructions: string[] = [];
  const instrRegex =
    /<(?:div|p|section)\b[^>]*class\s*=\s*["'][^"']*\binstructions?\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|p|section)>/gi;
  let im: RegExpExecArray | null;
  while ((im = instrRegex.exec(bodyHtml)) !== null) {
    const text = stripHtmlTags(im[1]);
    if (text) instructions.push(text);
  }

  // Detect trailing answer-key container if present
  let trailingKeyMap: Record<string, OptionKey> = {};
  const keyDivMatch = bodyHtml.match(
    /<(?:div|section|table)\b[^>]*class\s*=\s*["'][^"']*\b(?:answer-key|answerkey|keys)\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|section|table)>/i
  );
  if (keyDivMatch) {
    trailingKeyMap = parseAnswerKeyText(stripHtmlTags(keyDivMatch[1]));
  }

  // Track sections (<h2> / <h3>) and structured question blocks (<div|article|section class="...question...">)
  const sectionsDetected: string[] = [];
  const questions: ExtractedDraftQuestion[] = [];
  const warnings: string[] = [];

  // Scan sequentially for section headings and .question / .mcq containers
  const tokenRegex =
    /<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>|<(div|article|li)\b[^>]*class\s*=\s*["'][^"']*\b(?:question|mcq|question-card|question-item)\b[^"']*["'][^>]*>([\s\S]*?)<\/\2>/gi;

  let currentSection = '';
  let tokenMatch: RegExpExecArray | null;
  let seq = 0;

  while ((tokenMatch = tokenRegex.exec(bodyHtml)) !== null) {
    if (tokenMatch[1] !== undefined) {
      const heading = stripHtmlTags(tokenMatch[1]);
      if (heading) {
        currentSection = heading;
        if (!sectionsDetected.includes(heading)) {
          sectionsDetected.push(heading);
        }
      }
    } else if (tokenMatch[3] !== undefined) {
      seq++;
      const fullTag = tokenMatch[0];
      const parsed = parseSingleQuestionBlock(fullTag, seq, {
        sectionName: currentSection,
        subjectName,
        chapter,
        marksPerQuestion,
        negativeMarking,
        trailingKeyMap,
      });
      if (parsed) {
        questions.push(parsed);
      }
    }
  }

  // Fallback: if no .question containers matched, parse plain text extracted from bodyHtml
  if (questions.length === 0) {
    const plainBody = stripHtmlTags(bodyHtml);
    const textParsed = parseMcqText(plainBody, {
      subjectName,
      chapter,
      marksPerQuestion,
      negativeMarking,
    });
    for (const q of textParsed) {
      questions.push({
        ...q,
        sectionName: sectionsDetected[0] || '',
        explanationSource: q.explanation ? 'html' : 'manual',
      });
    }
  }

  // Audit duplicates, gaps, and missing keys
  const seenNumbers = new Set<number>();
  const duplicateNumbers: number[] = [];
  let verifiedCount = 0;
  let errorCount = 0;

  for (const q of questions) {
    if (seenNumbers.has(q.questionNumber)) {
      if (!duplicateNumbers.includes(q.questionNumber)) {
        duplicateNumbers.push(q.questionNumber);
      }
    } else {
      seenNumbers.add(q.questionNumber);
    }
    if (q.correctOption) verifiedCount++;
    if (!q.options.A || !q.options.B || !q.options.C || !q.options.D) {
      errorCount++;
    }
  }

  const missingNumbers: number[] = [];
  if (questions.length > 0) {
    const maxNum = Math.max(...questions.map((q) => q.questionNumber));
    if (maxNum <= questions.length + 25) {
      for (let i = 1; i <= maxNum; i++) {
        if (!seenNumbers.has(i)) missingNumbers.push(i);
      }
    }
  }

  if (removedCount > 0) {
    warnings.push(
      `Security sanitizer removed ${removedCount} potentially unsafe script/style/event element(s).`
    );
  }
  if (duplicateNumbers.length > 0) {
    warnings.push(`Duplicate question number(s) detected: Q${duplicateNumbers.join(', Q')}.`);
  }
  if (missingNumbers.length > 0) {
    warnings.push(`Skipped question number(s) in sequence: Q${missingNumbers.slice(0, 10).join(', Q')}.`);
  }
  const missingKeyCount = questions.length - verifiedCount;
  if (missingKeyCount > 0) {
    warnings.push(
      `${missingKeyCount} question(s) are missing answer keys and require manual verification before publishing.`
    );
  }

  const summary: HtmlImportSummaryDto = {
    totalDetected: questions.length,
    mcqCount: questions.length,
    verifiedAnswerKeyCount: verifiedCount,
    missingAnswerKeyCount: missingKeyCount,
    errorCount,
    duplicateNumbers,
    missingNumbers,
    sectionsDetected,
    sanitizedScriptsRemoved: removedCount,
  };

  return {
    detectedTitle,
    instructions,
    questions,
    summary,
    warnings,
    sanitizedArchiveHtml: sanitizedHtml,
  };
}
