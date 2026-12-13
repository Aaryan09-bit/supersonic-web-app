import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Upload,
  FileText,
  Plus,
  Search,
  Trash2,
  Edit3,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Save,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  DifficultyLevel,
  ExtractedDraftQuestion,
  OptionKey,
  QuestionBankRecord,
  QuestionRecord,
  Subject,
} from '../../types';
import type { AdminTabNavigationProps } from './AdminPortal';

interface AdminQuestionBankTabProps extends AdminTabNavigationProps {
  initialSubjectId?: number | null;
}

export function AdminQuestionBankTab({
  onSubViewChange,
  onDirtyChange,
  guardAction,
  initialSubjectId,
  can,
  preferences,
}: AdminQuestionBankTabProps = {}) {
  const canAdd = can ? can('question_papers', 'add') : true;
  const canEdit = can ? can('question_papers', 'edit') : true;
  const canDelete = can ? can('question_papers', 'delete') : true;
  const canAddSubject = can ? can('subjects', 'add') : true;
  const isReadOnly = !canAdd && !canEdit && !canDelete;
  const showCreator = Boolean(preferences?.showCreatorColumn);
  const [subView, setSubView] = useState<'bank' | 'upload'>('bank');
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [banks, setBanks] = useState<QuestionBankRecord[]>([]);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState(
    initialSubjectId ? String(initialSubjectId) : ''
  );
  const [bankFilter, setBankFilter] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState('');

  // PDF / Text Extraction Staging
  const [uploadMode, setUploadMode] = useState<'pdf' | 'text'>('pdf');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [rawPasteText, setRawPasteText] = useState('');
  const [defaultSubject, setDefaultSubject] = useState('Computer Fundamentals');
  const [bankTitle, setBankTitle] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [drafts, setDrafts] = useState<ExtractedDraftQuestion[]>([]);
  const [publishOnSave, setPublishOnSave] = useState(true);
  const [savingBank, setSavingBank] = useState(false);

  // Manual Add / Edit Question Modal
  const [qModalOpen, setQModalOpen] = useState(false);
  const [editingQ, setEditingQ] = useState<QuestionRecord | null>(null);
  const [qSubjectId, setQSubjectId] = useState('');
  const [qChapter, setQChapter] = useState('');
  const [qTopic, setQTopic] = useState('');
  const [qDifficulty, setQDifficulty] = useState<DifficultyLevel>('medium');
  const [qText, setQText] = useState('');
  const [qOptA, setQOptA] = useState('');
  const [qOptB, setQOptB] = useState('');
  const [qOptC, setQOptC] = useState('');
  const [qOptD, setQOptD] = useState('');
  const [qCorrect, setQCorrect] = useState<OptionKey | ''>('A');
  const [qExplanation, setQExplanation] = useState('');
  const [qPublished, setQPublished] = useState(true);

  // Add Subject inline modal
  const [newSubOpen, setNewSubOpen] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [newSubCode, setNewSubCode] = useState('');
  const [qFormDirty, setQFormDirty] = useState(false);

  const isUploadDirty =
    subView === 'upload' &&
    (drafts.length > 0 || rawPasteText.trim().length > 0 || selectedFiles.length > 0);
  const isNewSubDirty =
    newSubOpen && Boolean(newSubName.trim() || newSubCode.trim());
  const isDirty = (qModalOpen && qFormDirty) || isNewSubDirty || isUploadDirty;

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (qModalOpen) {
      onSubViewChange?.({
        trail: [editingQ ? 'Edit Question' : 'Add Question'],
        onClose: () => {
          setQModalOpen(false);
          setQFormDirty(false);
        },
      });
    } else if (newSubOpen) {
      onSubViewChange?.({
        trail: ['Add Subject'],
        onClose: () => {
          setNewSubOpen(false);
          setNewSubName('');
          setNewSubCode('');
        },
      });
    } else if (subView === 'upload') {
      onSubViewChange?.({
        trail: [drafts.length > 0 ? 'Review Extracted Questions' : 'Upload PDF & OCR Extractor'],
        onClose: () => {
          setSubView('bank');
          setDrafts([]);
          setRawPasteText('');
          setSelectedFiles([]);
        },
      });
    } else {
      onSubViewChange?.(null);
    }
    return () => {
      onSubViewChange?.(null);
    };
  }, [qModalOpen, editingQ, newSubOpen, subView, drafts.length, onSubViewChange]);

  function requestCloseQModal() {
    const closeFn = () => {
      setQModalOpen(false);
      setQFormDirty(false);
    };
    if (guardAction) guardAction(closeFn, qFormDirty);
    else closeFn();
  }

  function requestCloseNewSub() {
    const closeFn = () => {
      setNewSubOpen(false);
      setNewSubName('');
      setNewSubCode('');
    };
    if (guardAction) guardAction(closeFn, isNewSubDirty);
    else closeFn();
  }

  async function loadAll() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (subjectFilter) qs.set('subjectId', subjectFilter);
      if (bankFilter) qs.set('bankId', bankFilter);
      if (difficultyFilter) qs.set('difficulty', difficultyFilter);
      if (search.trim()) qs.set('search', search.trim());

      const [subRes, bankRes, qRes] = await Promise.all([
        !can || can('subjects', 'view')
          ? apiRequest<{ subjects: Subject[] }>('/api/admin/subjects').catch(() => ({
              subjects: [],
            }))
          : Promise.resolve({ subjects: [] }),
        apiRequest<{ banks: QuestionBankRecord[] }>('/api/admin/question-banks').catch(() => ({
          banks: [],
        })),
        apiRequest<{ questions: QuestionRecord[] }>(
          `/api/admin/questions?${qs.toString()}`
        ),
      ]);
      setSubjects(subRes.subjects);
      setBanks(bankRes.banks);
      setQuestions(qRes.questions);
      if (initialSubjectId) {
        const matched = subRes.subjects.find((s) => s.id === initialSubjectId);
        if (matched) {
          setDefaultSubject(matched.name);
        }
      } else if (subRes.subjects.length > 0 && !defaultSubject) {
        setDefaultSubject(subRes.subjects[0].name);
      }
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to load question bank.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialSubjectId) {
      setSubjectFilter(String(initialSubjectId));
    }
  }, [initialSubjectId]);

  useEffect(() => {
    loadAll();
  }, [subjectFilter, bankFilter, difficultyFilter]);

  async function handleExtractPdf(e: React.FormEvent) {
    e.preventDefault();
    setExtractError('');
    if (uploadMode === 'pdf' && selectedFiles.length === 0) {
      setExtractError('Please choose at least one PDF file to extract.');
      return;
    }
    if (uploadMode === 'text' && rawPasteText.trim().length < 20) {
      setExtractError('Please paste question paper text (at least 20 characters).');
      return;
    }

    setExtracting(true);
    try {
      if (uploadMode === 'pdf') {
        const fd = new FormData();
        selectedFiles.forEach((f) => fd.append('pdfs', f));
        fd.append('defaultSubject', defaultSubject);
        const res = await apiRequest<{
          fileNames: string[];
          extractedCount: number;
          questions: ExtractedDraftQuestion[];
        }>('/api/admin/question-banks/extract-pdf', {
          method: 'POST',
          body: fd,
          isFormData: true,
        });
        setDrafts(res.questions);
        if (!bankTitle) {
          setBankTitle(
            res.fileNames[0]?.replace(/\.pdf$/i, '') || 'Uploaded PDF Question Bank'
          );
        }
        if (res.questions.length === 0) {
          setExtractError('No MCQ questions were detected in the uploaded PDF.');
        }
      } else {
        const res = await apiRequest<{
          extractedCount: number;
          questions: ExtractedDraftQuestion[];
        }>('/api/admin/question-banks/extract-text', {
          method: 'POST',
          body: { rawText: rawPasteText, defaultSubject },
        });
        setDrafts(res.questions);
        if (!bankTitle) setBankTitle(`${defaultSubject} Imported Question Bank`);
      }
    } catch (err: any) {
      setExtractError(
        err?.message || 'Failed to extract questions. Please check your PDF or text.'
      );
    } finally {
      setExtracting(false);
    }
  }

  function updateDraft(
    tempId: string,
    patch: Partial<ExtractedDraftQuestion>
  ) {
    setDrafts((prev) =>
      prev.map((d) => (d.tempId === tempId ? { ...d, ...patch } : d))
    );
  }

  function updateDraftOption(tempId: string, key: OptionKey, value: string) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.tempId === tempId
          ? { ...d, options: { ...d.options, [key]: value } }
          : d
      )
    );
  }

  async function handleApproveAndSaveBank() {
    if (drafts.length === 0) return;
    setExtractError('');
    setSavingBank(true);
    try {
      const res = await apiRequest<{ bankId: number; savedCount: number }>(
        '/api/admin/question-banks/save',
        {
          method: 'POST',
          body: {
            bankTitle: bankTitle.trim() || `${defaultSubject} PDF Bank`,
            fileName: selectedFiles.map((f) => f.name).join(', ') || null,
            publishImmediately: publishOnSave,
            questions: drafts,
          },
        }
      );
      setFeedback(
        `Saved ${res.savedCount} structured questions into the central Question Bank.`
      );
      setDrafts([]);
      setSelectedFiles([]);
      setRawPasteText('');
      setBankTitle('');
      setSubView('bank');
      loadAll();
    } catch (err: any) {
      setExtractError(err?.message || 'Failed to save question bank.');
    } finally {
      setSavingBank(false);
    }
  }

  function openAddQuestionModal() {
    setEditingQ(null);
    setQSubjectId(subjects[0]?.id ? String(subjects[0].id) : '');
    setQChapter('Chapter 1');
    setQTopic('Core Concepts');
    setQDifficulty('medium');
    setQText('');
    setQOptA('');
    setQOptB('');
    setQOptC('');
    setQOptD('');
    setQCorrect('A');
    setQExplanation('');
    setQPublished(true);
    setQFormDirty(false);
    setQModalOpen(true);
  }

  function openEditQuestionModal(q: QuestionRecord) {
    setEditingQ(q);
    setQSubjectId(String(q.subjectId));
    setQChapter(q.chapter);
    setQTopic(q.topic);
    setQDifficulty(q.difficulty);
    setQText(q.questionText);
    const map: Record<string, string> = {};
    q.options.forEach((o) => {
      map[o.optionKey] = o.optionText;
    });
    setQOptA(map.A || '');
    setQOptB(map.B || '');
    setQOptC(map.C || '');
    setQOptD(map.D || '');
    setQCorrect(q.correctOption || '');
    setQExplanation(q.explanation || '');
    setQPublished(q.isPublished);
    setQFormDirty(false);
    setQModalOpen(true);
  }

  async function handleSaveSingleQuestion(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      subjectId: Number(qSubjectId),
      chapter: qChapter,
      topic: qTopic,
      difficulty: qDifficulty,
      questionText: qText,
      options: { A: qOptA, B: qOptB, C: qOptC, D: qOptD },
      correctOption: qCorrect || null,
      explanation: qExplanation,
      isPublished: qPublished,
    };
    try {
      if (editingQ) {
        await apiRequest(`/api/admin/questions/${editingQ.id}`, {
          method: 'PUT',
          body: payload,
        });
        setFeedback('Question updated in central database.');
      } else {
        await apiRequest('/api/admin/questions', {
          method: 'POST',
          body: payload,
        });
        setFeedback('New question added to central Question Bank.');
      }
      setQFormDirty(false);
      setQModalOpen(false);
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to save question.');
    }
  }

  async function handleDeleteQuestion(id: number) {
    try {
      await apiRequest(`/api/admin/questions/${id}`, { method: 'DELETE' });
      setFeedback('Question removed.');
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Could not delete question.');
    }
  }

  async function handleAddSubject(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/subjects', {
        method: 'POST',
        body: { name: newSubName, code: newSubCode },
      });
      setNewSubName('');
      setNewSubCode('');
      setNewSubOpen(false);
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Could not add subject.');
    }
  }

  const missingAnswerCount = drafts.filter((d) => !d.correctOption).length;

  return (
    <div className="space-y-5">
      {/* Mode Switcher & Actions */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-[#F3F8FF] dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setSubView('bank')}
            className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
              subView === 'bank'
                ? 'bg-white dark:bg-slate-900 text-[#2196F3] shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Central Question Bank ({questions.length})
          </button>
          {canAdd && (
            <button
              type="button"
              onClick={() => setSubView('upload')}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
                subView === 'upload'
                  ? 'bg-white dark:bg-slate-900 text-[#2196F3] shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Upload PDF & OCR Extractor
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {canAddSubject && (
            <button
              type="button"
              onClick={() => setNewSubOpen(true)}
              className="px-3.5 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg whitespace-nowrap"
            >
              + Add Subject
            </button>
          )}
          {canAdd ? (
            <button
              type="button"
              onClick={openAddQuestionModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Question
            </button>
          ) : isReadOnly ? (
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-3 py-1.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800/70">
              View-Only Access
            </span>
          ) : null}
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-lg bg-[#EBF5FF] dark:bg-slate-800 text-xs font-medium text-[#1565C0] dark:text-[#64B5F6] flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback('')}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subView === 'upload' ? (
        <div className="space-y-6">
          {/* Upload & OCR Extraction Form */}
          <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
                  Extract Questions from PDF Question Papers (Text & Scanned OCR)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Upload one or more PDF files. Questions, 4 MCQ options, answer keys, and explanations are converted into structured database records for your review before publishing.
                </p>
              </div>
              <div className="inline-flex gap-1 p-1 bg-[#F3F8FF] dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setUploadMode('pdf')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                    uploadMode === 'pdf'
                      ? 'bg-white dark:bg-slate-900 text-[#2196F3]'
                      : 'text-slate-500'
                  }`}
                >
                  Upload PDF File(s)
                </button>
                <button
                  type="button"
                  onClick={() => setUploadMode('text')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                    uploadMode === 'text'
                      ? 'bg-white dark:bg-slate-900 text-[#2196F3]'
                      : 'text-slate-500'
                  }`}
                >
                  Paste Question Text
                </button>
              </div>
            </div>

            <form onSubmit={handleExtractPdf} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Question Bank Title
                  </label>
                  <input
                    type="text"
                    value={bankTitle}
                    onChange={(e) => setBankTitle(e.target.value)}
                    placeholder="e.g. ADCA Semester 1 Question Paper 2026"
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Default Subject
                  </label>
                  <select
                    value={defaultSubject}
                    onChange={(e) => setDefaultSubject(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {uploadMode === 'pdf' ? (
                <label className="block border-2 border-dashed border-[#90CAF9] dark:border-slate-700 rounded-xl p-8 text-center bg-[#F8FBFF] dark:bg-slate-800/40 hover:border-[#2196F3] transition-colors cursor-pointer">
                  <Upload className="w-8 h-8 text-[#2196F3] mx-auto mb-2" />
                  <div className="text-sm font-semibold text-[#172B4D] dark:text-white">
                    Click to select PDF file(s) from your computer
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Supports text-based PDFs and scanned image PDFs (OCR enabled) · Up to 5 PDFs, 15MB each
                  </div>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    multiple
                    onChange={(e) =>
                      setSelectedFiles(Array.from(e.target.files || []))
                    }
                    className="sr-only"
                  />
                  {selectedFiles.length > 0 && (
                    <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs text-[#1565C0] dark:text-[#64B5F6] font-medium">
                      {selectedFiles.map((f) => (
                        <span key={f.name} className="inline-flex items-center gap-1">
                          <FileText className="w-3.5 h-3.5" />
                          {f.name} ({Math.round(f.size / 1024)} KB)
                        </span>
                      ))}
                    </div>
                  )}
                </label>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Paste Unformatted MCQ Text
                  </label>
                  <textarea
                    rows={6}
                    value={rawPasteText}
                    onChange={(e) => setRawPasteText(e.target.value)}
                    placeholder={`1. Which protocol is used for secure web browsing?\nA) HTTP\nB) FTP\nC) HTTPS\nD) SMTP\nAnswer: C`}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              )}

              {extractError && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {extractError}
                </div>
              )}

              <div className="flex items-center justify-end">
                <button
                  type="submit"
                  disabled={extracting}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
                >
                  {extracting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Extracting & Structuring Questions...
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      Extract Questions for Review
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>

          {/* Review & Edit Extracted Questions Before Publishing */}
          {drafts.length > 0 && (
            <section className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E6F0FC] dark:border-slate-800 pb-4">
                <div>
                  <h3 className="text-base font-bold text-[#172B4D] dark:text-white">
                    Review Extracted Questions ({drafts.length})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Edit any question, verify options, assign missing answer keys, and add explanations before saving to the central database.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {missingAnswerCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="w-4 h-4" />
                      {missingAnswerCount} missing answer key
                    </span>
                  )}
                  <label className="inline-flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={publishOnSave}
                      onChange={(e) => setPublishOnSave(e.target.checked)}
                    />
                    Publish for Online Tests
                  </label>
                  <button
                    type="button"
                    disabled={savingBank}
                    onClick={handleApproveAndSaveBank}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg"
                  >
                    <Save className="w-4 h-4" />
                    {savingBank ? 'Saving...' : 'Approve & Save to Database'}
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {drafts.map((d, index) => (
                  <div
                    key={d.tempId}
                    className={`p-5 rounded-xl border space-y-3 ${
                      !d.correctOption
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20'
                        : 'border-[#DCE8F8] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold font-mono-tabular text-[#2196F3]">
                        Question #{index + 1}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={d.subjectName}
                          onChange={(e) =>
                            updateDraft(d.tempId, { subjectName: e.target.value })
                          }
                          placeholder="Subject"
                          className="px-2.5 py-1 text-xs rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <input
                          type="text"
                          value={d.chapter}
                          onChange={(e) =>
                            updateDraft(d.tempId, { chapter: e.target.value })
                          }
                          placeholder="Chapter"
                          className="px-2.5 py-1 text-xs rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <input
                          type="text"
                          value={d.topic}
                          onChange={(e) =>
                            updateDraft(d.tempId, { topic: e.target.value })
                          }
                          placeholder="Topic"
                          className="px-2.5 py-1 text-xs rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <select
                          value={d.difficulty}
                          onChange={(e) =>
                            updateDraft(d.tempId, {
                              difficulty: e.target.value as DifficultyLevel,
                            })
                          }
                          className="px-2.5 py-1 text-xs rounded border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="easy">Easy</option>
                          <option value="medium">Medium</option>
                          <option value="hard">Hard</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setDrafts((prev) =>
                              prev.filter((item) => item.tempId !== d.tempId)
                            )
                          }
                          aria-label={`Remove draft question ${index + 1}`}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      value={d.questionText}
                      onChange={(e) =>
                        updateDraft(d.tempId, { questionText: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm font-medium rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(['A', 'B', 'C', 'D'] as OptionKey[]).map((key) => (
                        <div key={key} className="flex items-center gap-2">
                          <span className="font-mono-tabular text-xs font-bold w-5">
                            {key}.
                          </span>
                          <input
                            type="text"
                            value={d.options[key]}
                            onChange={(e) =>
                              updateDraftOption(d.tempId, key, e.target.value)
                            }
                            className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Correct Answer {!d.correctOption && '(Required for grading)'}
                        </label>
                        <select
                          value={d.correctOption || ''}
                          onChange={(e) =>
                            updateDraft(d.tempId, {
                              correctOption: (e.target.value || null) as OptionKey | null,
                            })
                          }
                          className="w-full px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="">-- Select Correct Answer --</option>
                          <option value="A">Option A</option>
                          <option value="B">Option B</option>
                          <option value="C">Option C</option>
                          <option value="D">Option D</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Explanation (Optional)
                        </label>
                        <input
                          type="text"
                          value={d.explanation}
                          onChange={(e) =>
                            updateDraft(d.tempId, { explanation: e.target.value })
                          }
                          placeholder="Brief concept explanation shown in answer review"
                          className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Question Bank Filters */}
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center gap-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadAll();
              }}
              className="relative flex-1 min-w-[200px] max-w-sm"
            >
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search questions, chapters, topics..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </form>

            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              aria-label="Filter by subject"
              className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">All Subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.questionCount ?? 0})
                </option>
              ))}
            </select>

            <select
              value={bankFilter}
              onChange={(e) => setBankFilter(e.target.value)}
              aria-label="Filter by uploaded PDF bank"
              className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">All PDF Banks</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title} ({b.questionCount})
                </option>
              ))}
            </select>

            <select
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value)}
              aria-label="Filter by difficulty"
              className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">All Difficulty</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>

            <button
              type="button"
              onClick={loadAll}
              className="px-3 py-2 text-xs font-semibold bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
            >
              Filter
            </button>
          </div>

          {/* Questions List */}
          <div className="space-y-3">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500 bg-white dark:bg-slate-900 rounded-xl border border-[#DCE8F8] dark:border-slate-800">
                Loading central question bank...
              </div>
            ) : questions.length === 0 ? (
              <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-xl border border-[#DCE8F8] dark:border-slate-800 space-y-3">
                <p className="text-sm text-slate-500">
                  No questions match your current filters.
                </p>
                {canAdd && (
                  <button
                    type="button"
                    onClick={() => setSubView('upload')}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] rounded-lg"
                  >
                    Upload PDF Question Paper
                  </button>
                )}
              </div>
            ) : (
              questions.map((q, idx) => (
                <div
                  key={q.id}
                  className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono-tabular font-semibold text-[#2196F3]">
                        #{idx + 1}
                      </span>{' '}
                      · {q.subjectName} · {q.chapter} · {q.topic} · {q.difficulty}
                      {q.bankTitle ? ` · Source: ${q.bankTitle}` : ''}
                      {showCreator && q.createdByName ? ` · By ${q.createdByName}` : ''}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          q.isPublished
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-600'
                        }`}
                      >
                        {q.isPublished ? 'Published' : 'Draft'}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditQuestionModal(q)}
                          aria-label={`Edit question ${q.id}`}
                          className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(q.id)}
                          aria-label={`Delete question ${q.id}`}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-sm font-semibold text-[#172B4D] dark:text-white">
                    {q.questionText}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((opt) => {
                      const isCorrect = q.correctOption === opt.optionKey;
                      return (
                        <div
                          key={opt.optionKey}
                          className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                            isCorrect
                              ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-medium'
                              : 'border-[#E6F0FC] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-800/40'
                          }`}
                        >
                          <span>
                            <strong className="font-mono-tabular mr-1.5">
                              {opt.optionKey}.
                            </strong>
                            {opt.optionText}
                          </span>
                          {isCorrect && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {q.explanation && (
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-semibold text-[#172B4D] dark:text-white">
                        Explanation:{' '}
                      </span>
                      {q.explanation}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Manual Add / Edit Question Modal */}
      {qModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4 overflow-y-auto">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 my-6"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseQModal}
                  aria-label="Go back to question bank"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Dashboard → PDF Question Bank → {editingQ ? 'Edit Question' : 'Add Question'}
                  </div>
                  <h3 className="text-base sm:text-lg font-bold truncate">
                    {editingQ ? 'Edit Question' : 'Add Question Manually'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseQModal}
                aria-label="Close question modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={handleSaveSingleQuestion}
              onChange={() => setQFormDirty(true)}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Subject *</label>
                  <select
                    required
                    value={qSubjectId}
                    onChange={(e) => setQSubjectId(e.target.value)}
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
                  <label className="block text-xs font-semibold mb-1">Difficulty</label>
                  <select
                    value={qDifficulty}
                    onChange={(e) => setQDifficulty(e.target.value as DifficultyLevel)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Chapter</label>
                  <input
                    type="text"
                    value={qChapter}
                    onChange={(e) => setQChapter(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Topic</label>
                  <input
                    type="text"
                    value={qTopic}
                    onChange={(e) => setQTopic(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Question Text *</label>
                <textarea
                  required
                  rows={3}
                  value={qText}
                  onChange={(e) => setQText(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Option A *</label>
                  <input
                    type="text"
                    required
                    value={qOptA}
                    onChange={(e) => setQOptA(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Option B *</label>
                  <input
                    type="text"
                    required
                    value={qOptB}
                    onChange={(e) => setQOptB(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Option C *</label>
                  <input
                    type="text"
                    required
                    value={qOptC}
                    onChange={(e) => setQOptC(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Option D *</label>
                  <input
                    type="text"
                    required
                    value={qOptD}
                    onChange={(e) => setQOptD(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Correct Option *</label>
                  <select
                    required
                    value={qCorrect}
                    onChange={(e) => setQCorrect(e.target.value as OptionKey)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="A">Option A</option>
                    <option value="B">Option B</option>
                    <option value="C">Option C</option>
                    <option value="D">Option D</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Explanation</label>
                  <input
                    type="text"
                    value={qExplanation}
                    onChange={(e) => setQExplanation(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={qPublished}
                    onChange={(e) => setQPublished(e.target.checked)}
                  />
                  Published (available for exams)
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={requestCloseQModal}
                    className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                  >
                    Save Question
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Subject Modal */}
      {newSubOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6"
          >
            <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseNewSub}
                  aria-label="Go back to question bank"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <h3 className="text-base font-bold truncate">Add New Subject</h3>
              </div>
              <button
                type="button"
                onClick={requestCloseNewSub}
                aria-label="Close add subject modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddSubject} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Subject Name</label>
                <input
                  type="text"
                  required
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="e.g. Database Management (SQL)"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Subject Code</label>
                <input
                  type="text"
                  required
                  value={newSubCode}
                  onChange={(e) => setNewSubCode(e.target.value)}
                  placeholder="e.g. DBMS-205"
                  className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={requestCloseNewSub}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-[#2196F3] rounded-lg"
                >
                  Create Subject
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
