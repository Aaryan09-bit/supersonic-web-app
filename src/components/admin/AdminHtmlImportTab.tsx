import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Code2,
  FileCode2,
  Upload,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  ArrowUp,
  ArrowDown,
  Trash2,
  Save,
  Send,
  History,
  FolderOpen,
  Loader2,
  Eye,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  ExtractedDraftQuestion,
  HtmlImportHistoryRecord,
  HtmlImportSummaryDto,
  OptionKey,
  StudentRecord,
  Subject,
} from '../../types';
import type { AdminTabNavigationProps } from './AdminPortal';
import { SafeHtmlContent } from '../SafeHtmlContent';
import { validateExamAnswerKeysForPublish } from '../../utils/examAnalytics';

const OPTIONS: OptionKey[] = ['A', 'B', 'C', 'D'];

const SAMPLE_HTML_EXAM = `<!DOCTYPE html>
<html>
<head><title>MS Excel & Computer Fundamentals Mock Test</title></head>
<body>
  <div class="instructions">Answer all multiple-choice questions carefully. Each correct answer carries 1 mark.</div>
  <section>
    <h2>Section A: Spreadsheets & Memory</h2>
    <div class="question" data-question-number="1">
      <p>Q1. How many bytes are in 1 Kilobyte (2<sup>10</sup> bytes)?</p>
      <table>
        <tr><th>Unit</th><th>Power of 2</th></tr>
        <tr><td>1 KB</td><td>2<sup>10</sup></td></tr>
      </table>
      <ul class="options">
        <li>(A) 512 bytes</li>
        <li>(B) 1000 bytes</li>
        <li>(C) 1024 bytes</li>
        <li>(D) 2048 bytes</li>
      </ul>
      <p class="answer">Answer: C</p>
      <p class="explanation">Explanation: In binary computing memory, 1 Kilobyte equals 2^10 = 1024 bytes.</p>
    </div>
    <div class="question" data-question-number="2">
      <p>Q2. Which formula calculates the arithmetic mean of cells A1 through A10 in MS Excel?</p>
      <ul class="options">
        <li>(A) =SUM(A1:A10)</li>
        <li>(B) =AVERAGE(A1:A10)</li>
        <li>(C) =COUNT(A1:A10)</li>
        <li>(D) =MEAN(A1:A10)</li>
      </ul>
      <p class="answer">Answer: B</p>
      <p class="explanation">Explanation: MS Excel uses the AVERAGE() function to compute the arithmetic mean of a cell range.</p>
    </div>
  </section>
</body>
</html>`;

interface EditableHtmlQuestion extends ExtractedDraftQuestion {
  id?: number;
}

export function AdminHtmlImportTab({
  onDirtyChange,
  can,
}: AdminTabNavigationProps) {
  const [activeView, setActiveView] = useState<'importer' | 'history'>('importer');
  const [inputMode, setInputMode] = useState<'paste' | 'upload'>('paste');

  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [history, setHistory] = useState<HtmlImportHistoryRecord[]>([]);

  // HTML input state
  const [htmlCode, setHtmlCode] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [originalFilename, setOriginalFilename] = useState('pasted-exam.html');
  const [sanitizedSourceHtml, setSanitizedSourceHtml] = useState('');

  // Exam metadata
  const [reopenedImportId, setReopenedImportId] = useState<number | null>(null);
  const [examName, setExamName] = useState('');
  const [subjectId, setSubjectId] = useState<number>(0);
  const [chapter, setChapter] = useState('General');
  const [testSeries, setTestSeries] = useState('');
  const [description, setDescription] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [marksPerQuestion, setMarksPerQuestion] = useState(1);
  const [negativeMarking, setNegativeMarking] = useState(0);
  const [assignmentType, setAssignmentType] = useState<'all' | 'course' | 'selected'>('all');
  const [targetCourse, setTargetCourse] = useState('DCA');
  const [targetStudentIds, setTargetStudentIds] = useState<number[]>([]);
  const [allowAnswerReview, setAllowAnswerReview] = useState(true);

  // Parsed output
  const [questions, setQuestions] = useState<EditableHtmlQuestion[]>([]);
  const [summary, setSummary] = useState<HtmlImportSummaryDto | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [instructions, setInstructions] = useState<string[]>([]);
  const [previewRichTempId, setPreviewRichTempId] = useState<string | null>(null);

  // UI state
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    onDirtyChange?.(questions.length > 0 || htmlCode.trim().length > 0);
    return () => onDirtyChange?.(false);
  }, [questions.length, htmlCode, onDirtyChange]);

  async function loadInitial() {
    try {
      const [subRes, stuRes, histRes] = await Promise.all([
        !can || can('subjects', 'view')
          ? apiRequest<{ subjects: Subject[] }>('/api/admin/subjects').catch(() => ({
              subjects: [],
            }))
          : Promise.resolve({ subjects: [] }),
        !can || can('students', 'view')
          ? apiRequest<{ students: StudentRecord[] }>('/api/admin/students?limit=200').catch(() => ({
              students: [],
            }))
          : Promise.resolve({ students: [] }),
        apiRequest<{ imports: HtmlImportHistoryRecord[] }>('/api/admin/html-imports'),
      ]);
      const activeSubs = (subRes.subjects || []).filter((s) => s.status !== 'archived');
      setSubjects(activeSubs);
      if (activeSubs.length > 0 && !subjectId) {
        setSubjectId(activeSubs[0].id);
      }
      setStudents(stuRes.students || []);
      setHistory(histRes.imports || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load subjects and import history.');
    }
  }

  useEffect(() => {
    loadInitial();
  }, []);

  const courses = useMemo(() => {
    const set = new Set<string>(['DCA', 'ADCA', 'Tally Prime', 'CCC']);
    students.forEach((s) => {
      if (s.course) set.add(s.course);
    });
    return Array.from(set);
  }, [students]);

  const keyValidation = useMemo(
    () => validateExamAnswerKeysForPublish(questions),
    [questions]
  );

  const computedTotalMarks = useMemo(() => {
    const sum = questions.reduce(
      (acc, q) => acc + Number(q.marks ?? marksPerQuestion),
      0
    );
    return Number(sum.toFixed(2));
  }, [questions, marksPerQuestion]);

  async function handleProcessHtml() {
    setError('');
    setSuccessMsg('');
    if (inputMode === 'paste' && !htmlCode.trim()) {
      setError('Paste complete HTML code of your question paper first.');
      return;
    }
    if (inputMode === 'upload' && !selectedFile) {
      setError('Choose an .html or .htm file to import.');
      return;
    }

    setProcessing(true);
    try {
      let res: {
        originalFilename: string;
        detectedTitle: string;
        instructions: string[];
        questions: EditableHtmlQuestion[];
        summary: HtmlImportSummaryDto;
        warnings: string[];
        sanitizedArchiveHtml: string;
      };

      if (inputMode === 'upload' && selectedFile) {
        const fd = new FormData();
        fd.append('file', selectedFile);
        fd.append('chapter', chapter);
        fd.append('marksPerQuestion', String(marksPerQuestion));
        fd.append('negativeMarking', String(negativeMarking));
        res = await apiRequest('/api/admin/html-imports/parse', {
          method: 'POST',
          body: fd,
        });
      } else {
        res = await apiRequest('/api/admin/html-imports/parse', {
          method: 'POST',
          body: {
            htmlCode,
            originalFilename: 'pasted-exam.html',
            chapter,
            marksPerQuestion,
            negativeMarking,
          },
        });
      }

      setReopenedImportId(null);
      setOriginalFilename(res.originalFilename);
      setQuestions(res.questions || []);
      setSummary(res.summary);
      setWarnings(res.warnings || []);
      setInstructions(res.instructions || []);
      setSanitizedSourceHtml(res.sanitizedArchiveHtml || '');
      if (!examName.trim() && res.detectedTitle) {
        setExamName(res.detectedTitle);
      }
      if ((res.questions || []).length === 0) {
        setError(
          'No structured MCQ questions were detected in the HTML. Ensure questions use numbered headings/paragraphs or .question containers with A-D options.'
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to parse HTML question paper.');
    } finally {
      setProcessing(false);
    }
  }

  function updateQuestion(tempId: string, patch: Partial<EditableHtmlQuestion>) {
    setQuestions((prev) =>
      prev.map((q) => (q.tempId === tempId ? { ...q, ...patch } : q))
    );
  }

  function moveQuestion(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      const temp = next[index];
      next[index] = next[target];
      next[target] = temp;
      return next.map((q, i) => ({ ...q, questionNumber: i + 1 }));
    });
  }

  async function handleSaveOrPublish(publish: boolean) {
    setError('');
    setSuccessMsg('');
    setPublishConfirmOpen(false);

    if (!examName.trim() || !subjectId) {
      setError('Exam name and subject are required.');
      return;
    }
    if (questions.length === 0) {
      setError('Import at least one structured question first.');
      return;
    }
    if (publish && !keyValidation.canPublish) {
      setError(
        `Cannot publish: ${keyValidation.missingCount} question(s) (Q${keyValidation.missingNumbers.join(', Q')}) are missing verified answer keys. Provide all keys or save as Draft.`
      );
      return;
    }

    setSaving(true);
    try {
      const payload = {
        examName: examName.trim(),
        originalFilename,
        subjectId,
        chapter,
        testSeries: testSeries.trim(),
        description: description.trim() || instructions.join(' '),
        durationMinutes,
        marksPerQuestion,
        totalMarks: computedTotalMarks,
        negativeMarking,
        assignmentType,
        targetCourse: assignmentType === 'course' ? targetCourse : null,
        targetStudentIds: assignmentType === 'selected' ? targetStudentIds : [],
        isPublished: publish,
        allowAnswerReview,
        sourceHtml: sanitizedSourceHtml,
        questions,
      };

      if (reopenedImportId) {
        await apiRequest(`/api/admin/html-imports/${reopenedImportId}`, {
          method: 'PUT',
          body: payload,
        });
        setSuccessMsg(
          publish
            ? `Updated and published HTML exam "${examName.trim()}" (${questions.length} questions).`
            : `Updated draft HTML exam "${examName.trim()}".`
        );
      } else {
        await apiRequest('/api/admin/html-imports/save', {
          method: 'POST',
          body: payload,
        });
        setSuccessMsg(
          publish
            ? `Published HTML exam "${examName.trim()}" with ${questions.length} structured questions.`
            : `Saved HTML exam "${examName.trim()}" as Draft in Import History.`
        );
      }

      setQuestions([]);
      setSummary(null);
      setWarnings([]);
      setHtmlCode('');
      setSelectedFile(null);
      setReopenedImportId(null);
      await loadInitial();
    } catch (err: any) {
      setError(err?.message || 'Failed to save HTML examination.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReopenImport(id: number) {
    setError('');
    setSuccessMsg('');
    try {
      const res = await apiRequest<{
        importRecord: {
          id: number;
          examName: string;
          originalFilename: string;
          subjectId: number;
          chapter: string;
          testSeries: string;
          description: string;
          durationMinutes: number;
          marksPerQuestion: number;
          negativeMarking: number;
          assignmentType: 'all' | 'course' | 'selected';
          targetCourse: string;
          targetStudentIds: number[];
          allowAnswerReview: boolean;
          sourceHtml: string;
        };
        questions: EditableHtmlQuestion[];
      }>(`/api/admin/html-imports/${id}`);

      const rec = res.importRecord;
      setReopenedImportId(rec.id);
      setExamName(rec.examName);
      setOriginalFilename(rec.originalFilename);
      if (rec.subjectId) setSubjectId(rec.subjectId);
      setChapter(rec.chapter || 'General');
      setTestSeries(rec.testSeries || '');
      setDescription(rec.description || '');
      setDurationMinutes(rec.durationMinutes || 30);
      setMarksPerQuestion(rec.marksPerQuestion || 1);
      setNegativeMarking(rec.negativeMarking || 0);
      setAssignmentType(rec.assignmentType || 'all');
      if (rec.targetCourse) setTargetCourse(rec.targetCourse);
      setTargetStudentIds(rec.targetStudentIds || []);
      setAllowAnswerReview(rec.allowAnswerReview);
      setSanitizedSourceHtml(rec.sourceHtml || '');
      setQuestions(res.questions || []);

      const verifiedCount = (res.questions || []).filter((q) => q.correctOption !== null).length;
      setSummary({
        totalDetected: res.questions.length,
        mcqCount: res.questions.length,
        verifiedAnswerKeyCount: verifiedCount,
        missingAnswerKeyCount: res.questions.length - verifiedCount,
        errorCount: 0,
        duplicateNumbers: [],
        missingNumbers: [],
        sectionsDetected: [],
        sanitizedScriptsRemoved: 0,
      });
      setActiveView('importer');
      setSuccessMsg(`Reopened "${rec.examName}" for verification and editing.`);
    } catch (err: any) {
      setError(err?.message || 'Could not reopen imported HTML exam.');
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & View Switcher */}
      <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-[#172B4D] dark:text-white flex items-center gap-2">
            <Code2 className="w-5 h-5 text-[#2196F3]" />
            HTML Exam Importer
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Paste HTML question paper code or upload an .html/.htm file. All scripts and unsafe handlers are sanitized before extracting structured MCQs, tables, math expressions, and answer keys.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#CBDDF5] dark:border-slate-700 overflow-hidden text-xs">
          <button
            type="button"
            onClick={() => setActiveView('importer')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold whitespace-nowrap ${
              activeView === 'importer'
                ? 'bg-[#2196F3] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Import & Edit
          </button>
          <button
            type="button"
            onClick={() => setActiveView('history')}
            data-testid="html-import-history-tab"
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold whitespace-nowrap ${
              activeView === 'history'
                ? 'bg-[#2196F3] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Import History ({history.length})
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs sm:text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs sm:text-sm text-emerald-800 dark:text-emerald-300 flex items-start gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {activeView === 'history' ? (
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E6F0FC] dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
              HTML Exam Import History
            </h3>
            <span className="text-xs text-slate-500 font-mono-tabular">
              {history.length} Record(s)
            </span>
          </div>
          {history.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No HTML exams imported yet. Switch to Import & Edit to process your first HTML question paper.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Exam Name</th>
                    <th className="px-4 py-3 font-semibold">Original HTML File</th>
                    <th className="px-4 py-3 font-semibold">Subject / Series</th>
                    <th className="px-4 py-3 font-semibold text-right">Questions</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Imported By</th>
                    <th className="px-4 py-3 font-semibold">Date & Time</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800">
                  {history.map((item) => (
                    <tr key={item.id} className="hover:bg-[#FAFCFF] dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-semibold text-[#172B4D] dark:text-white">
                        {item.examName}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                        {item.originalFilename}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {item.subjectName || '-'}
                        {item.testSeries ? ` · ${item.testSeries}` : ''}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular">
                        {item.questionCount} ({item.verifiedKeysCount} keys)
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold ${
                            item.isExamPublished
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : item.importStatus === 'needs_review'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {item.isExamPublished
                            ? 'Published'
                            : item.importStatus === 'needs_review'
                            ? 'Needs Key Review'
                            : 'Draft'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                        {item.importedByName}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-slate-500">
                        {new Date(item.importedAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleReopenImport(item.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] text-[#1976D2] dark:text-[#64B5F6] font-semibold whitespace-nowrap"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Reopen & Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Step 1: HTML Source Editor/Upload + Metadata */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-[#CBDDF5] dark:border-slate-700 overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => setInputMode('paste')}
                    className={`px-3 py-1.5 font-semibold whitespace-nowrap ${
                      inputMode === 'paste'
                        ? 'bg-[#2196F3] text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    1. Paste HTML Code
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputMode('upload')}
                    className={`px-3 py-1.5 font-semibold whitespace-nowrap ${
                      inputMode === 'upload'
                        ? 'bg-[#2196F3] text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    2. Upload HTML File
                  </button>
                </div>

                {inputMode === 'paste' && (
                  <button
                    type="button"
                    onClick={() => setHtmlCode(SAMPLE_HTML_EXAM)}
                    className="text-xs font-semibold text-[#2196F3] hover:underline"
                  >
                    Load Sample HTML Paper
                  </button>
                )}
              </div>

              {inputMode === 'paste' ? (
                <div>
                  <label htmlFor="html-code-editor" className="sr-only">
                    Paste HTML Question Paper Code
                  </label>
                  <textarea
                    id="html-code-editor"
                    data-testid="html-code-editor"
                    rows={12}
                    value={htmlCode}
                    onChange={(e) => setHtmlCode(e.target.value)}
                    placeholder="Paste complete HTML code of your question paper here... (Scripts, iframes, and event handlers are automatically stripped)"
                    className="w-full px-3.5 py-3 text-xs font-mono leading-relaxed rounded-xl border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-950 text-[#172B4D] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
                  />
                </div>
              ) : (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-[#BCD5F5] dark:border-slate-700 rounded-xl p-10 text-center cursor-pointer hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40"
                >
                  <Upload className="w-8 h-8 text-[#2196F3] mx-auto mb-2" />
                  <p className="text-sm font-semibold text-[#172B4D] dark:text-white">
                    {selectedFile
                      ? `Selected: ${selectedFile.name}`
                      : 'Click to upload an .html or .htm file'}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Parsed securely on the server without executing any JavaScript
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".html,.htm,text/html"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setSelectedFile(f);
                    }}
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  Untrusted HTML is strictly sanitized — scripts & handlers never execute.
                </div>
                <button
                  type="button"
                  disabled={processing}
                  onClick={handleProcessHtml}
                  data-testid="html-import-process-btn"
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {processing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Processing HTML...
                    </>
                  ) : (
                    <>
                      <Code2 className="w-4 h-4" />
                      Import & Process Exam
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Right: Metadata */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 space-y-3.5">
              <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                Exam Details & Assignment
                {reopenedImportId && (
                  <span className="ml-2 text-xs text-[#2196F3] font-semibold">
                    (Editing Import #{reopenedImportId})
                  </span>
                )}
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="html-exam-name"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Exam Name
                  </label>
                  <input
                    id="html-exam-name"
                    type="text"
                    value={examName}
                    onChange={(e) => setExamName(e.target.value)}
                    placeholder="e.g. HTML Imported Computer Test"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label
                    htmlFor="html-subject"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Subject
                  </label>
                  <select
                    id="html-subject"
                    value={subjectId}
                    onChange={(e) => setSubjectId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="html-chapter"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Chapter
                  </label>
                  <input
                    id="html-chapter"
                    type="text"
                    value={chapter}
                    onChange={(e) => setChapter(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label
                    htmlFor="html-series"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Test Series (Optional)
                  </label>
                  <input
                    id="html-series"
                    type="text"
                    value={testSeries}
                    onChange={(e) => setTestSeries(e.target.value)}
                    placeholder="e.g. Weekly Mock Series"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label
                    htmlFor="html-duration"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Duration (Minutes)
                  </label>
                  <input
                    id="html-duration"
                    type="number"
                    min={5}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value) || 30)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label
                    htmlFor="html-marks"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Marks / Question
                  </label>
                  <input
                    id="html-marks"
                    type="number"
                    step="0.25"
                    min={0.25}
                    value={marksPerQuestion}
                    onChange={(e) => setMarksPerQuestion(Number(e.target.value) || 1)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label
                    htmlFor="html-neg"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Negative Marking
                  </label>
                  <input
                    id="html-neg"
                    type="number"
                    step="0.25"
                    min={0}
                    value={negativeMarking}
                    onChange={(e) => setNegativeMarking(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="html-assign"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Assign Students / Groups
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      id="html-assign"
                      value={assignmentType}
                      onChange={(e) => setAssignmentType(e.target.value as any)}
                      className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="all">All Students</option>
                      <option value="course">Course / Class</option>
                      <option value="selected">Selected Students</option>
                    </select>
                    {assignmentType === 'course' && (
                      <select
                        value={targetCourse}
                        onChange={(e) => setTargetCourse(e.target.value)}
                        className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        {courses.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-2 flex items-center justify-between text-xs pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowAnswerReview}
                      onChange={(e) => setAllowAnswerReview(e.target.checked)}
                    />
                    Enable Answer Review & Explanations
                  </label>
                  <span className="font-mono-tabular font-bold text-[#172B4D] dark:text-white">
                    Total: {computedTotalMarks} Marks
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Step 2: Import Summary + Question Preview & Editing */}
          {summary && questions.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
              {/* Summary Strip */}
              <div
                data-testid="html-import-summary"
                className="grid grid-cols-2 sm:grid-cols-5 gap-3"
              >
                <div className="p-3 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/60 border border-[#DCE8F8] dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Detected</div>
                  <div className="text-lg font-bold font-mono-tabular text-[#172B4D] dark:text-white">
                    {questions.length}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/60 border border-[#DCE8F8] dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">MCQs</div>
                  <div className="text-lg font-bold font-mono-tabular text-[#2196F3]">
                    {summary.mcqCount}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-400">Verified Keys</div>
                  <div className="text-lg font-bold font-mono-tabular text-emerald-700 dark:text-emerald-300">
                    {questions.length - keyValidation.missingCount}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50">
                  <div className="text-[11px] text-amber-800 dark:text-amber-300">Missing Keys</div>
                  <div className="text-lg font-bold font-mono-tabular text-amber-700 dark:text-amber-300">
                    {keyValidation.missingCount}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Errors / Stripped</div>
                  <div className="text-lg font-bold font-mono-tabular text-slate-700 dark:text-slate-200">
                    {summary.errorCount} / {summary.sanitizedScriptsRemoved}
                  </div>
                </div>
              </div>

              {warnings.length > 0 && (
                <ul className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg p-3.5 list-disc pl-5 space-y-1">
                  {warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}

              {/* Editable Structured Questions */}
              <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
                {questions.map((q, idx) => (
                  <div
                    key={q.tempId}
                    data-testid={`html-question-card-${idx + 1}`}
                    className={`p-4 rounded-xl border space-y-3 ${
                      !q.correctOption
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50/25 dark:bg-amber-950/10'
                        : 'border-[#DCE8F8] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-900/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <label className="inline-flex items-center gap-1 font-semibold">
                          Q#
                          <input
                            type="number"
                            min={1}
                            value={q.questionNumber}
                            onChange={(e) =>
                              updateQuestion(q.tempId, {
                                questionNumber: Number(e.target.value) || idx + 1,
                              })
                            }
                            className="w-14 px-2 py-1 font-mono-tabular rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                        </label>
                        {q.sectionName && (
                          <span className="text-slate-500 font-medium">{q.sectionName}</span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {q.questionHtml && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewRichTempId(
                                previewRichTempId === q.tempId ? null : q.tempId
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#2196F3]"
                          >
                            <Eye className="w-3 h-3" />
                            {previewRichTempId === q.tempId ? 'Hide Preview' : 'Rich Preview'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveQuestion(idx, -1)}
                          aria-label={`Move question ${q.questionNumber} up`}
                          className="p-1.5 rounded border border-[#DCE8F8] dark:border-slate-700 disabled:opacity-40"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === questions.length - 1}
                          onClick={() => moveQuestion(idx, 1)}
                          aria-label={`Move question ${q.questionNumber} down`}
                          className="p-1.5 rounded border border-[#DCE8F8] dark:border-slate-700 disabled:opacity-40"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setQuestions((prev) => prev.filter((item) => item.tempId !== q.tempId))
                          }
                          aria-label={`Delete question ${q.questionNumber}`}
                          className="p-1.5 rounded text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Safe Rendered Preview (Tables / Math / Images) */}
                    {(previewRichTempId === q.tempId ||
                      /<(?:table|sup|sub|img)\b/i.test(q.questionHtml || '')) && (
                      <div className="p-3 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                          Sanitized Student View Preview
                        </div>
                        <SafeHtmlContent
                          html={q.questionHtml}
                          fallbackText={q.questionText}
                          imageUrl={q.imageUrl}
                        />
                      </div>
                    )}

                    <textarea
                      rows={2}
                      value={q.questionText}
                      onChange={(e) =>
                        updateQuestion(q.tempId, {
                          questionText: e.target.value,
                        })
                      }
                      aria-label={`Question ${q.questionNumber} text`}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {OPTIONS.map((key) => (
                        <div key={key} className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded bg-[#EBF5FF] dark:bg-slate-800 text-xs font-mono-tabular font-bold flex items-center justify-center shrink-0">
                            {key}
                          </span>
                          <input
                            type="text"
                            value={q.options[key]}
                            onChange={(e) =>
                              updateQuestion(q.tempId, {
                                options: { ...q.options, [key]: e.target.value },
                              })
                            }
                            aria-label={`Question ${q.questionNumber} option ${key}`}
                            className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Verified Answer Key
                        </label>
                        <select
                          value={q.correctOption || ''}
                          onChange={(e) =>
                            updateQuestion(q.tempId, {
                              correctOption: (e.target.value || null) as OptionKey | null,
                            })
                          }
                          data-testid={`html-q-key-${idx + 1}`}
                          aria-label={`Verified answer key for question ${q.questionNumber}`}
                          className={`w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border ${
                            q.correctOption
                              ? 'border-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                              : 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                          }`}
                        >
                          <option value="">-- Needs Verification --</option>
                          {OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              Option {opt}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-2 grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            Marks
                          </label>
                          <input
                            type="number"
                            step="0.25"
                            min={0.25}
                            value={q.marks ?? marksPerQuestion}
                            onChange={(e) =>
                              updateQuestion(q.tempId, { marks: Number(e.target.value) || 1 })
                            }
                            className="w-full px-2 py-1.5 text-xs font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            Neg
                          </label>
                          <input
                            type="number"
                            step="0.25"
                            min={0}
                            value={q.negativeMarks ?? negativeMarking}
                            onChange={(e) =>
                              updateQuestion(q.tempId, {
                                negativeMarks: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full px-2 py-1.5 text-xs font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                        </div>
                      </div>

                      <div className="sm:col-span-7">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Explanation
                        </label>
                        <textarea
                          rows={2}
                          value={q.explanation}
                          onChange={(e) =>
                            updateQuestion(q.tempId, { explanation: e.target.value })
                          }
                          placeholder="Add or refine the educational explanation..."
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Save / Publish Footer */}
              <div className="pt-4 border-t border-[#E6F0FC] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  {keyValidation.canPublish ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      All {questions.length} answer keys verified — ready to publish!
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      {keyValidation.missingCount} question(s) need manual answer key verification before publishing.
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSaveOrPublish(false)}
                    data-testid="html-save-draft-btn"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] text-[#172B4D] dark:text-white whitespace-nowrap"
                  >
                    <Save className="w-4 h-4" />
                    Save as Draft
                  </button>
                  <button
                    type="button"
                    disabled={saving || !keyValidation.canPublish}
                    onClick={() => setPublishConfirmOpen(true)}
                    data-testid="html-publish-btn"
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white whitespace-nowrap"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    Publish Imported Exam
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Publish Confirmation Dialog */}
      {publishConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="html-publish-confirm-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3
              id="html-publish-confirm-title"
              className="text-base font-bold text-[#172B4D] dark:text-white"
            >
              Confirm Publishing HTML Examination
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Publish <strong>{examName || 'this examination'}</strong> with{' '}
              <strong>{questions.length} verified structured questions</strong> ({computedTotalMarks}{' '}
              total marks, {durationMinutes} minutes)? Assigned students will immediately be able to start the test.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPublishConfirmOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSaveOrPublish(true)}
                data-testid="html-confirm-publish-btn"
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                Confirm & Publish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
