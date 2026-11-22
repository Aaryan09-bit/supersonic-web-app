import { GoogleGenAI, Type } from '@google/genai';
import type { ExtractedDraftQuestion, OptionKey, DifficultyLevel } from '../types.ts';

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets to enable PDF OCR extraction.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const extractionResponseSchema = {
  type: Type.ARRAY,
  description:
    'All multiple-choice examination questions extracted from the provided PDF or text document.',
  items: {
    type: Type.OBJECT,
    properties: {
      questionNumber: {
        type: Type.INTEGER,
        description: 'Sequential question number from the document.',
      },
      questionText: {
        type: Type.STRING,
        description: 'The complete, clean question prompt text.',
      },
      optionA: {
        type: Type.STRING,
        description: 'Text of option A without the leading label.',
      },
      optionB: {
        type: Type.STRING,
        description: 'Text of option B without the leading label.',
      },
      optionC: {
        type: Type.STRING,
        description: 'Text of option C without the leading label.',
      },
      optionD: {
        type: Type.STRING,
        description: 'Text of option D without the leading label.',
      },
      correctOption: {
        type: Type.STRING,
        description:
          'Single uppercase letter "A", "B", "C", or "D" if an answer key is present in the document, or empty string "" if missing.',
      },
      explanation: {
        type: Type.STRING,
        description:
          'Explanation from the document if provided, or empty string if absent.',
      },
      subjectName: {
        type: Type.STRING,
        description:
          'Best matching computer education subject (e.g., Computer Fundamentals, MS Office & Excel, Python & C Programming, Web Development, Tally Prime & GST, Networking & Security).',
      },
      chapter: {
        type: Type.STRING,
        description: 'Chapter name or concise grouping for the question.',
      },
      topic: {
        type: Type.STRING,
        description: 'Specific sub-topic tested by the question.',
      },
      difficulty: {
        type: Type.STRING,
        description: 'Estimated difficulty: "easy", "medium", or "hard".',
      },
    },
    required: [
      'questionNumber',
      'questionText',
      'optionA',
      'optionB',
      'optionC',
      'optionD',
    ],
  },
};

function normalizeExtractedQuestions(
  rawList: any[],
  defaultSubject: string
): ExtractedDraftQuestion[] {
  const validOptions = new Set<OptionKey>(['A', 'B', 'C', 'D']);
  const validDiff = new Set<DifficultyLevel>(['easy', 'medium', 'hard']);

  return rawList
    .filter((item) => item && typeof item.questionText === 'string' && item.questionText.trim().length > 3)
    .map((item, idx) => {
      const rawCorrect =
        typeof item.correctOption === 'string'
          ? item.correctOption.trim().toUpperCase().slice(0, 1)
          : '';
      const correctOption = validOptions.has(rawCorrect as OptionKey)
        ? (rawCorrect as OptionKey)
        : null;
      const rawDiff =
        typeof item.difficulty === 'string'
          ? item.difficulty.trim().toLowerCase()
          : 'medium';
      const difficulty: DifficultyLevel = validDiff.has(rawDiff as DifficultyLevel)
        ? (rawDiff as DifficultyLevel)
        : 'medium';

      return {
        tempId: `draft-${Date.now()}-${idx + 1}`,
        questionNumber:
          typeof item.questionNumber === 'number' && item.questionNumber > 0
            ? Math.floor(item.questionNumber)
            : idx + 1,
        questionText: String(item.questionText).trim(),
        options: {
          A: String(item.optionA ?? '').trim(),
          B: String(item.optionB ?? '').trim(),
          C: String(item.optionC ?? '').trim(),
          D: String(item.optionD ?? '').trim(),
        },
        correctOption,
        explanation: String(item.explanation ?? '').trim(),
        subjectName:
          typeof item.subjectName === 'string' && item.subjectName.trim()
            ? item.subjectName.trim()
            : defaultSubject,
        chapter:
          typeof item.chapter === 'string' && item.chapter.trim()
            ? item.chapter.trim()
            : 'Extracted Bank',
        topic:
          typeof item.topic === 'string' && item.topic.trim()
            ? item.topic.trim()
            : 'General',
        difficulty,
      };
    });
}

export async function extractQuestionsFromPdfBuffer(
  pdfBuffer: Buffer,
  fileName: string,
  defaultSubject = 'Computer Fundamentals',
  availableSubjects: string[] = []
): Promise<ExtractedDraftQuestion[]> {
  // Validate PDF magic header (%PDF-)
  const header = pdfBuffer.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    throw new Error('Uploaded file is not a valid PDF document.');
  }

  const ai = getGeminiClient();
  const base64Data = pdfBuffer.toString('base64');
  const subjectHint =
    availableSubjects.length > 0
      ? `Choose subjectName from this list when possible: ${availableSubjects.join(', ')}. Default to "${defaultSubject}".`
      : `Default subjectName to "${defaultSubject}".`;

  const prompt = [
    `You are an examination question bank parser for Super Sonic Computers Education.`,
    `Carefully read the attached PDF document ("${fileName}"). If pages are scanned images, perform full OCR accurately.`,
    `Extract every multiple-choice question (MCQ), including question number, clean question text, and options A, B, C, and D.`,
    `If an answer key is included anywhere in the PDF (inline, highlighted, or in an answer table at the end), map it to correctOption ("A", "B", "C", or "D").`,
    `If NO answer key is present in the PDF for a question, set correctOption to "" (empty string) so the administrator can verify and set it manually.`,
    `Extract any provided explanation, and classify chapter, topic, and difficulty ("easy", "medium", or "hard").`,
    subjectHint,
    `Return ONLY valid JSON matching the schema.`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: base64Data,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: extractionResponseSchema,
    },
  });

  const rawText = (response.text ?? '[]').trim();
  const parsed = JSON.parse(rawText);
  if (!Array.isArray(parsed)) {
    throw new Error('Could not parse structured questions from the PDF.');
  }
  return normalizeExtractedQuestions(parsed, defaultSubject);
}

export async function extractQuestionsFromRawText(
  rawTextInput: string,
  defaultSubject = 'Computer Fundamentals',
  availableSubjects: string[] = []
): Promise<ExtractedDraftQuestion[]> {
  const ai = getGeminiClient();
  const subjectHint =
    availableSubjects.length > 0
      ? `Choose subjectName from: ${availableSubjects.join(', ')}. Default to "${defaultSubject}".`
      : `Default subjectName to "${defaultSubject}".`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Extract all multiple-choice examination questions from the text below into structured JSON.\nIf an answer key is missing for a question, leave correctOption as "".\n${subjectHint}\n\n---\n${rawTextInput}`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: extractionResponseSchema,
    },
  });

  const rawText = (response.text ?? '[]').trim();
  const parsed = JSON.parse(rawText);
  if (!Array.isArray(parsed)) {
    throw new Error('Could not parse structured questions from text.');
  }
  return normalizeExtractedQuestions(parsed, defaultSubject);
}
