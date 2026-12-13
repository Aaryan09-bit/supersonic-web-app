import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Search,
  Save,
  Loader2,
  Check,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  DetailedResultReport,
  ExaminationRecord,
  OptionKey,
  QuestionBankRecord,
  QuestionRecord,
  Subject,
} from '../../types';
import type { AdminTabNavigationProps } from './AdminPortal';
import { ResultDetailModal } from '../ResultDetailModal';

const OPTIONS: OptionKey[] = ['A', 'B', 'C', 'D'];

export function AdminAnswerKeyTab({ can }: AdminTabNavigationProps) {
  const canEditKeys = can ? can('question_papers', 'edit') : true;
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [banks, setBanks] = useState<QuestionBankRecord[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [stats, setStats] = useState({
    totalQuestions: 0,
    verifiedKeys: 0,
    missingKeys: 0,
    pendingExplanations: 0,
  });

  const [subjectId, setSubjectId] = useState<string>('');
  const [bankId, setBankId] = useState<string>('');
  const [examId, setExamId] = useState<string>('');
  const [filter, setFilter] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const [draftEdits, setDraftEdits] = useState<
    Record<
      number,
      {
        correctOption: OptionKey | null;
        explanation: string;
        explanationStatus: 'approved' | 'pending' | 'rejected';
        explanationSource: 'manual' | 'pdf' | 'html' | 'ai';
      }
    >
  >({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [previewReport, setPreviewReport] = useState<DetailedResultReport | null>(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  async function loadFilters() {
    try {
      const [sRes, bRes, eRes] = await Promise.all([
        !can || can('subjects', 'view')
          ? apiRequest<{ subjects: Subject[] }>('/api/admin/subjects').catch(() => ({
              subjects: [],
            }))
          : Promise.resolve({ subjects: [] }),
        apiRequest<{ banks: QuestionBankRecord[] }>('/api/admin/question-banks').catch(() => ({
          banks: [],
        })),
        !can || can('tests', 'view') || can('test_scheduling', 'view')
          ? apiRequest<{ exams: ExaminationRecord[] }>('/api/admin/exams').catch(() => ({
              exams: [],
            }))
          : Promise.resolve({ exams: [] }),
      ]);
      setSubjects(sRes.subjects || []);
      setBanks(bRes.banks || []);
      setExams(eRes.exams || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load answer key filters.');
    }
  }

  async function loadQuestions() {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (subjectId) qs.set('subjectId', subjectId);
      if (bankId) qs.set('bankId', bankId);
      if (examId) qs.set('examId', examId);
      if (filter) qs.set('filter', filter);
      if (search.trim()) qs.set('search', search.trim());
      qs.set('limit', '50');

      const res = await apiRequest<{
        questions: QuestionRecord[];
        stats: typeof stats;
      }>(`/api/admin/answer-keys?${qs.toString()}`);

      setQuestions(res.questions || []);
      setStats(res.stats);
      const nextDrafts: typeof draftEdits = {};
      for (const q of res.questions || []) {
        nextDrafts[q.id] = {
          correctOption: q.correctOption,
          explanation: q.explanation || '',
          explanationStatus: q.explanationStatus || 'approved',
          explanationSource: q.explanationSource || 'manual',
        };
      }
      setDraftEdits(nextDrafts);
    } catch (err: any) {
      setError(err?.message || 'Failed to load answer keys.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFilters().catch(() => {});
  }, []);

  useEffect(() => {
    loadQuestions();
  }, [subjectId, bankId, examId, filter]);

  async function saveQuestionKey(qId: number, override?: Partial<typeof draftEdits[number]>) {
    const current = { ...draftEdits[qId], ...override };
    if (!current) return;
    setSavingId(qId);
    setError('');
    setSuccessMsg('');
    try {
      await apiRequest(`/api/admin/answer-keys/${qId}`, {
        method: 'PUT',
        body: current,
      });
      setDraftEdits((prev) => ({ ...prev, [qId]: current }));
      setSuccessMsg(`Saved answer key & explanation for Question #${qId}.`);
      await loadQuestions();
    } catch (err: any) {
      setError(err?.message || 'Failed to update answer key.');
    } finally {
      setSavingId(null);
    }
  }

  async function handleGenerateAiBatch() {
    const eligible = questions.filter((q) => {
      const d = draftEdits[q.id];
      return d?.correctOption && !d.explanation.trim();
    });
    if (eligible.length === 0) {
      setError(
        'No visible questions need AI explanations (ensure verified answer keys are set and explanations are empty).'
      );
      return;
    }
    setGeneratingAi(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await apiRequest<{
        explanations: Array<{
          id?: number;
          questionNumber: number;
          explanation: string;
        }>;
      }>('/api/admin/pdf-to-test/generate-explanations', {
        method: 'POST',
        body: {
          persistToDb: true,
          questions: eligible.slice(0, 15).map((q) => {
            const optsObj = { A: '', B: '', C: '', D: '' } as Record<OptionKey, string>;
            q.options.forEach((o) => {
              optsObj[o.optionKey] = o.optionText;
            });
            return {
              id: q.id,
              questionNumber: q.questionNumber || q.id,
              questionText: q.questionText,
              options: optsObj,
              correctOption: draftEdits[q.id].correctOption,
              subjectName: q.subjectName,
            };
          }),
        },
      });
      setSuccessMsg(
        `Generated ${res.explanations.length} AI-suggested explanation(s) marked Pending Review. Review and approve each before students see them.`
      );
      await loadQuestions();
    } catch (err: any) {
      setError(err?.message || 'AI explanation generation failed.');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleBulkApprove() {
    const pendingIds = questions
      .filter((q) => draftEdits[q.id]?.explanationStatus === 'pending' && draftEdits[q.id]?.explanation.trim())
      .map((q) => q.id);
    if (pendingIds.length === 0) return;
    try {
      await apiRequest('/api/admin/answer-keys/bulk-approve', {
        method: 'POST',
        body: { questionIds: pendingIds },
      });
      setSuccessMsg(`Approved ${pendingIds.length} explanation(s).`);
      await loadQuestions();
    } catch (err: any) {
      setError(err?.message || 'Bulk approval failed.');
    }
  }

  function handleOpenStudentReviewPreview() {
    const sampleQs = questions.slice(0, 8);
    if (sampleQs.length === 0) return;
    // Simulate a mixed correct/incorrect/unattempted review so Admin sees every feedback state
    const simulatedQuestions = sampleQs.map((q, idx) => {
      const d = draftEdits[q.id];
      const correct = d?.correctOption || q.correctOption || 'A';
      let selected: OptionKey | null = correct;
      let status: 'correct' | 'incorrect' | 'skipped' = 'correct';
      if (idx % 3 === 1) {
        selected = correct === 'A' ? 'B' : 'A';
        status = 'incorrect';
      } else if (idx % 3 === 2) {
        selected = null;
        status = 'skipped';
      }
      return {
        questionId: q.id,
        questionOrder: idx + 1,
        questionText: q.questionText,
        questionHtml: q.questionHtml || '',
        imageUrl: q.imageUrl || '',
        subjectName: q.subjectName || 'Computer Fundamentals',
        chapter: q.chapter,
        topic: q.topic,
        difficulty: q.difficulty,
        options: q.options,
        selectedOption: selected,
        correctOption: correct,
        status,
        marksAwarded: status === 'correct' ? 1 : 0,
        explanation: d?.explanation || q.explanation || '',
        isMarkedForReview: false,
      };
    });

    const correctCount = simulatedQuestions.filter((q) => q.status === 'correct').length;
    const incorrectCount = simulatedQuestions.filter((q) => q.status === 'incorrect').length;
    const skippedCount = simulatedQuestions.filter((q) => q.status === 'skipped').length;
    const attempted = correctCount + incorrectCount;

    setPreviewReport({
      attemptId: 0,
      examId: 0,
      examTitle: 'Student Answer Review Preview (Sample Simulation)',
      subjectName: sampleQs[0].subjectName || 'Computer Education',
      studentId: 0,
      studentName: 'Sample Student Preview',
      studentCode: 'PREVIEW-001',
      course: 'DCA',
      teacherId: null,
      teacherName: 'Assigned Faculty',
      totalQuestions: simulatedQuestions.length,
      correctCount,
      incorrectCount,
      skippedCount,
      marksObtained: correctCount,
      totalMarks: simulatedQuestions.length,
      percentage: Number(((correctCount / simulatedQuestions.length) * 100).toFixed(1)),
      accuracy: attempted > 0 ? Number(((correctCount / attempted) * 100).toFixed(1)) : 0,
      timeTakenSeconds: 420,
      submittedAt: new Date().toISOString(),
      allowAnswerReview: true,
      negativeMarking: 0,
      marksPerQuestion: 1,
      durationMinutes: 30,
      questions: simulatedQuestions,
    });
  }

  return (
    <div className="space-y-5">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Questions</div>
          <div className="text-2xl font-bold font-mono-tabular text-[#172B4D] dark:text-white mt-1">
            {stats.totalQuestions}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-emerald-700 dark:text-emerald-400">Verified Answer Keys</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-1">
            {stats.verifiedKeys}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-amber-700 dark:text-amber-400">Missing Answer Keys</div>
          <div className="text-2xl font-bold font-mono-tabular text-amber-600 dark:text-amber-400 mt-1">
            {stats.missingKeys}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-[#2196F3]">Pending AI Explanations</div>
          <div className="text-2xl font-bold font-mono-tabular text-[#2196F3] mt-1">
            {stats.pendingExplanations}
          </div>
        </div>
      </div>

      {/* Filters & Actions */}
      <div className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#172B4D] dark:text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#2196F3]" />
              Answer Key & Explanation Manager
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Verify answer keys, review AI-suggested explanations, and preview the exact Student Answer Review page.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={generatingAi}
              onClick={handleGenerateAiBatch}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] text-[#172B4D] dark:text-white whitespace-nowrap"
            >
              {generatingAi ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-[#2196F3]" />
              )}
              Generate AI Explanations
            </button>

            {stats.pendingExplanations > 0 && (
              <button
                type="button"
                onClick={handleBulkApprove}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                Approve Visible Pending
              </button>
            )}

            <button
              type="button"
              disabled={questions.length === 0}
              onClick={handleOpenStudentReviewPreview}
              data-testid="preview-student-answer-review"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 text-white whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview Student Review
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            aria-label="Filter by subject"
            className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">All Subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={bankId}
            onChange={(e) => setBankId(e.target.value)}
            aria-label="Filter by question bank"
            className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">All PDF Sets / Banks</option>
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title} ({b.questionCount})
              </option>
            ))}
          </select>

          <select
            value={examId}
            onChange={(e) => setExamId(e.target.value)}
            aria-label="Filter by examination"
            className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">All Examinations</option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>

          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter by verification status"
            className="px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="all">All Statuses</option>
            <option value="missing_key">Missing Answer Key</option>
            <option value="pending_ai">Pending AI Review</option>
            <option value="missing_explanation">Missing Explanation</option>
            <option value="approved">Verified & Approved</option>
          </select>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadQuestions();
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search question text..."
              aria-label="Search questions"
              className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button
              type="submit"
              aria-label="Search"
              className="px-2.5 py-2 rounded-lg bg-[#F3F8FF] dark:bg-slate-800 border border-[#CBDDF5] dark:border-slate-700 text-[#2196F3]"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}
        {successMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {successMsg}
          </div>
        )}
      </div>

      {/* Question List */}
      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500">
          Loading answer keys & explanations...
        </div>
      ) : questions.length === 0 ? (
        <div className="p-10 text-center bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl text-sm text-slate-500">
          No questions match the selected filter.
        </div>
      ) : (
        <div className="space-y-3">
          {questions.map((q) => {
            const draft = draftEdits[q.id] || {
              correctOption: q.correctOption,
              explanation: q.explanation || '',
              explanationStatus: q.explanationStatus || 'approved',
              explanationSource: q.explanationSource || 'manual',
            };
            return (
              <div
                key={q.id}
                className="bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-500">
                    <span className="font-mono-tabular font-bold text-[#172B4D] dark:text-white">
                      #{q.id}
                    </span>{' '}
                    · {q.subjectName} · {q.chapter} · {q.topic}
                  </div>
                  <div className="flex items-center gap-2">
                    {!draft.correctOption ? (
                      <span className="text-amber-700 dark:text-amber-400 font-semibold">
                        Answer Key Required
                      </span>
                    ) : (
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        Verified Key: Option {draft.correctOption}
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-sm font-semibold text-[#172B4D] dark:text-white">
                  {q.questionText}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                  {q.options.map((opt) => (
                    <div
                      key={opt.optionKey}
                      className={`px-3 py-1.5 rounded-lg border ${
                        draft.correctOption === opt.optionKey
                          ? 'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold text-emerald-900 dark:text-emerald-200'
                          : 'border-[#E6F0FC] dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <strong className="font-mono-tabular mr-1">({opt.optionKey})</strong>
                      {opt.optionText}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-2 border-t border-[#EEF5FD] dark:border-slate-800 items-end">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Correct Answer Key
                    </label>
                    <select
                      value={draft.correctOption || ''}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({
                          ...prev,
                          [q.id]: {
                            ...draft,
                            correctOption: (e.target.value || null) as OptionKey | null,
                          },
                        }))
                      }
                      className="w-full px-2.5 py-2 text-xs font-semibold rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="">-- Unverified --</option>
                      {OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          Option {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-7">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Detailed Explanation
                        {draft.explanationStatus === 'pending' && draft.explanation && (
                          <span className="ml-2 text-amber-600 font-bold">
                            (Pending Admin Approval)
                          </span>
                        )}
                      </label>
                    </div>
                    <textarea
                      rows={2}
                      value={draft.explanation}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({
                          ...prev,
                          [q.id]: {
                            ...draft,
                            explanation: e.target.value,
                            explanationSource: 'manual',
                            explanationStatus: 'approved',
                          },
                        }))
                      }
                      placeholder="Write a clear explanation shown to students after exam submission..."
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>

                  <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                    {canEditKeys ? (
                      <>
                        {draft.explanationStatus === 'pending' && draft.explanation && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                saveQuestionKey(q.id, { explanationStatus: 'approved' })
                              }
                              aria-label="Approve explanation"
                              className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                              title="Approve Explanation"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                saveQuestionKey(q.id, {
                                  explanation: '',
                                  explanationStatus: 'rejected',
                                })
                              }
                              aria-label="Reject explanation"
                              className="p-2 rounded-lg bg-red-100 text-red-700 hover:bg-red-200"
                              title="Reject Explanation"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={savingId === q.id}
                          onClick={() => saveQuestionKey(q.id)}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 text-white whitespace-nowrap"
                        >
                          {savingId === q.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          Save
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-400">
                        View-only
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Student Answer Review Modal */}
      {previewReport && (
        <ResultDetailModal
          report={previewReport}
          onClose={() => setPreviewReport(null)}
          showExportButtons={false}
          breadcrumbTrail={['Answer Key Manager', 'Preview Student Answer Review']}
        />
      )}
    </div>
  );
}
