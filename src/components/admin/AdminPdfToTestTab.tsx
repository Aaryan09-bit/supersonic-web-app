import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileUp,
  FileText,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  ImagePlus,
  KeyRound,
  Send,
  Save,
  Loader2,
  Library,
  Check,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  BuiltInPdfItem,
  ExtractedDraftQuestion,
  OptionKey,
  StudentRecord,
  Subject,
} from '../../types';
import type { AdminTabNavigationProps } from './AdminPortal';
import { validateExamAnswerKeysForPublish } from '../../utils/examAnalytics';

const OPTIONS: OptionKey[] = ['A', 'B', 'C', 'D'];

export function AdminPdfToTestTab({
  onDirtyChange,
  can,
}: AdminTabNavigationProps) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [builtInPdfs, setBuiltInPdfs] = useState<BuiltInPdfItem[]>([]);
  const [loadingInit, setLoadingInit] = useState(true);

  // Source PDFs
  const [uploadedFiles, setUploadedFiles] = useState<File[]>([]);
  const [selectedBuiltIn, setSelectedBuiltIn] = useState<string[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [extractWarnings, setExtractWarnings] = useState<string[]>([]);
  const [extractSummary, setExtractSummary] = useState<string>('');

  // Exam metadata
  const [examTitle, setExamTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subjectId, setSubjectId] = useState<number>(0);
  const [chapter, setChapter] = useState('General');
  const [topic, setTopic] = useState('MS Office & Computer Fundamentals');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [marksPerQuestion, setMarksPerQuestion] = useState(1);
  const [negativeMarking, setNegativeMarking] = useState(0);
  const [assignmentType, setAssignmentType] = useState<'all' | 'course' | 'selected'>('all');
  const [targetCourse, setTargetCourse] = useState('DCA');
  const [targetStudentIds, setTargetStudentIds] = useState<number[]>([]);
  const [allowAnswerReview, setAllowAnswerReview] = useState(true);

  // Extracted draft questions
  const [questions, setQuestions] = useState<ExtractedDraftQuestion[]>([]);
  const [uploadingAnswerKey, setUploadingAnswerKey] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [uploadingImgTempId, setUploadingImgTempId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const answerKeyInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    onDirtyChange?.(questions.length > 0);
    return () => onDirtyChange?.(false);
  }, [questions.length, onDirtyChange]);

  useEffect(() => {
    let active = true;
    async function loadData() {
      setLoadingInit(true);
      try {
        const [subRes, libRes, stuRes] = await Promise.all([
          !can || can('subjects', 'view')
            ? apiRequest<{ subjects: Subject[] }>('/api/admin/subjects').catch(() => ({
                subjects: [],
              }))
            : Promise.resolve({ subjects: [] }),
          apiRequest<{ builtInPdfs: BuiltInPdfItem[] }>('/api/admin/pdf-library'),
          !can || can('students', 'view')
            ? apiRequest<{ students: StudentRecord[] }>('/api/admin/students?limit=200').catch(() => ({
                students: [],
              }))
            : Promise.resolve({ students: [] }),
        ]);
        if (!active) return;
        const activeSubs = subRes.subjects.filter((s) => s.status !== 'archived');
        setSubjects(activeSubs);
        const msSub = activeSubs.find((s) => /ms office/i.test(s.name)) || activeSubs[0];
        if (msSub) setSubjectId(msSub.id);
        setBuiltInPdfs(libRes.builtInPdfs || []);
        setStudents(stuRes.students || []);
      } catch (err: any) {
        if (active) setError(err?.message || 'Failed to load PDF library data.');
      } finally {
        if (active) setLoadingInit(false);
      }
    }
    loadData();
    return () => {
      active = false;
    };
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

  const pendingAiCount = useMemo(
    () =>
      questions.filter(
        (q) =>
          q.explanation &&
          q.explanationSource === 'ai' &&
          q.explanationStatus === 'pending'
      ).length,
    [questions]
  );

  const computedTotalMarks = useMemo(() => {
    const sum = questions.reduce(
      (acc, q) => acc + Number(q.marks || marksPerQuestion),
      0
    );
    return Number(sum.toFixed(2));
  }, [questions, marksPerQuestion]);

  async function handleExtractPdfs() {
    setError('');
    setSuccessMsg('');
    setExtractWarnings([]);
    if (uploadedFiles.length === 0 && selectedBuiltIn.length === 0) {
      setError('Upload one or more PDFs or select a PDF set from the institute library.');
      return;
    }

    setExtracting(true);
    try {
      const formData = new FormData();
      if (subjectId) formData.append('subjectId', String(subjectId));
      formData.append('chapter', chapter);
      formData.append('topic', topic);
      formData.append('marksPerQuestion', String(marksPerQuestion));
      if (selectedBuiltIn.length > 0) {
        formData.append('builtInFileNames', JSON.stringify(selectedBuiltIn));
      }
      for (const f of uploadedFiles) {
        formData.append('files', f);
      }

      const res = await apiRequest<{
        questions: ExtractedDraftQuestion[];
        processedFiles: Array<{
          fileName: string;
          extractedCount: number;
          verifiedKeysCount: number;
          method: string;
        }>;
        warnings: string[];
        summary: {
          totalDetected: number;
          verifiedAnswerKeyCount: number;
          missingAnswerKeyCount: number;
        };
      }>('/api/admin/pdf-to-test/extract', {
        method: 'POST',
        body: formData,
      });

      setQuestions(res.questions || []);
      setExtractWarnings(res.warnings || []);
      setExtractSummary(
        `Extracted ${res.summary.totalDetected} questions (${res.summary.verifiedAnswerKeyCount} verified answer keys, ${res.summary.missingAnswerKeyCount} missing keys) from ${res.processedFiles.length} PDF(s).`
      );
      if (!examTitle.trim()) {
        const firstName =
          uploadedFiles[0]?.name ||
          builtInPdfs.find((b) => b.fileName === selectedBuiltIn[0])?.displayTitle ||
          'PDF Online Examination';
        setExamTitle(firstName.replace(/\.pdf$/i, ''));
      }
    } catch (err: any) {
      setError(err?.message || 'PDF question extraction failed.');
    } finally {
      setExtracting(false);
    }
  }

  async function handleUploadAnswerKeyPdf(file: File) {
    setUploadingAnswerKey(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<{
        answerKeyMap: Record<string, OptionKey>;
        count: number;
        method: string;
      }>('/api/admin/pdf-to-test/extract-answer-key', {
        method: 'POST',
        body: fd,
      });

      let matched = 0;
      setQuestions((prev) =>
        prev.map((q) => {
          const found = res.answerKeyMap[String(q.questionNumber)];
          if (found) {
            matched++;
            return {
              ...q,
              correctOption: found,
              warnings: (q.warnings || []).filter((w) => !/answer key/i.test(w)),
            };
          }
          return q;
        })
      );
      setSuccessMsg(
        `Imported Answer Key PDF (${res.count} keys detected) and matched ${matched} question(s).`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to parse Answer Key PDF.');
    } finally {
      setUploadingAnswerKey(false);
    }
  }

  async function handleGenerateAiExplanations() {
    setError('');
    setSuccessMsg('');
    const targets = questions.filter((q) => q.correctOption && !q.explanation.trim());
    if (targets.length === 0) {
      setError(
        'All questions with verified answer keys already have explanations, or no answer keys are verified yet.'
      );
      return;
    }

    setGeneratingAi(true);
    try {
      const res = await apiRequest<{
        explanations: Array<{
          tempId?: string;
          questionNumber: number;
          explanation: string;
          status: 'pending';
          source: 'ai';
        }>;
      }>('/api/admin/pdf-to-test/generate-explanations', {
        method: 'POST',
        body: {
          questions: targets.slice(0, 25).map((q) => ({
            tempId: q.tempId,
            questionNumber: q.questionNumber,
            questionText: q.questionText,
            options: q.options,
            correctOption: q.correctOption,
            subjectName: q.subjectName,
          })),
        },
      });

      const byTemp = new Map(res.explanations.map((e) => [e.tempId, e.explanation]));
      setQuestions((prev) =>
        prev.map((q) => {
          const aiExp = byTemp.get(q.tempId);
          if (!aiExp) return q;
          return {
            ...q,
            explanation: aiExp,
            explanationSource: 'ai',
            explanationStatus: 'pending',
          };
        })
      );
      setSuccessMsg(
        `Generated ${res.explanations.length} AI-suggested explanation(s). Please review and click Approve on each before publishing.`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to generate AI explanations.');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleUploadQuestionImage(tempId: string, file: File) {
    setUploadingImgTempId(tempId);
    setError('');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await apiRequest<{ imageUrl: string }>('/api/admin/question-images', {
        method: 'POST',
        body: fd,
      });
      setQuestions((prev) =>
        prev.map((q) => (q.tempId === tempId ? { ...q, imageUrl: res.imageUrl } : q))
      );
    } catch (err: any) {
      setError(err?.message || 'Image upload failed.');
    } finally {
      setUploadingImgTempId(null);
    }
  }

  function updateQuestion(tempId: string, patch: Partial<ExtractedDraftQuestion>) {
    setQuestions((prev) =>
      prev.map((q) => (q.tempId === tempId ? { ...q, ...patch } : q))
    );
  }

  function approveAllPendingAi() {
    setQuestions((prev) =>
      prev.map((q) =>
        q.explanationSource === 'ai' && q.explanationStatus === 'pending'
          ? { ...q, explanationStatus: 'approved' }
          : q
      )
    );
  }

  async function handleSaveExam(publish: boolean) {
    setError('');
    setSuccessMsg('');
    if (!examTitle.trim() || !subjectId) {
      setError('Examination title and subject are required.');
      return;
    }
    if (questions.length === 0) {
      setError('Extract at least one question before saving.');
      return;
    }
    if (publish && !keyValidation.canPublish) {
      setError(
        `Cannot publish: ${keyValidation.missingCount} question(s) are missing verified answer keys. Provide all keys or save as Draft.`
      );
      return;
    }
    if (publish && pendingAiCount > 0) {
      setError(
        `Please review and approve ${pendingAiCount} pending AI-suggested explanation(s) before publishing.`
      );
      return;
    }

    setSaving(true);
    try {
      const fileLabel =
        uploadedFiles.map((f) => f.name).join(', ') ||
        selectedBuiltIn.join(', ') ||
        null;

      const res = await apiRequest<{
        examId: number;
        bankId: number;
        questionCount: number;
        isPublished: boolean;
      }>('/api/admin/pdf-to-test/save-exam', {
        method: 'POST',
        body: {
          title: examTitle.trim(),
          description: description.trim(),
          subjectId,
          chapter,
          topic,
          fileName: fileLabel,
          durationMinutes,
          marksPerQuestion,
          totalMarks: computedTotalMarks,
          negativeMarking,
          assignmentType,
          targetCourse: assignmentType === 'course' ? targetCourse : null,
          targetStudentIds: assignmentType === 'selected' ? targetStudentIds : [],
          isPublished: publish,
          allowAnswerReview,
          questions,
        },
      });

      setSuccessMsg(
        publish
          ? `Published examination "${examTitle.trim()}" with ${res.questionCount} verified questions. Assigned students can now start the test!`
          : `Saved draft examination "${examTitle.trim()}" with ${res.questionCount} questions.`
      );
      setQuestions([]);
      setUploadedFiles([]);
      setSelectedBuiltIn([]);
      setExamTitle('');
      setDescription('');
    } catch (err: any) {
      setError(err?.message || 'Failed to save examination.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#172B4D] dark:text-white">
              PDF to Online Test Converter
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
              Upload one or multiple text/scanned question PDFs — or select directly from the 42 seeded institute MCQ sets — verify answer keys, review explanations, and publish directly to students.
            </p>
          </div>
          <div className="text-right font-mono-tabular text-xs text-slate-500">
            <div>{builtInPdfs.length} Institute PDF Sets Ready</div>
            <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
              {builtInPdfs.reduce((s, p) => s + p.seededQuestionsCount, 0)} Verified MCQs Seeded
            </div>
          </div>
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

      {/* Step 1: Upload / Pick PDFs + Exam Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: PDF Sources */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172B4D] dark:text-white flex items-center gap-2">
              <FileUp className="w-4 h-4 text-[#2196F3]" />
              1. Upload Question PDF(s)
            </h3>
            <span className="text-[11px] text-slate-500">Text & Scanned OCR Supported</span>
          </div>

          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-[#BCD5F5] dark:border-slate-700 rounded-xl p-6 text-center cursor-pointer hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40 transition-colors"
          >
            <FileText className="w-8 h-8 text-[#2196F3] mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#172B4D] dark:text-white">
              Click to select one or multiple PDF files
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Supports MCQs, numbering formats, embedded answer keys, and OCR for scanned PDFs (max 10 files)
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              aria-label="Upload question PDF files"
              onChange={(e) => {
                const list = Array.from(e.target.files || []);
                if (list.length > 0) setUploadedFiles(list);
              }}
              className="hidden"
            />
          </div>

          {uploadedFiles.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Selected Upload Files ({uploadedFiles.length})
              </div>
              <div className="space-y-1">
                {uploadedFiles.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#F3F8FF] dark:bg-slate-800 text-xs"
                  >
                    <span className="truncate font-medium">{f.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setUploadedFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove ${f.name}`}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Built-in 42 Institute PDFs Picker */}
          <div className="pt-3 border-t border-[#E6F0FC] dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#172B4D] dark:text-white flex items-center gap-1.5">
                <Library className="w-3.5 h-3.5 text-[#2196F3]" />
                Or Pick from Institute PDF Library ({builtInPdfs.length} Sets)
              </span>
              {selectedBuiltIn.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedBuiltIn([])}
                  className="text-[11px] text-[#2196F3] hover:underline"
                >
                  Clear ({selectedBuiltIn.length})
                </button>
              )}
            </div>

            {loadingInit ? (
              <div className="text-xs text-slate-500 py-4 text-center">
                Loading institute PDF library...
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto border border-[#DCE8F8] dark:border-slate-700 rounded-lg divide-y divide-[#EEF5FD] dark:divide-slate-800">
                {builtInPdfs.map((pdf) => {
                  const checked = selectedBuiltIn.includes(pdf.fileName);
                  return (
                    <label
                      key={pdf.fileName}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[#F8FBFF] dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedBuiltIn((prev) => [...prev, pdf.fileName]);
                            } else {
                              setSelectedBuiltIn((prev) =>
                                prev.filter((x) => x !== pdf.fileName)
                              );
                            }
                          }}
                          className="rounded border-slate-300 text-[#2196F3]"
                        />
                        <span className="truncate font-medium text-[#172B4D] dark:text-slate-200">
                          {pdf.displayTitle}
                        </span>
                      </span>
                      <span className="font-mono-tabular text-[11px] text-emerald-700 dark:text-emerald-400 shrink-0">
                        {pdf.seededQuestionsCount > 0 ? `${pdf.seededQuestionsCount} Qs` : 'Ready'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={extracting || (uploadedFiles.length === 0 && selectedBuiltIn.length === 0)}
            onClick={handleExtractPdfs}
            data-testid="pdf-extract-button"
            className="w-full py-2.5 px-4 rounded-lg bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            {extracting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Extracting Questions & Answer Keys...
              </>
            ) : (
              <>
                <FileUp className="w-4 h-4" />
                Extract Questions from Selected PDF(s)
              </>
            )}
          </button>
        </div>

        {/* Right: Exam Metadata */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
            2. Examination Configuration & Assignment
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="pdf-exam-title"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Examination Name
              </label>
              <input
                id="pdf-exam-title"
                type="text"
                value={examTitle}
                onChange={(e) => setExamTitle(e.target.value)}
                placeholder="e.g. MS Office Practice Test — Set 4"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div>
              <label
                htmlFor="pdf-subject"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Subject
              </label>
              <select
                id="pdf-subject"
                value={subjectId}
                onChange={(e) => setSubjectId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="pdf-chapter"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Chapter / Topic
              </label>
              <input
                id="pdf-chapter"
                type="text"
                value={chapter}
                onChange={(e) => setChapter(e.target.value)}
                placeholder="e.g. MS Excel Formulas"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div>
              <label
                htmlFor="pdf-duration"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Duration (Minutes)
              </label>
              <input
                id="pdf-duration"
                type="number"
                min={5}
                max={300}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value) || 30)}
                className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="pdf-marks-q"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Marks / Q
                </label>
                <input
                  id="pdf-marks-q"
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
                  htmlFor="pdf-neg-mark"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Negative Mark
                </label>
                <input
                  id="pdf-neg-mark"
                  type="number"
                  step="0.25"
                  min={0}
                  value={negativeMarking}
                  onChange={(e) => setNegativeMarking(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="pdf-assign-type"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Assign To
              </label>
              <select
                id="pdf-assign-type"
                value={assignmentType}
                onChange={(e) => setAssignmentType(e.target.value as any)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="all">All Students</option>
                <option value="course">Specific Course / Class</option>
                <option value="selected">Selected Students</option>
              </select>
            </div>

            {assignmentType === 'course' && (
              <div>
                <label
                  htmlFor="pdf-target-course"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Course / Class
                </label>
                <select
                  id="pdf-target-course"
                  value={targetCourse}
                  onChange={(e) => setTargetCourse(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {courses.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="sm:col-span-2 flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowAnswerReview}
                  onChange={(e) => setAllowAnswerReview(e.target.checked)}
                  className="rounded border-slate-300 text-[#2196F3]"
                />
                Allow students to view Answer Review & Explanations after submission
              </label>
              <span className="text-xs font-mono-tabular font-semibold text-[#172B4D] dark:text-white">
                Total: {computedTotalMarks} Marks
              </span>
            </div>
          </div>

          {assignmentType === 'selected' && (
            <div className="max-h-28 overflow-y-auto border border-[#DCE8F8] dark:border-slate-700 rounded-lg p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
              {students.map((stu) => (
                <label key={stu.id} className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={targetStudentIds.includes(stu.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setTargetStudentIds((prev) => [...prev, stu.id]);
                      } else {
                        setTargetStudentIds((prev) => prev.filter((id) => id !== stu.id));
                      }
                    }}
                  />
                  <span className="truncate">
                    {stu.fullName} ({stu.studentCode})
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Step 2: Extraction Preview & Inline Editor */}
      {questions.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6F0FC] dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                3. Extraction Preview & Verification ({questions.length} Questions)
              </h3>
              {extractSummary && (
                <p className="text-xs text-slate-500 mt-0.5">{extractSummary}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Upload Separate Answer Key PDF */}
              <button
                type="button"
                disabled={uploadingAnswerKey}
                onClick={() => answerKeyInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] text-[#172B4D] dark:text-white whitespace-nowrap"
              >
                {uploadingAnswerKey ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5 text-[#2196F3]" />
                )}
                Upload Answer Key PDF
              </button>
              <input
                ref={answerKeyInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadAnswerKeyPdf(f);
                  e.target.value = '';
                }}
              />

              {/* AI Suggested Explanations */}
              <button
                type="button"
                disabled={generatingAi}
                onClick={handleGenerateAiExplanations}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] text-[#172B4D] dark:text-white whitespace-nowrap"
              >
                {generatingAi ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#2196F3]" />
                )}
                Suggest Explanations (AI)
              </button>

              {pendingAiCount > 0 && (
                <button
                  type="button"
                  onClick={approveAllPendingAi}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  Approve All AI ({pendingAiCount})
                </button>
              )}
            </div>
          </div>

          {/* Integrity Status Banner */}
          {!keyValidation.canPublish && (
            <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div>
                <strong>{keyValidation.missingCount} question(s) missing verified answer keys</strong>{' '}
                (Q{keyValidation.missingNumbers.slice(0, 10).join(', Q')}). We never guess answer keys — select each correct option manually or upload a separate Answer Key PDF before publishing.
              </div>
            </div>
          )}

          {extractWarnings.length > 0 && (
            <ul className="text-xs text-slate-600 dark:text-slate-300 bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#DCE8F8] dark:border-slate-700 rounded-lg p-3 list-disc pl-5 space-y-1">
              {extractWarnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}

          {/* Question Cards */}
          <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
            {questions.map((q, idx) => (
              <div
                key={q.tempId}
                className={`p-4 rounded-xl border space-y-3 ${
                  !q.correctOption
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/30 dark:bg-amber-950/10'
                    : 'border-[#DCE8F8] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-900/40'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#172B4D] dark:text-white">
                    <span className="font-mono-tabular px-2 py-0.5 rounded bg-[#E3F2FD] dark:bg-[#2196F3]/20 text-[#1976D2] dark:text-[#64B5F6]">
                      Q{q.questionNumber || idx + 1}
                    </span>
                    <input
                      type="text"
                      value={q.topic}
                      onChange={(e) => updateQuestion(q.tempId, { topic: e.target.value })}
                      aria-label={`Topic for question ${q.questionNumber}`}
                      className="px-2 py-1 text-xs rounded border border-[#DCE8F8] dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                      Marks:
                      <input
                        type="number"
                        step="0.25"
                        min={0.25}
                        value={q.marks ?? marksPerQuestion}
                        onChange={(e) =>
                          updateQuestion(q.tempId, { marks: Number(e.target.value) || 1 })
                        }
                        className="w-16 px-2 py-1 text-xs font-mono-tabular rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </label>

                    <label className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer hover:bg-[#EBF5FF]">
                      <ImagePlus className="w-3.5 h-3.5 text-[#2196F3]" />
                      {uploadingImgTempId === q.tempId ? 'Uploading...' : 'Image'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadQuestionImage(q.tempId, f);
                          e.target.value = '';
                        }}
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() =>
                        setQuestions((prev) => prev.filter((item) => item.tempId !== q.tempId))
                      }
                      aria-label={`Delete question ${q.questionNumber}`}
                      className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={q.questionText}
                  onChange={(e) => updateQuestion(q.tempId, { questionText: e.target.value })}
                  aria-label={`Question ${q.questionNumber} text`}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />

                {q.imageUrl && (
                  <div className="flex items-start gap-3">
                    <img
                      src={q.imageUrl}
                      alt={`Question ${q.questionNumber} diagram`}
                      className="max-h-32 rounded border border-[#DCE8F8] bg-white object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => updateQuestion(q.tempId, { imageUrl: '' })}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove image
                    </button>
                  </div>
                )}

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

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1 items-start">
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
                      aria-label={`Correct answer for question ${q.questionNumber}`}
                      className={`w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border ${
                        q.correctOption
                          ? 'border-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                          : 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <option value="">-- Select Answer --</option>
                      {OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          Option {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-9 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Detailed Explanation
                        {q.explanationSource === 'ai' && (
                          <span className="ml-2 text-[10px] font-bold text-[#2196F3]">
                            (AI Suggested — {q.explanationStatus === 'approved' ? 'Approved' : 'Pending Review'})
                          </span>
                        )}
                      </label>
                      {q.explanationSource === 'ai' && q.explanationStatus === 'pending' && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion(q.tempId, { explanationStatus: 'approved' })
                            }
                            className="px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion(q.tempId, {
                                explanation: '',
                                explanationStatus: 'rejected',
                              })
                            }
                            className="px-2 py-0.5 text-[11px] font-semibold rounded bg-red-100 text-red-700 hover:bg-red-200"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                    <textarea
                      rows={2}
                      value={q.explanation}
                      onChange={(e) =>
                        updateQuestion(q.tempId, {
                          explanation: e.target.value,
                          explanationSource: 'manual',
                          explanationStatus: 'approved',
                        })
                      }
                      placeholder="Explain why the verified option is correct..."
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Final Save Draft / Publish Actions */}
          <div className="pt-4 border-t border-[#E6F0FC] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300 font-mono-tabular">
              {questions.length} Questions · {questions.length - keyValidation.missingCount}{' '}
              Verified Keys · {computedTotalMarks} Total Marks
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveExam(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] text-[#172B4D] dark:text-white whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                Save as Draft
              </button>
              <button
                type="button"
                disabled={saving || !keyValidation.canPublish || pendingAiCount > 0}
                onClick={() => handleSaveExam(true)}
                data-testid="pdf-publish-exam-button"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white whitespace-nowrap"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                Publish Online Examination
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
