import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { GoogleGenAI, Type } from '@google/genai';
import { sqlite, runWithDbRetry } from './db.ts';
import {
  requireAuth,
  requireRole,
  verifySessionToken,
  signResourceAccessToken,
  verifyResourceAccessToken,
  type AuthedRequest,
} from './auth.ts';
import {
  attachAdminContext,
  enforceRecordOwnership,
  getEffectiveAdminId,
  loadAdminContext,
  requireAdminPermission,
} from './adminRbacService.ts';
import { resolveWorkspaceContext } from '../utils/adminRbac.ts';
import { appCache } from './cache.ts';
import { recordAuditEvent } from './auditService.ts';
import { extractQuestionsFromPdfBuffer } from './pdfExtractor.ts';
import { getBuiltInPdfLibrary } from './seedAttachedPdfs.ts';
import { parseHtmlExamPaper } from '../utils/htmlExamParser.ts';
import { normalizeOptionKey, parseAnswerKeyText, parseMcqText } from '../utils/pdfTextParser.ts';
import { validateExamAnswerKeysForPublish } from '../utils/examAnalytics.ts';
import { round2 } from '../utils/examEngine.ts';
import type {
  DifficultyLevel,
  ExtractedDraftQuestion,
  HtmlImportHistoryRecord,
  OptionKey,
  QuestionRecord,
} from '../types.ts';

const VALID_OPTIONS = new Set<OptionKey>(['A', 'B', 'C', 'D']);
const VALID_DIFF = new Set<DifficultyLevel>(['easy', 'medium', 'hard']);

const multiPdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf') ||
      file.mimetype === 'text/plain' ||
      file.originalname.toLowerCase().endsWith('.txt');
    if (!ok) {
      cb(new Error('Only PDF (.pdf) or plain text (.txt) files are supported.'));
      return;
    }
    cb(null, true);
  },
});

const htmlUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 6 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    const ok =
      file.mimetype === 'text/html' ||
      file.mimetype === 'text/plain' ||
      lower.endsWith('.html') ||
      lower.endsWith('.htm');
    if (!ok) {
      cb(new Error('Only HTML files (.html, .htm) are supported.'));
      return;
    }
    cb(null, true);
  },
});

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 4 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const allowed = new Set([
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      'image/gif',
    ]);
    if (!allowed.has(file.mimetype)) {
      cb(new Error('Only PNG, JPEG, WebP, and GIF images are supported.'));
      return;
    }
    cb(null, true);
  },
});

function getOptionalGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function invalidateExamCaches() {
  appCache.invalidatePrefix('admin:dashboard');
  appCache.invalidatePrefix('exam:bundle:');
  appCache.invalidatePrefix('student:analytics:');
  appCache.invalidatePrefix('teacher:dashboard:');
}

function validateWorkspaceStudentIds(studentIds: number[], workspaceAdminId: number): boolean {
  if (studentIds.length === 0) return true;
  const uniqueIds = Array.from(new Set(studentIds));
  const ph = uniqueIds.map(() => '?').join(',');
  const row = sqlite
    .prepare(`SELECT COUNT(*) as c FROM students WHERE id IN (${ph}) AND admin_id = ?`)
    .get(...uniqueIds, workspaceAdminId) as { c: number };
  return Number(row?.c || 0) === uniqueIds.length;
}

function sanitizeDraftQuestions(
  rawQuestions: any[],
  defaults: {
    subjectName: string;
    chapter: string;
    topic: string;
    marksPerQuestion: number;
    negativeMarking: number;
  }
): ExtractedDraftQuestion[] {
  if (!Array.isArray(rawQuestions)) return [];
  return rawQuestions
    .filter((q) => q && typeof q.questionText === 'string' && q.questionText.trim().length > 0)
    .map((q, idx) => {
      const opts = q.options || {};
      const correctOption = normalizeOptionKey(q.correctOption);
      const rawDiff = String(q.difficulty || 'medium').toLowerCase() as DifficultyLevel;
      const difficulty: DifficultyLevel = VALID_DIFF.has(rawDiff) ? rawDiff : 'medium';
      const rawSource = String(q.explanationSource || 'manual').toLowerCase();
      const explanationSource = (['manual', 'pdf', 'html', 'ai'].includes(rawSource)
        ? rawSource
        : 'manual') as 'manual' | 'pdf' | 'html' | 'ai';
      const rawStatus = String(q.explanationStatus || 'approved').toLowerCase();
      const explanationStatus = (['approved', 'pending', 'rejected'].includes(rawStatus)
        ? rawStatus
        : 'approved') as 'approved' | 'pending' | 'rejected';

      return {
        tempId: String(q.tempId || `q-${Date.now()}-${idx + 1}`),
        questionNumber:
          typeof q.questionNumber === 'number' && q.questionNumber > 0
            ? Math.floor(q.questionNumber)
            : idx + 1,
        questionText: String(q.questionText).trim(),
        questionHtml: typeof q.questionHtml === 'string' ? q.questionHtml : '',
        imageUrl: typeof q.imageUrl === 'string' ? q.imageUrl.trim() : '',
        sectionName: typeof q.sectionName === 'string' ? q.sectionName.trim() : '',
        marks: Math.max(0.25, Number(q.marks ?? defaults.marksPerQuestion) || 1),
        negativeMarks: Math.max(0, Number(q.negativeMarks ?? defaults.negativeMarking) || 0),
        options: {
          A: String(opts.A ?? '').trim(),
          B: String(opts.B ?? '').trim(),
          C: String(opts.C ?? '').trim(),
          D: String(opts.D ?? '').trim(),
        },
        correctOption,
        explanation: String(q.explanation ?? '').trim(),
        explanationSource,
        explanationStatus,
        subjectName: String(q.subjectName || defaults.subjectName).trim() || defaults.subjectName,
        chapter: String(q.chapter || defaults.chapter).trim() || defaults.chapter,
        topic: String(q.topic || defaults.topic).trim() || defaults.topic,
        difficulty,
      };
    });
}

function loadBankQuestionsAsDrafts(
  bankId: number,
  marksPerQuestion: number
): ExtractedDraftQuestion[] {
  const rows = sqlite
    .prepare(
      `SELECT q.id, q.question_number, q.question_text, q.question_html, q.image_url,
              q.section_name, q.marks, q.negative_marks, q.chapter, q.topic, q.difficulty,
              q.correct_option, q.explanation, sub.name as subject_name,
              qe.explanation_text as qe_text, qe.source as qe_source, qe.status as qe_status
       FROM questions q
       JOIN subjects sub ON sub.id = q.subject_id
       LEFT JOIN question_explanations qe ON qe.question_id = q.id
       WHERE q.bank_id = ?
       ORDER BY COALESCE(q.question_number, q.id) ASC, q.id ASC`
    )
    .all(bankId) as any[];

  if (rows.length === 0) return [];

  const qIds = rows.map((r) => r.id);
  const ph = qIds.map(() => '?').join(',');
  const optRows = sqlite
    .prepare(
      `SELECT question_id, option_key, option_text FROM question_options WHERE question_id IN (${ph})`
    )
    .all(...qIds) as Array<{ question_id: number; option_key: OptionKey; option_text: string }>;

  const optMap = new Map<number, Record<OptionKey, string>>();
  for (const o of optRows) {
    let entry = optMap.get(o.question_id);
    if (!entry) {
      entry = { A: '', B: '', C: '', D: '' };
      optMap.set(o.question_id, entry);
    }
    entry[o.option_key] = o.option_text;
  }

  return rows.map((r, idx) => ({
    tempId: `bank-${bankId}-q-${r.id}`,
    questionNumber: r.question_number || idx + 1,
    questionText: r.question_text,
    questionHtml: r.question_html || '',
    imageUrl: r.image_url || '',
    sectionName: r.section_name || '',
    marks: Number(r.marks || marksPerQuestion || 1),
    negativeMarks: Number(r.negative_marks || 0),
    options: optMap.get(r.id) || { A: '', B: '', C: '', D: '' },
    correctOption: normalizeOptionKey(r.correct_option),
    explanation: r.qe_text || r.explanation || '',
    explanationSource: (r.qe_source || 'pdf') as 'manual' | 'pdf' | 'html' | 'ai',
    explanationStatus: (r.qe_status || 'approved') as 'approved' | 'pending' | 'rejected',
    warnings: r.correct_option ? [] : ['Missing answer key — please verify manually.'],
    subjectName: r.subject_name,
    chapter: r.chapter || 'General',
    topic: r.topic || 'Fundamentals',
    difficulty: (r.difficulty || 'medium') as DifficultyLevel,
  }));
}

export function registerExamImportAndChatRoutes(router: Router) {
  // ==================== WORKSPACE-ISOLATED QUESTION IMAGE SERVING ====================
  router.get('/question-images/:id', (req, res) => {
    const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      res.status(400).json({ error: 'Invalid image ID.' });
      return;
    }
    const row = sqlite
      .prepare(`SELECT mime_type, data, admin_id FROM question_images WHERE id = ?`)
      .get(id) as { mime_type: string; data: Buffer; admin_id: number | null } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }

    const ownerAdminId = Number(row.admin_id || 0);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    const hasValidSig =
      ownerAdminId > 0 && verifyResourceAccessToken('question-image', id, ownerAdminId, sig);

    if (!hasValidSig) {
      const authHeader = req.headers.authorization;
      const session =
        authHeader && authHeader.startsWith('Bearer ')
          ? verifySessionToken(authHeader.slice(7))
          : null;
      let allowed = false;
      if (session) {
        if (session.role === 'admin') {
          const ctx = loadAdminContext(session.userId);
          if (ctx?.isSuperAdmin) {
            const rawHeader = req.headers['x-workspace-admin-id'];
            const requested =
              typeof rawHeader === 'string' && rawHeader.trim() !== ''
                ? Number(rawHeader.trim())
                : null;
            const ws = resolveWorkspaceContext({
              userId: ctx.userId,
              isSuperAdmin: ctx.isSuperAdmin,
              requestedWorkspaceAdminId: requested,
            });
            allowed = !ws.forbidden && (ctx.isSuperAdmin || ws.effectiveAdminId === ownerAdminId);
          } else if (ctx && ctx.userId === ownerAdminId) {
            allowed = true;
          }
        } else if (session.role === 'student') {
          const sRow = sqlite
            .prepare(`SELECT admin_id FROM students WHERE user_id = ? LIMIT 1`)
            .get(session.userId) as { admin_id: number | null } | undefined;
          allowed = Number(sRow?.admin_id || 0) === ownerAdminId;
        } else if (session.role === 'teacher') {
          const tRow = sqlite
            .prepare(`SELECT admin_id FROM teachers WHERE user_id = ? LIMIT 1`)
            .get(session.userId) as { admin_id: number | null } | undefined;
          allowed = Number(tRow?.admin_id || 0) === ownerAdminId;
        }
      }

      if (!allowed) {
        res.status(403).json({
          error: 'Access denied: this uploaded file belongs to another admin workspace.',
        });
        return;
      }
    }

    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=604800');
    res.send(row.data);
  });

  // ==================== AI STUDY ASSISTANT CHAT ====================
  router.post('/chat', requireAuth, async (req: AuthedRequest, res) => {
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const modelMode = req.body?.modelMode === 'fast' ? 'fast' : 'general';
    const cleanMessages = rawMessages
      .filter(
        (m: any) =>
          m &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string' &&
          m.content.trim().length > 0
      )
      .slice(-12);

    if (cleanMessages.length === 0) {
      res.status(400).json({ error: 'Please enter a message first.' });
      return;
    }

    const ai = getOptionalGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'AI Assistant is not configured yet (missing GEMINI_API_KEY). Ask the administrator to configure the Gemini API key.',
      });
      return;
    }

    const roleContext: Record<string, string> = {
      student:
        'You are the AI Study Assistant for Super Sonic Computers Education. Give clear, concise, exam-ready explanations for computer fundamentals, MS Office, Excel, Tally Prime, Python, Web Development, and Networking. Never reveal unreleased exam answers.',
      teacher:
        'You are the Faculty AI Assistant for Super Sonic Computers Education. Help instructors create concise explanations, practice plans, and topic summaries.',
      admin:
        'You are the Institute AI Assistant for Super Sonic Computers Education. Help administrators with syllabus planning, assessment calibration, and question review.',
    };

    const modelName = modelMode === 'fast' ? 'gemini-2.5-flash' : 'gemini-4-hydrogen';

    try {
      const contents = cleanMessages.map((m: { role: string; content: string }) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content.trim().slice(0, 4000) }],
      }));

      const response = await ai.models.generateContent({
        model: modelName,
        contents,
        config: {
          systemInstruction: roleContext[req.session!.role] || roleContext.student,
        },
      });

      const reply = (response.text || '').trim();
      res.json({
        reply: reply || 'I could not generate a response for that prompt. Please try rephrasing.',
        model: modelName,
        createdAt: new Date().toISOString(),
      });
    } catch (err: any) {
      console.error('[Chat] Gemini API error:', err?.message || err);
      res.status(502).json({
        error: 'AI Assistant could not respond right now. Please try again shortly.',
      });
    }
  });

  // ==================== ADMIN EXAM IMPORT & ANSWER KEY ROUTER ====================
  const adminRouter = Router();
  adminRouter.use(
    requireAuth,
    requireRole('admin'),
    attachAdminContext,
    requireAdminPermission('question_papers', 'view')
  );

  // 1. Built-in Institute PDF Library
  adminRouter.get('/pdf-library', (_req, res) => {
    res.json({ builtInPdfs: getBuiltInPdfLibrary() });
  });

  // 2. Upload Question Diagram Image (strictly isolated per admin workspace)
  adminRouter.post(
    '/question-images',
    requireAdminPermission('question_papers', 'add'),
    imageUpload.single('image'),
    (req: AuthedRequest, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Please select an image file to upload.' });
        return;
      }
      const workspaceAdminId = getEffectiveAdminId(req);
      const id = `img_${crypto.randomBytes(8).toString('hex')}`;
      runWithDbRetry(() =>
        sqlite
          .prepare(
            `INSERT INTO question_images (id, mime_type, data, uploaded_by, admin_id) VALUES (?, ?, ?, ?, ?)`
          )
          .run(id, req.file!.mimetype, req.file!.buffer, req.session!.userId, workspaceAdminId)
      );
      const sig = signResourceAccessToken('question-image', id, workspaceAdminId);
      recordAuditEvent({
        req,
        adminId: workspaceAdminId,
        actionType: 'UPLOADED',
        action: 'Uploaded Question Image',
        module: 'Question Bank',
        entityType: 'question_image',
        entityId: id,
        entityLabel: req.file.originalname || id,
        details: `Uploaded question diagram image "${req.file.originalname || id}" (${req.file.mimetype}).`,
        afterData: {
          imageId: id,
          fileName: req.file.originalname,
          mimeType: req.file.mimetype,
          sizeKb: Math.round(req.file.size / 1024),
        },
      });
      res.status(201).json({
        imageId: id,
        imageUrl: `/api/question-images/${id}?sig=${encodeURIComponent(sig)}`,
      });
    }
  );

  // 3. Extract Questions from Uploaded PDFs and/or Built-in Library Sets
  adminRouter.post(
    '/pdf-to-test/extract',
    requireAdminPermission('question_papers', 'add'),
    multiPdfUpload.array('files', 10),
    async (req: AuthedRequest, res) => {
      const files = (req.files as Express.Multer.File[]) || [];
      let builtInFileNames: string[] = [];
      if (req.body?.builtInFileNames) {
        try {
          const parsed =
            typeof req.body.builtInFileNames === 'string'
              ? JSON.parse(req.body.builtInFileNames)
              : req.body.builtInFileNames;
          if (Array.isArray(parsed)) {
            builtInFileNames = parsed.map((x) => String(x));
          }
        } catch {
          builtInFileNames = [];
        }
      }

      if (files.length === 0 && builtInFileNames.length === 0) {
        res.status(400).json({
          error: 'Upload at least one PDF or select a set from the institute PDF library.',
        });
        return;
      }

      const workspaceAdminId = getEffectiveAdminId(req);
      const subjectId = Number(req.body?.subjectId || 0);
      const subjectRow = subjectId
        ? (sqlite
            .prepare(`SELECT name, admin_id FROM subjects WHERE id = ?`)
            .get(subjectId) as { name: string; admin_id: number | null } | undefined)
        : undefined;
      if (
        subjectId &&
        (!subjectRow ||
          !enforceRecordOwnership(req, res, subjectRow.admin_id, 'Question Paper Management', 'Subject', subjectId))
      ) {
        if (!subjectRow) {
          res.status(404).json({ error: 'Selected subject does not exist in your workspace.' });
        }
        return;
      }
      const defaultSubject = subjectRow?.name || 'Computer Fundamentals';
      const chapter = String(req.body?.chapter || 'General').trim() || 'General';
      const topic = String(req.body?.topic || 'Fundamentals').trim() || 'Fundamentals';
      const marksPerQuestion = Math.max(0.25, Number(req.body?.marksPerQuestion || 1));

      const availableSubjects = (
        sqlite
          .prepare(`SELECT name FROM subjects WHERE status != 'archived' AND admin_id = ?`)
          .all(workspaceAdminId) as Array<{ name: string }>
      ).map((s) => s.name);

      const allQuestions: ExtractedDraftQuestion[] = [];
      const processedFiles: Array<{
        fileName: string;
        extractedCount: number;
        verifiedKeysCount: number;
        method: string;
      }> = [];
      const warnings: string[] = [];

      // Process selected built-in PDF library sets belonging to this workspace
      if (builtInFileNames.length > 0) {
        const library = getBuiltInPdfLibrary();
        for (const fName of builtInFileNames) {
          const libEntry = library.find((b) => b.fileName === fName);
          if (!libEntry || !libEntry.bankId) {
            warnings.push(`Library set "${fName}" was not found.`);
            continue;
          }
          const bankRow = sqlite
            .prepare(`SELECT id FROM question_banks WHERE id = ? AND admin_id = ?`)
            .get(libEntry.bankId, workspaceAdminId);
          if (!bankRow) {
            warnings.push(`Library set "${fName}" is not available in this workspace.`);
            continue;
          }
          const loaded = loadBankQuestionsAsDrafts(libEntry.bankId, marksPerQuestion);
          loaded.forEach((q) => {
            allQuestions.push({
              ...q,
              questionNumber: allQuestions.length + 1,
            });
          });
          processedFiles.push({
            fileName: fName,
            extractedCount: loaded.length,
            verifiedKeysCount: loaded.filter((q) => q.correctOption !== null).length,
            method: 'seeded-library',
          });
        }
      }

      // Process uploaded PDF/text files
      for (const file of files) {
        try {
          const isPdf = file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
          let extracted: ExtractedDraftQuestion[] = [];
          let method = 'gemini-ocr';

          if (isPdf) {
            extracted = await extractQuestionsFromPdfBuffer(
              file.buffer,
              file.originalname,
              defaultSubject,
              availableSubjects
            );
          } else {
            method = 'text-parser';
            extracted = parseMcqText(file.buffer.toString('utf8'), {
              subjectName: defaultSubject,
              chapter,
              topic,
              marksPerQuestion,
            });
          }

          const enriched = extracted.map((q) => ({
            ...q,
            questionNumber: allQuestions.length + 1,
            marks: marksPerQuestion,
            chapter: q.chapter || chapter,
            topic: q.topic || topic,
            explanationSource: (q.explanation ? 'pdf' : 'manual') as 'pdf' | 'manual',
            explanationStatus: 'approved' as const,
            warnings: q.correctOption ? [] : ['Missing answer key — please verify manually.'],
          }));

          allQuestions.push(...enriched);
          processedFiles.push({
            fileName: file.originalname,
            extractedCount: enriched.length,
            verifiedKeysCount: enriched.filter((q) => q.correctOption !== null).length,
            method,
          });
        } catch (err: any) {
          warnings.push(`Failed to extract "${file.originalname}": ${err?.message || 'Unknown error'}`);
        }
      }

      const verifiedCount = allQuestions.filter((q) => q.correctOption !== null).length;
      res.json({
        questions: allQuestions,
        processedFiles,
        warnings,
        summary: {
          totalDetected: allQuestions.length,
          verifiedAnswerKeyCount: verifiedCount,
          missingAnswerKeyCount: allQuestions.length - verifiedCount,
        },
      });
    }
  );

  // 4. Extract Answer Key PDF or Text
  adminRouter.post(
    '/pdf-to-test/extract-answer-key',
    requireAdminPermission('question_papers', 'edit'),
    multiPdfUpload.single('file'),
    async (req: AuthedRequest, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload an answer key PDF or text file.' });
        return;
      }

      const isPdf = req.file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
      let answerKeyMap: Record<string, OptionKey> = {};
      let method = 'text-parser';

      if (!isPdf) {
        answerKeyMap = parseAnswerKeyText(req.file.buffer.toString('utf8'));
      } else {
        const ai = getOptionalGeminiClient();
        if (!ai) {
          res.status(503).json({
            error:
              'GEMINI_API_KEY is required for PDF answer key OCR. Upload a plain text (.txt) answer key or configure GEMINI_API_KEY.',
          });
          return;
        }
        method = 'gemini-ocr';
        try {
          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: req.file.buffer.toString('base64'),
                  },
                },
                {
                  text: 'Extract every question number and its single correct option letter (A, B, C, or D) from this answer key document. Return JSON array of { "questionNumber": integer, "correctOption": "A"|"B"|"C"|"D" }.',
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    questionNumber: { type: Type.INTEGER },
                    correctOption: { type: Type.STRING },
                  },
                  required: ['questionNumber', 'correctOption'],
                },
              },
            },
          });

          const parsed = JSON.parse((response.text || '[]').trim());
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              const num = Number(item?.questionNumber);
              const opt = normalizeOptionKey(item?.correctOption);
              if (num > 0 && opt) {
                answerKeyMap[String(Math.floor(num))] = opt;
              }
            }
          }
        } catch (err: any) {
          res.status(502).json({
            error: `Answer key OCR failed: ${err?.message || 'Unable to parse PDF.'}`,
          });
          return;
        }
      }

      res.json({
        answerKeyMap,
        count: Object.keys(answerKeyMap).length,
        method,
      });
    }
  );

  // 5. Generate AI-Suggested Explanations (Pending Admin Review)
  adminRouter.post(
    '/pdf-to-test/generate-explanations',
    requireAdminPermission('question_papers', 'edit'),
    async (req: AuthedRequest, res) => {
    const incoming = Array.isArray(req.body?.questions) ? req.body.questions.slice(0, 25) : [];
    const persistToDb = Boolean(req.body?.persistToDb);

    const eligible = incoming.filter(
      (q: any) => q && typeof q.questionText === 'string' && normalizeOptionKey(q.correctOption)
    );
    if (eligible.length === 0) {
      res.status(400).json({
        error: 'Provide at least one question with a verified correct answer key.',
      });
      return;
    }

    const ai = getOptionalGeminiClient();
    const explanations: Array<{
      id?: number;
      tempId?: string;
      questionNumber: number;
      explanation: string;
      status: 'pending';
      source: 'ai';
    }> = [];

    if (ai) {
      try {
        const promptItems = eligible.map((q: any, idx: number) => {
          const correct = normalizeOptionKey(q.correctOption)!;
          const opts = q.options || {};
          return `${idx + 1}. [Q#${q.questionNumber || idx + 1}] ${q.questionText}\n   A: ${opts.A || ''} | B: ${opts.B || ''} | C: ${opts.C || ''} | D: ${opts.D || ''}\n   Verified Correct Option: ${correct}`;
        });

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Write a clear, accurate 1-2 sentence educational explanation for why the verified correct option is right for each MCQ below. Return a JSON array matching the exact order.\n\n${promptItems.join('\n\n')}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  explanation: { type: Type.STRING },
                },
                required: ['index', 'explanation'],
              },
            },
          },
        });

        const parsed = JSON.parse((response.text || '[]').trim());
        const byIndex = new Map<number, string>();
        if (Array.isArray(parsed)) {
          parsed.forEach((item: any, idx: number) => {
            const key = Number(item?.index || idx + 1);
            if (typeof item?.explanation === 'string' && item.explanation.trim()) {
              byIndex.set(key, item.explanation.trim());
            }
          });
        }

        eligible.forEach((q: any, idx: number) => {
          const correct = normalizeOptionKey(q.correctOption)!;
          const optText = q.options?.[correct] || '';
          const exp =
            byIndex.get(idx + 1) ||
            `Option (${correct}) "${optText}" is the verified correct answer for this ${q.subjectName || 'computer education'} concept.`;
          explanations.push({
            id: typeof q.id === 'number' ? q.id : undefined,
            tempId: typeof q.tempId === 'string' ? q.tempId : undefined,
            questionNumber: Number(q.questionNumber || idx + 1),
            explanation: exp,
            status: 'pending',
            source: 'ai',
          });
        });
      } catch (err: any) {
        console.warn('[AI Explanations] Gemini fallback triggered:', err?.message || err);
      }
    }

    if (explanations.length === 0) {
      eligible.forEach((q: any, idx: number) => {
        const correct = normalizeOptionKey(q.correctOption)!;
        const optText = q.options?.[correct] || '';
        explanations.push({
          id: typeof q.id === 'number' ? q.id : undefined,
          tempId: typeof q.tempId === 'string' ? q.tempId : undefined,
          questionNumber: Number(q.questionNumber || idx + 1),
          explanation: `Option (${correct})${optText ? ` — ${optText}` : ''} is the verified correct answer. Review the core concept in ${q.subjectName || 'this subject'} to reinforce understanding.`,
          status: 'pending',
          source: 'ai',
        });
      });
    }

    if (persistToDb) {
      const workspaceAdminId = getEffectiveAdminId(req);
      const checkOwned = sqlite.prepare(
        `SELECT id FROM questions WHERE id = ? AND admin_id = ?`
      );
      const upsertExp = sqlite.prepare(
        `INSERT INTO question_explanations (question_id, explanation_text, source, status, updated_by, updated_at)
         VALUES (?, ?, 'ai', 'pending', ?, datetime('now'))
         ON CONFLICT(question_id) DO UPDATE SET
           explanation_text = excluded.explanation_text,
           source = 'ai',
           status = 'pending',
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`
      );
      const tx = sqlite.transaction(() => {
        for (const item of explanations) {
          if (item.id && checkOwned.get(item.id, workspaceAdminId)) {
            upsertExp.run(item.id, item.explanation, req.session!.userId);
          }
        }
      });
      runWithDbRetry(() => tx.immediate());
    }

    res.json({ explanations });
  });

  // 6. Save / Publish Examination from PDF-to-Test
  adminRouter.post(
    '/pdf-to-test/save-exam',
    requireAdminPermission('question_papers', 'add'),
    (req: AuthedRequest, res) => {
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const subjectId = Number(req.body?.subjectId || 0);
    const chapter = String(req.body?.chapter || 'General').trim() || 'General';
    const topic = String(req.body?.topic || 'Fundamentals').trim() || 'Fundamentals';
    const fileName = req.body?.fileName ? String(req.body.fileName).trim() : null;
    const durationMinutes = Math.max(5, Number(req.body?.durationMinutes || 30));
    const marksPerQuestion = Math.max(0.25, Number(req.body?.marksPerQuestion || 1));
    const negativeMarking = Math.max(0, Number(req.body?.negativeMarking || 0));
    const assignmentType = (['all', 'course', 'selected'].includes(req.body?.assignmentType)
      ? req.body.assignmentType
      : 'all') as 'all' | 'course' | 'selected';
    const targetCourse =
      assignmentType === 'course' && req.body?.targetCourse
        ? String(req.body.targetCourse).trim()
        : null;
    const targetStudentIds: number[] = Array.isArray(req.body?.targetStudentIds)
      ? req.body.targetStudentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const isPublished = Boolean(req.body?.isPublished);
    const allowAnswerReview = req.body?.allowAnswerReview !== false;

    if (!title || !subjectId) {
      res.status(400).json({ error: 'Examination title and subject are required.' });
      return;
    }

    const workspaceAdminId = getEffectiveAdminId(req);
    const subjectRow = sqlite
      .prepare(`SELECT id, name, admin_id FROM subjects WHERE id = ?`)
      .get(subjectId) as { id: number; name: string; admin_id: number | null } | undefined;
    if (!subjectRow) {
      res.status(400).json({ error: 'Selected subject does not exist.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, subjectRow.admin_id, 'Question Paper Management', 'Subject', subjectId)) {
      return;
    }
    if (
      assignmentType === 'selected' &&
      !validateWorkspaceStudentIds(targetStudentIds, workspaceAdminId)
    ) {
      res.status(403).json({
        error: 'Access denied: one or more selected students do not belong to your workspace.',
      });
      return;
    }

    const questions = sanitizeDraftQuestions(req.body?.questions, {
      subjectName: subjectRow.name,
      chapter,
      topic,
      marksPerQuestion,
      negativeMarking,
    });
    if (questions.length === 0) {
      res.status(400).json({ error: 'At least one valid question is required.' });
      return;
    }

    if (isPublished) {
      const keyCheck = validateExamAnswerKeysForPublish(questions);
      if (!keyCheck.canPublish) {
        res.status(400).json({
          error: `Cannot publish: ${keyCheck.missingCount} question(s) are missing verified answer keys.`,
          missingNumbers: keyCheck.missingNumbers,
        });
        return;
      }
    }

    const totalMarks = round2(
      questions.reduce((acc, q) => acc + Number(q.marks ?? marksPerQuestion), 0)
    );
    const startDate = new Date().toISOString();
    const endDate = new Date(Date.now() + 90 * 86400 * 1000).toISOString();

    let examId = 0;
    let bankId = 0;

    const tx = sqlite.transaction(() => {
      bankId = Number(
        sqlite
          .prepare(
            `INSERT INTO question_banks (title, file_name, subject_id, uploaded_by, admin_id) VALUES (?, ?, ?, ?, ?)`
          )
          .run(title, fileName, subjectId, req.session!.userId, workspaceAdminId).lastInsertRowid
      );

      examId = Number(
        sqlite
          .prepare(
            `INSERT INTO examinations
             (title, description, subject_id, duration_minutes, marks_per_question, total_marks, negative_marking, start_date, end_date, assignment_type, target_course, is_published, allow_answer_review, created_by, admin_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            title,
            description,
            subjectId,
            durationMinutes,
            marksPerQuestion,
            totalMarks,
            negativeMarking,
            startDate,
            endDate,
            assignmentType,
            targetCourse,
            isPublished ? 1 : 0,
            allowAnswerReview ? 1 : 0,
            req.session!.userId,
            workspaceAdminId
          ).lastInsertRowid
      );

      const insQ = sqlite.prepare(
        `INSERT INTO questions
         (bank_id, subject_id, chapter, topic, difficulty, question_number, question_text, question_html, image_url, section_name, marks, negative_marks, correct_option, explanation, is_published, created_by, admin_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      );
      const insOpt = sqlite.prepare(
        `INSERT INTO question_options (question_id, option_key, option_text) VALUES (?, ?, ?)`
      );
      const insExp = sqlite.prepare(
        `INSERT INTO question_explanations (question_id, explanation_text, source, status, updated_by)
         VALUES (?, ?, ?, ?, ?)`
      );
      const insEQ = sqlite.prepare(
        `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
      );

      questions.forEach((q, idx) => {
        const qId = Number(
          insQ.run(
            bankId,
            subjectId,
            q.chapter,
            q.topic,
            q.difficulty,
            q.questionNumber,
            q.questionText,
            q.questionHtml || '',
            q.imageUrl || '',
            q.sectionName || '',
            q.marks ?? marksPerQuestion,
            q.negativeMarks ?? negativeMarking,
            q.correctOption,
            q.explanationStatus === 'approved' ? q.explanation : '',
            req.session!.userId,
            workspaceAdminId
          ).lastInsertRowid
        );
        (['A', 'B', 'C', 'D'] as OptionKey[]).forEach((k) => {
          insOpt.run(qId, k, q.options[k] || '');
        });
        if (q.explanation) {
          insExp.run(
            qId,
            q.explanation,
            q.explanationSource || 'pdf',
            q.explanationStatus || 'approved',
            req.session!.userId
          );
        }
        insEQ.run(examId, qId, idx + 1);
      });

      if (assignmentType === 'selected' && targetStudentIds.length > 0) {
        const insEA = sqlite.prepare(
          `INSERT OR IGNORE INTO examination_assignments (examination_id, student_id) VALUES (?, ?)`
        );
        targetStudentIds.forEach((sId) => insEA.run(examId, sId));
      }
    });

    runWithDbRetry(() => tx.immediate());
    invalidateExamCaches();

    recordAuditEvent({
      req,
      actionType: isPublished ? 'PUBLISHED' : 'ADDED',
      action: isPublished ? 'Published PDF Examination' : 'Saved Draft PDF Examination',
      module: 'PDF to Online Test',
      entityType: 'examination',
      entityId: examId,
      entityLabel: title,
      details: `Created "${title}" from PDF-to-Test with ${questions.length} questions (${totalMarks} marks).`,
      afterData: {
        examId,
        bankId,
        title,
        subject: subjectRow.name,
        fileName,
        questionCount: questions.length,
        durationMinutes,
        totalMarks,
        negativeMarking,
        isPublished,
      },
    });

    res.status(201).json({
      examId,
      bankId,
      questionCount: questions.length,
      isPublished,
    });
  });

  // 7. HTML Import History List (strictly isolated per admin workspace)
  adminRouter.get('/html-imports', (req: AuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
    const rows = sqlite
      .prepare(
        `SELECT hi.*, sub.name as subject_name, COALESCE(e.is_published, 0) as exam_published
         FROM html_imports hi
         LEFT JOIN subjects sub ON sub.id = hi.subject_id
         LEFT JOIN examinations e ON e.id = hi.examination_id
         WHERE hi.admin_id = ?
         ORDER BY hi.imported_at DESC, hi.id DESC
         LIMIT 100`
      )
      .all(workspaceAdminId) as any[];

    const imports: HtmlImportHistoryRecord[] = rows.map((r) => ({
      id: r.id,
      examId: r.examination_id ?? null,
      examName: r.exam_name,
      originalFilename: r.original_filename,
      subjectId: r.subject_id ?? null,
      subjectName: r.subject_name ?? null,
      chapter: r.chapter || 'General',
      testSeries: r.test_series || '',
      questionCount: Number(r.question_count || 0),
      verifiedKeysCount: Number(r.verified_keys_count || 0),
      importStatus: r.import_status,
      isExamPublished: Boolean(r.exam_published),
      importedByName: r.imported_by_name || 'Institute Administrator',
      importedAt: r.imported_at,
    }));

    res.json({ imports });
  });

  // 8. Parse Raw or Uploaded HTML Exam Paper
  adminRouter.post(
    '/html-imports/parse',
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        htmlUpload.single('file')(req, res, next);
      } else {
        next();
      }
    },
    (req: AuthedRequest, res) => {
      const rawHtml = req.file
        ? req.file.buffer.toString('utf8')
        : String(req.body?.htmlCode || '');
      const originalFilename = req.file
        ? req.file.originalname
        : String(req.body?.originalFilename || 'pasted-exam.html').trim() || 'pasted-exam.html';

      if (!rawHtml.trim()) {
        res.status(400).json({ error: 'Provide HTML code or upload a non-empty .html/.htm file.' });
        return;
      }

      const chapter = String(req.body?.chapter || 'General').trim() || 'General';
      const marksPerQuestion = Math.max(0.25, Number(req.body?.marksPerQuestion || 1));
      const negativeMarking = Math.max(0, Number(req.body?.negativeMarking || 0));

      const parsed = parseHtmlExamPaper(rawHtml, {
        chapter,
        marksPerQuestion,
        negativeMarking,
      });

      res.json({
        originalFilename,
        ...parsed,
      });
    }
  );

  // 9. Save New HTML Exam Import (Draft or Published)
  adminRouter.post(
    '/html-imports/save',
    requireAdminPermission('question_papers', 'add'),
    (req: AuthedRequest, res) => {
    const examName = String(req.body?.examName || '').trim();
    const originalFilename =
      String(req.body?.originalFilename || 'pasted-exam.html').trim() || 'pasted-exam.html';
    const subjectId = Number(req.body?.subjectId || 0);
    const chapter = String(req.body?.chapter || 'General').trim() || 'General';
    const testSeries = String(req.body?.testSeries || '').trim();
    const description = String(req.body?.description || '').trim();
    const durationMinutes = Math.max(5, Number(req.body?.durationMinutes || 30));
    const marksPerQuestion = Math.max(0.25, Number(req.body?.marksPerQuestion || 1));
    const negativeMarking = Math.max(0, Number(req.body?.negativeMarking || 0));
    const assignmentType = (['all', 'course', 'selected'].includes(req.body?.assignmentType)
      ? req.body.assignmentType
      : 'all') as 'all' | 'course' | 'selected';
    const targetCourse =
      assignmentType === 'course' && req.body?.targetCourse
        ? String(req.body.targetCourse).trim()
        : null;
    const targetStudentIds: number[] = Array.isArray(req.body?.targetStudentIds)
      ? req.body.targetStudentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const isPublished = Boolean(req.body?.isPublished);
    const allowAnswerReview = req.body?.allowAnswerReview !== false;
    const sourceHtml = String(req.body?.sourceHtml || '').slice(0, 500_000);

    if (!examName || !subjectId) {
      res.status(400).json({ error: 'Exam name and subject are required.' });
      return;
    }

    const workspaceAdminId = getEffectiveAdminId(req);
    const subjectRow = sqlite
      .prepare(`SELECT id, name, admin_id FROM subjects WHERE id = ?`)
      .get(subjectId) as { id: number; name: string; admin_id: number | null } | undefined;
    if (!subjectRow) {
      res.status(400).json({ error: 'Selected subject does not exist.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, subjectRow.admin_id, 'Question Paper Management', 'Subject', subjectId)) {
      return;
    }
    if (
      assignmentType === 'selected' &&
      !validateWorkspaceStudentIds(targetStudentIds, workspaceAdminId)
    ) {
      res.status(403).json({
        error: 'Access denied: one or more selected students do not belong to your workspace.',
      });
      return;
    }

    const questions = sanitizeDraftQuestions(req.body?.questions, {
      subjectName: subjectRow.name,
      chapter,
      topic: chapter,
      marksPerQuestion,
      negativeMarking,
    });
    if (questions.length === 0) {
      res.status(400).json({ error: 'At least one structured question is required.' });
      return;
    }

    const keyCheck = validateExamAnswerKeysForPublish(questions);
    if (isPublished && !keyCheck.canPublish) {
      res.status(400).json({
        error: `Cannot publish: ${keyCheck.missingCount} question(s) are missing verified answer keys.`,
        missingNumbers: keyCheck.missingNumbers,
      });
      return;
    }

    const totalMarks = round2(
      questions.reduce((acc, q) => acc + Number(q.marks ?? marksPerQuestion), 0)
    );
    const startDate = new Date().toISOString();
    const endDate = new Date(Date.now() + 90 * 86400 * 1000).toISOString();
    const importStatus = isPublished
      ? 'published'
      : keyCheck.missingCount > 0
      ? 'needs_review'
      : 'draft';

    const actor = sqlite
      .prepare(`SELECT full_name FROM users WHERE id = ?`)
      .get(req.session!.userId) as { full_name: string } | undefined;
    const importedByName = actor?.full_name || 'Institute Administrator';

    let importId = 0;
    let examId = 0;
    let bankId = 0;

    const tx = sqlite.transaction(() => {
      bankId = Number(
        sqlite
          .prepare(
            `INSERT INTO question_banks (title, file_name, subject_id, uploaded_by, admin_id) VALUES (?, ?, ?, ?, ?)`
          )
          .run(examName, originalFilename, subjectId, req.session!.userId, workspaceAdminId)
          .lastInsertRowid
      );

      examId = Number(
        sqlite
          .prepare(
            `INSERT INTO examinations
             (title, description, subject_id, duration_minutes, marks_per_question, total_marks, negative_marking, start_date, end_date, assignment_type, target_course, is_published, allow_answer_review, created_by, admin_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            examName,
            description,
            subjectId,
            durationMinutes,
            marksPerQuestion,
            totalMarks,
            negativeMarking,
            startDate,
            endDate,
            assignmentType,
            targetCourse,
            isPublished ? 1 : 0,
            allowAnswerReview ? 1 : 0,
            req.session!.userId,
            workspaceAdminId
          ).lastInsertRowid
      );

      const insQ = sqlite.prepare(
        `INSERT INTO questions
         (bank_id, subject_id, chapter, topic, difficulty, question_number, question_text, question_html, image_url, section_name, marks, negative_marks, correct_option, explanation, is_published, created_by, admin_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      );
      const insOpt = sqlite.prepare(
        `INSERT INTO question_options (question_id, option_key, option_text) VALUES (?, ?, ?)`
      );
      const insExp = sqlite.prepare(
        `INSERT INTO question_explanations (question_id, explanation_text, source, status, updated_by)
         VALUES (?, ?, 'html', 'approved', ?)`
      );
      const insEQ = sqlite.prepare(
        `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
      );

      questions.forEach((q, idx) => {
        const qId = Number(
          insQ.run(
            bankId,
            subjectId,
            q.chapter,
            q.topic,
            q.difficulty,
            q.questionNumber,
            q.questionText,
            q.questionHtml || '',
            q.imageUrl || '',
            q.sectionName || '',
            q.marks ?? marksPerQuestion,
            q.negativeMarks ?? negativeMarking,
            q.correctOption,
            q.explanation,
            req.session!.userId,
            workspaceAdminId
          ).lastInsertRowid
        );
        (['A', 'B', 'C', 'D'] as OptionKey[]).forEach((k) => {
          insOpt.run(qId, k, q.options[k] || '');
        });
        if (q.explanation) {
          insExp.run(qId, q.explanation, req.session!.userId);
        }
        insEQ.run(examId, qId, idx + 1);
      });

      if (assignmentType === 'selected' && targetStudentIds.length > 0) {
        const insEA = sqlite.prepare(
          `INSERT OR IGNORE INTO examination_assignments (examination_id, student_id) VALUES (?, ?)`
        );
        targetStudentIds.forEach((sId) => insEA.run(examId, sId));
      }

      importId = Number(
        sqlite
          .prepare(
            `INSERT INTO html_imports
             (examination_id, bank_id, exam_name, original_filename, subject_id, chapter, test_series, description, duration_minutes, marks_per_question, negative_marking, assignment_type, target_course, target_student_ids_json, allow_answer_review, source_html, questions_json, question_count, verified_keys_count, import_status, imported_by, imported_by_name, admin_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            examId,
            bankId,
            examName,
            originalFilename,
            subjectId,
            chapter,
            testSeries,
            description,
            durationMinutes,
            marksPerQuestion,
            negativeMarking,
            assignmentType,
            targetCourse,
            JSON.stringify(targetStudentIds),
            allowAnswerReview ? 1 : 0,
            sourceHtml,
            JSON.stringify(questions),
            questions.length,
            keyCheck.verifiedCount,
            importStatus,
            req.session!.userId,
            importedByName,
            workspaceAdminId
          ).lastInsertRowid
      );
    });

    runWithDbRetry(() => tx.immediate());
    invalidateExamCaches();

    recordAuditEvent({
      req,
      actionType: isPublished ? 'PUBLISHED' : 'ADDED',
      action: isPublished ? 'Published HTML Exam Import' : 'Saved HTML Exam Draft',
      module: 'HTML Exam Importer',
      entityType: 'examination',
      entityId: examId,
      entityLabel: examName,
      details: `Imported "${examName}" (${questions.length} questions, ${totalMarks} marks) from ${originalFilename}.`,
      afterData: {
        importId,
        examId,
        examName,
        originalFilename,
        subject: subjectRow.name,
        questionCount: questions.length,
        durationMinutes,
        totalMarks,
        isPublished,
      },
    });

    res.status(201).json({ id: importId, examId, bankId });
  });

  // 10. Reopen Single HTML Import Record (strictly enforces workspace ownership)
  adminRouter.get('/html-imports/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const row = sqlite.prepare(`SELECT * FROM html_imports WHERE id = ?`).get(id) as any;
    if (!row) {
      res.status(404).json({ error: 'HTML import record not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, row.admin_id, 'Question Paper Management', 'HTML Import', id)) {
      return;
    }

    let questions: ExtractedDraftQuestion[] = [];
    try {
      questions = JSON.parse(row.questions_json || '[]');
    } catch {
      questions = [];
    }
    let targetStudentIds: number[] = [];
    try {
      targetStudentIds = JSON.parse(row.target_student_ids_json || '[]');
    } catch {
      targetStudentIds = [];
    }

    res.json({
      importRecord: {
        id: row.id,
        examName: row.exam_name,
        originalFilename: row.original_filename,
        subjectId: row.subject_id,
        chapter: row.chapter,
        testSeries: row.test_series,
        description: row.description,
        durationMinutes: row.duration_minutes,
        marksPerQuestion: Number(row.marks_per_question),
        negativeMarking: Number(row.negative_marking),
        assignmentType: row.assignment_type,
        targetCourse: row.target_course || '',
        targetStudentIds,
        allowAnswerReview: Boolean(row.allow_answer_review),
        sourceHtml: row.source_html || '',
      },
      questions,
    });
  });

  // 11. Update Existing HTML Import Record & Linked Examination
  adminRouter.put(
    '/html-imports/:id',
    requireAdminPermission('question_papers', 'edit'),
    (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const existing = sqlite.prepare(`SELECT * FROM html_imports WHERE id = ?`).get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'HTML import record not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, existing.admin_id, 'Question Paper Management', 'HTML Import', id)) {
      return;
    }
    const workspaceAdminId = getEffectiveAdminId(req);

    const examName = String(req.body?.examName || existing.exam_name).trim();
    const subjectId = Number(req.body?.subjectId || existing.subject_id || 0);
    const chapter = String(req.body?.chapter || existing.chapter || 'General').trim();
    const testSeries = String(req.body?.testSeries ?? existing.test_series ?? '').trim();
    const description = String(req.body?.description ?? existing.description ?? '').trim();
    const durationMinutes = Math.max(5, Number(req.body?.durationMinutes || existing.duration_minutes || 30));
    const marksPerQuestion = Math.max(0.25, Number(req.body?.marksPerQuestion || existing.marks_per_question || 1));
    const negativeMarking = Math.max(0, Number(req.body?.negativeMarking ?? existing.negative_marking ?? 0));
    const assignmentType = (['all', 'course', 'selected'].includes(req.body?.assignmentType)
      ? req.body.assignmentType
      : existing.assignment_type || 'all') as 'all' | 'course' | 'selected';
    const targetCourse =
      assignmentType === 'course' && req.body?.targetCourse
        ? String(req.body.targetCourse).trim()
        : null;
    const targetStudentIds: number[] = Array.isArray(req.body?.targetStudentIds)
      ? req.body.targetStudentIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const isPublished = Boolean(req.body?.isPublished);
    const allowAnswerReview = req.body?.allowAnswerReview !== false;

    const subjectRow = sqlite
      .prepare(`SELECT id, name, admin_id FROM subjects WHERE id = ?`)
      .get(subjectId) as { id: number; name: string; admin_id: number | null } | undefined;
    if (!subjectRow) {
      res.status(400).json({ error: 'Selected subject does not exist.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, subjectRow.admin_id, 'Question Paper Management', 'Subject', subjectId)) {
      return;
    }
    if (
      assignmentType === 'selected' &&
      !validateWorkspaceStudentIds(targetStudentIds, workspaceAdminId)
    ) {
      res.status(403).json({
        error: 'Access denied: one or more selected students do not belong to your workspace.',
      });
      return;
    }

    const questions = sanitizeDraftQuestions(req.body?.questions, {
      subjectName: subjectRow.name,
      chapter,
      topic: chapter,
      marksPerQuestion,
      negativeMarking,
    });
    if (questions.length === 0) {
      res.status(400).json({ error: 'At least one structured question is required.' });
      return;
    }

    const keyCheck = validateExamAnswerKeysForPublish(questions);
    if (isPublished && !keyCheck.canPublish) {
      res.status(400).json({
        error: `Cannot publish: ${keyCheck.missingCount} question(s) are missing verified answer keys.`,
        missingNumbers: keyCheck.missingNumbers,
      });
      return;
    }

    const totalMarks = round2(
      questions.reduce((acc, q) => acc + Number(q.marks ?? marksPerQuestion), 0)
    );
    const importStatus = isPublished
      ? 'published'
      : keyCheck.missingCount > 0
      ? 'needs_review'
      : 'draft';

    const tx = sqlite.transaction(() => {
      if (existing.examination_id) {
        sqlite
          .prepare(
            `UPDATE examinations
             SET title = ?, description = ?, subject_id = ?, duration_minutes = ?, marks_per_question = ?,
                 total_marks = ?, negative_marking = ?, assignment_type = ?, target_course = ?,
                 is_published = ?, allow_answer_review = ?
             WHERE id = ? AND admin_id = ?`
          )
          .run(
            examName,
            description,
            subjectId,
            durationMinutes,
            marksPerQuestion,
            totalMarks,
            negativeMarking,
            assignmentType,
            targetCourse,
            isPublished ? 1 : 0,
            allowAnswerReview ? 1 : 0,
            existing.examination_id,
            workspaceAdminId
          );

        sqlite
          .prepare(`DELETE FROM examination_questions WHERE examination_id = ?`)
          .run(existing.examination_id);

        const insQ = sqlite.prepare(
          `INSERT INTO questions
           (bank_id, subject_id, chapter, topic, difficulty, question_number, question_text, question_html, image_url, section_name, marks, negative_marks, correct_option, explanation, is_published, created_by, admin_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        );
        const insOpt = sqlite.prepare(
          `INSERT INTO question_options (question_id, option_key, option_text) VALUES (?, ?, ?)`
        );
        const insExp = sqlite.prepare(
          `INSERT INTO question_explanations (question_id, explanation_text, source, status, updated_by)
           VALUES (?, ?, 'html', 'approved', ?)`
        );
        const insEQ = sqlite.prepare(
          `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
        );

        questions.forEach((q, idx) => {
          const qId = Number(
            insQ.run(
              existing.bank_id,
              subjectId,
              q.chapter,
              q.topic,
              q.difficulty,
              q.questionNumber,
              q.questionText,
              q.questionHtml || '',
              q.imageUrl || '',
              q.sectionName || '',
              q.marks ?? marksPerQuestion,
              q.negativeMarks ?? negativeMarking,
              q.correctOption,
              q.explanation,
              req.session!.userId,
              workspaceAdminId
            ).lastInsertRowid
          );
          (['A', 'B', 'C', 'D'] as OptionKey[]).forEach((k) => {
            insOpt.run(qId, k, q.options[k] || '');
          });
          if (q.explanation) {
            insExp.run(qId, q.explanation, req.session!.userId);
          }
          insEQ.run(existing.examination_id, qId, idx + 1);
        });
      }

      sqlite
        .prepare(
          `UPDATE html_imports
           SET exam_name = ?, subject_id = ?, chapter = ?, test_series = ?, description = ?,
               duration_minutes = ?, marks_per_question = ?, negative_marking = ?,
               assignment_type = ?, target_course = ?, target_student_ids_json = ?,
               allow_answer_review = ?, questions_json = ?, question_count = ?,
               verified_keys_count = ?, import_status = ?, updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(
          examName,
          subjectId,
          chapter,
          testSeries,
          description,
          durationMinutes,
          marksPerQuestion,
          negativeMarking,
          assignmentType,
          targetCourse,
          JSON.stringify(targetStudentIds),
          allowAnswerReview ? 1 : 0,
          JSON.stringify(questions),
          questions.length,
          keyCheck.verifiedCount,
          importStatus,
          id
        );
    });

    runWithDbRetry(() => tx.immediate());
    invalidateExamCaches();

    recordAuditEvent({
      req,
      actionType: 'EDITED',
      action: 'Updated HTML Exam Import',
      module: 'HTML Exam Importer',
      entityType: 'html_import',
      entityId: id,
      entityLabel: examName,
      details: `Updated HTML import "${examName}" (${questions.length} questions, status: ${importStatus}).`,
      beforeData: {
        examName: existing.exam_name,
        subjectId: existing.subject_id,
        chapter: existing.chapter,
        durationMinutes: existing.duration_minutes,
        marksPerQuestion: existing.marks_per_question,
        negativeMarking: existing.negative_marking,
        questionCount: existing.question_count,
        importStatus: existing.import_status,
      },
      afterData: {
        examName,
        subjectId,
        chapter,
        durationMinutes,
        marksPerQuestion,
        negativeMarking,
        questionCount: questions.length,
        importStatus,
      },
    });

    res.json({ success: true, id, examId: existing.examination_id });
  });

  // 12. Answer Key & Explanation Manager — List & Stats (isolated per workspace)
  adminRouter.get('/answer-keys', (req: AuthedRequest, res) => {
    const workspaceAdminId = getEffectiveAdminId(req);
    const subjectId = Number(req.query.subjectId || 0);
    const bankId = Number(req.query.bankId || 0);
    const examId = Number(req.query.examId || 0);
    const filter = String(req.query.filter || 'all');
    const search = String(req.query.search || '').trim();
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));

    const where: string[] = ['q.admin_id = ?'];
    const params: any[] = [];
    let joinExam = '';

    if (examId > 0) {
      joinExam = `JOIN examination_questions eq ON eq.question_id = q.id AND eq.examination_id = ?`;
      params.push(examId);
    }
    params.push(workspaceAdminId);
    if (subjectId > 0) {
      where.push(`q.subject_id = ?`);
      params.push(subjectId);
    }
    if (bankId > 0) {
      where.push(`q.bank_id = ?`);
      params.push(bankId);
    }
    if (search) {
      where.push(`(q.question_text LIKE ? OR q.topic LIKE ? OR q.chapter LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    if (filter === 'missing_key') {
      where.push(`(q.correct_option IS NULL OR TRIM(q.correct_option) = '')`);
    } else if (filter === 'pending_ai') {
      where.push(`qe.status = 'pending'`);
    } else if (filter === 'missing_explanation') {
      where.push(
        `(LENGTH(TRIM(COALESCE(qe.explanation_text, q.explanation, ''))) = 0)`
      );
    } else if (filter === 'approved') {
      where.push(
        `q.correct_option IS NOT NULL AND COALESCE(qe.status, 'approved') = 'approved'`
      );
    }

    const whereSql = `WHERE ${where.join(' AND ')}`;

    const rows = sqlite
      .prepare(
        `SELECT q.*, sub.name as subject_name, qb.title as bank_title,
                qe.explanation_text as qe_text, qe.status as qe_status, qe.source as qe_source
         FROM questions q
         ${joinExam}
         JOIN subjects sub ON sub.id = q.subject_id
         LEFT JOIN question_banks qb ON qb.id = q.bank_id
         LEFT JOIN question_explanations qe ON qe.question_id = q.id
         ${whereSql}
         ORDER BY q.id DESC
         LIMIT ?`
      )
      .all(...params, limit) as any[];

    const qIds = rows.map((r) => r.id);
    const optMap = new Map<number, Array<{ optionKey: OptionKey; optionText: string }>>();
    if (qIds.length > 0) {
      const ph = qIds.map(() => '?').join(',');
      const optRows = sqlite
        .prepare(
          `SELECT question_id, option_key, option_text
           FROM question_options
           WHERE question_id IN (${ph})
           ORDER BY question_id ASC, option_key ASC`
        )
        .all(...qIds) as Array<{ question_id: number; option_key: OptionKey; option_text: string }>;
      for (const o of optRows) {
        let list = optMap.get(o.question_id);
        if (!list) {
          list = [];
          optMap.set(o.question_id, list);
        }
        list.push({ optionKey: o.option_key, optionText: o.option_text });
      }
    }

    const statsRow = sqlite
      .prepare(
        `SELECT
           COUNT(*) as totalQuestions,
           SUM(CASE WHEN q.correct_option IN ('A','B','C','D') THEN 1 ELSE 0 END) as verifiedKeys,
           SUM(CASE WHEN q.correct_option IS NULL OR q.correct_option NOT IN ('A','B','C','D') THEN 1 ELSE 0 END) as missingKeys,
           (SELECT COUNT(*) FROM question_explanations qe2
            JOIN questions q2 ON q2.id = qe2.question_id
            WHERE qe2.status = 'pending' AND q2.admin_id = ?) as pendingExplanations
         FROM questions q
         WHERE q.admin_id = ?`
      )
      .get(workspaceAdminId, workspaceAdminId) as any;

    const questions: QuestionRecord[] = rows.map((r) => ({
      id: r.id,
      bankId: r.bank_id ?? null,
      bankTitle: r.bank_title ?? null,
      subjectId: r.subject_id,
      subjectName: r.subject_name,
      chapter: r.chapter,
      topic: r.topic,
      difficulty: r.difficulty,
      questionNumber: r.question_number ?? null,
      questionText: r.question_text,
      questionHtml: r.question_html || '',
      imageUrl: r.image_url || '',
      sectionName: r.section_name || '',
      marks: Number(r.marks || 1),
      options: optMap.get(r.id) || [],
      correctOption: normalizeOptionKey(r.correct_option),
      explanation: r.qe_text !== null && r.qe_text !== undefined ? r.qe_text : r.explanation || '',
      explanationStatus: (r.qe_status || 'approved') as 'approved' | 'pending' | 'rejected',
      explanationSource: (r.qe_source || 'manual') as 'manual' | 'pdf' | 'html' | 'ai',
      isPublished: Boolean(r.is_published),
      createdAt: r.created_at,
    }));

    res.json({
      questions,
      stats: {
        totalQuestions: Number(statsRow?.totalQuestions || 0),
        verifiedKeys: Number(statsRow?.verifiedKeys || 0),
        missingKeys: Number(statsRow?.missingKeys || 0),
        pendingExplanations: Number(statsRow?.pendingExplanations || 0),
      },
    });
  });

  // 13. Update Single Question Answer Key & Explanation
  adminRouter.put(
    '/answer-keys/:id',
    requireAdminPermission('question_papers', 'edit'),
    (req: AuthedRequest, res) => {
    const qId = Number(req.params.id);
    const existing = sqlite
      .prepare(
        `SELECT q.id, q.admin_id, q.question_text, q.correct_option, q.explanation,
                qe.explanation_text as qe_text, qe.status as qe_status, qe.source as qe_source
         FROM questions q
         LEFT JOIN question_explanations qe ON qe.question_id = q.id
         WHERE q.id = ?`
      )
      .get(qId) as any;
    if (!existing) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    if (!enforceRecordOwnership(req, res, existing.admin_id, 'Question Paper Management', 'Question', qId)) {
      return;
    }

    const correctOption = normalizeOptionKey(req.body?.correctOption);
    const explanation = String(req.body?.explanation ?? '').trim();
    const rawStatus = String(req.body?.explanationStatus || 'approved').toLowerCase();
    const explanationStatus = (['approved', 'pending', 'rejected'].includes(rawStatus)
      ? rawStatus
      : 'approved') as 'approved' | 'pending' | 'rejected';
    const rawSource = String(req.body?.explanationSource || 'manual').toLowerCase();
    const explanationSource = (['manual', 'pdf', 'html', 'ai'].includes(rawSource)
      ? rawSource
      : 'manual') as 'manual' | 'pdf' | 'html' | 'ai';

    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(`UPDATE questions SET correct_option = ?, explanation = ? WHERE id = ?`)
        .run(
          correctOption,
          explanationStatus === 'approved' ? explanation : '',
          qId
        );

      sqlite
        .prepare(
          `INSERT INTO question_explanations (question_id, explanation_text, source, status, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(question_id) DO UPDATE SET
             explanation_text = excluded.explanation_text,
             source = excluded.source,
             status = excluded.status,
             updated_by = excluded.updated_by,
             updated_at = datetime('now')`
        )
        .run(qId, explanation, explanationSource, explanationStatus, req.session!.userId);
    });

    runWithDbRetry(() => tx.immediate());
    invalidateExamCaches();

    recordAuditEvent({
      req,
      actionType: 'UPDATED',
      action: 'Updated Answer Key & Explanation',
      module: 'Answer Keys',
      entityType: 'question',
      entityId: qId,
      entityLabel: `Question #${qId}`,
      details: `Updated answer key for Question #${qId} (Correct Option: ${correctOption || 'Unset'}, Status: ${explanationStatus}).`,
      beforeData: {
        correctOption: existing.correct_option,
        explanation: existing.qe_text ?? existing.explanation ?? '',
        explanationStatus: existing.qe_status || 'approved',
      },
      afterData: {
        correctOption,
        explanation,
        explanationStatus,
      },
    });

    res.json({ success: true });
  });

  // 14. Bulk Approve Pending AI Explanations
  adminRouter.post(
    '/answer-keys/bulk-approve',
    requireAdminPermission('question_papers', 'edit'),
    (req: AuthedRequest, res) => {
    const questionIds: number[] = Array.isArray(req.body?.questionIds)
      ? req.body.questionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    if (questionIds.length === 0) {
      res.status(400).json({ error: 'No question IDs supplied for approval.' });
      return;
    }

    const workspaceAdminId = getEffectiveAdminId(req);
    const uniqueIds = Array.from(new Set(questionIds));
    const ph = uniqueIds.map(() => '?').join(',');
    const ownedRow = sqlite
      .prepare(`SELECT COUNT(*) as c FROM questions WHERE id IN (${ph}) AND admin_id = ?`)
      .get(...uniqueIds, workspaceAdminId) as { c: number };
    if (Number(ownedRow?.c || 0) !== uniqueIds.length) {
      res.status(403).json({
        error: 'Access denied: one or more selected questions belong to another admin workspace.',
      });
      return;
    }

    const tx = sqlite.transaction(() => {
      const updateQE = sqlite.prepare(
        `UPDATE question_explanations SET status = 'approved', updated_by = ?, updated_at = datetime('now') WHERE question_id = ?`
      );
      const syncQ = sqlite.prepare(
        `UPDATE questions
         SET explanation = COALESCE((SELECT explanation_text FROM question_explanations WHERE question_id = ?), explanation)
         WHERE id = ? AND admin_id = ?`
      );
      for (const id of uniqueIds) {
        updateQE.run(req.session!.userId, id);
        syncQ.run(id, id, workspaceAdminId);
      }
    });

    runWithDbRetry(() => tx.immediate());
    invalidateExamCaches();

    recordAuditEvent({
      req,
      actionType: 'UPDATED',
      action: 'Bulk Approved Explanations',
      module: 'Answer Keys',
      details: `Approved ${questionIds.length} pending question explanation(s).`,
      afterData: {
        approvedCount: questionIds.length,
        questionIds: questionIds.slice(0, 50),
      },
    });

    res.json({ success: true, approvedCount: questionIds.length });
  });

  router.use('/admin', adminRouter);
}
