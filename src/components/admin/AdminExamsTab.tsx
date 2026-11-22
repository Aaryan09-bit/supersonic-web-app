import React, { useEffect, useState } from 'react';
import {
  Plus,
  Trash2,
  Eye,
  EyeOff,
  CheckSquare,
  Globe,
  FileEdit,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  ExaminationRecord,
  QuestionBankRecord,
  QuestionRecord,
  StudentRecord,
  Subject,
} from '../../types';

const COURSES = [
  'DCA',
  'ADCA',
  'Python & Data Science',
  'Full-Stack Web Dev',
  'Tally Prime & GST',
  'CCC & Office Automation',
  'Networking & Cyber Security',
];

export function AdminExamsTab() {
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [banks, setBanks] = useState<QuestionBankRecord[]>([]);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');

  // Create Exam Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [marksPerQuestion, setMarksPerQuestion] = useState(1);
  const [negativeMarking, setNegativeMarking] = useState(0);
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(
    new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10)
  );
  const [assignmentType, setAssignmentType] = useState<'all' | 'course' | 'selected'>('all');
  const [targetCourse, setTargetCourse] = useState('ADCA');
  const [targetStudentIds, setTargetStudentIds] = useState<number[]>([]);
  const [allowAnswerReview, setAllowAnswerReview] = useState(true);
  const [publishNow, setPublishNow] = useState(true);

  // Question picker filters inside modal
  const [qBankFilter, setQBankFilter] = useState('');
  const [qSubFilter, setQSubFilter] = useState('');
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<number[]>([]);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [eRes, sRes, bRes, qRes, stuRes] = await Promise.all([
        apiRequest<{ exams: ExaminationRecord[] }>('/api/admin/exams'),
        apiRequest<{ subjects: Subject[] }>('/api/admin/subjects'),
        apiRequest<{ banks: QuestionBankRecord[] }>('/api/admin/question-banks'),
        apiRequest<{ questions: QuestionRecord[] }>(
          '/api/admin/questions?published=published'
        ),
        apiRequest<{ students: StudentRecord[] }>('/api/admin/students?limit=100'),
      ]);
      setExams(eRes.exams);
      setSubjects(sRes.subjects);
      setBanks(bRes.banks);
      setQuestions(qRes.questions);
      setStudents(stuRes.students);
      if (sRes.subjects.length > 0 && !subjectId) {
        setSubjectId(String(sRes.subjects[0].id));
      }
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to load examinations.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const filteredQuestions = questions.filter((q) => {
    if (qBankFilter && String(q.bankId) !== qBankFilter) return false;
    if (qSubFilter && String(q.subjectId) !== qSubFilter) return false;
    return true;
  });

  function toggleSelectAllFiltered() {
    const ids = filteredQuestions.map((q) => q.id);
    const allIncluded = ids.every((id) => selectedQuestionIds.includes(id));
    if (allIncluded) {
      setSelectedQuestionIds((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setSelectedQuestionIds((prev) => Array.from(new Set([...prev, ...ids])));
    }
  }

  async function handleCreateExam(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (selectedQuestionIds.length === 0) {
      setFormError('Please select at least one question from the question bank.');
      return;
    }
    if (assignmentType === 'selected' && targetStudentIds.length === 0) {
      setFormError('Please select at least one student when using Selected Students assignment.');
      return;
    }

    setSaving(true);
    try {
      await apiRequest('/api/admin/exams', {
        method: 'POST',
        body: {
          title,
          description,
          subjectId: Number(subjectId),
          durationMinutes: Number(durationMinutes),
          marksPerQuestion: Number(marksPerQuestion),
          negativeMarking: Number(negativeMarking),
          startDate: new Date(startDate).toISOString(),
          endDate: new Date(`${endDate}T23:59:59Z`).toISOString(),
          assignmentType,
          targetCourse: assignmentType === 'course' ? targetCourse : null,
          targetStudentIds,
          questionIds: selectedQuestionIds,
          allowAnswerReview,
          isPublished: publishNow,
        },
      });
      setFeedback(
        `Examination "${title}" created${publishNow ? ' and published to students' : ' as draft'}.`
      );
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setSelectedQuestionIds([]);
      loadAll();
    } catch (err: any) {
      setFormError(err?.message || 'Could not create examination.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePublish(exam: ExaminationRecord) {
    try {
      await apiRequest(`/api/admin/exams/${exam.id}`, {
        method: 'PUT',
        body: { isPublished: !exam.isPublished },
      });
      setFeedback(
        `"${exam.title}" is now ${!exam.isPublished ? 'Published' : 'Unpublished'}.`
      );
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to update exam status.');
    }
  }

  async function handleToggleReview(exam: ExaminationRecord) {
    try {
      await apiRequest(`/api/admin/exams/${exam.id}`, {
        method: 'PUT',
        body: { allowAnswerReview: !exam.allowAnswerReview },
      });
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to toggle answer review.');
    }
  }

  async function handleDeleteExam(exam: ExaminationRecord) {
    try {
      await apiRequest(`/api/admin/exams/${exam.id}`, { method: 'DELETE' });
      setFeedback(`Deleted examination "${exam.title}".`);
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to delete examination.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
            Online Examinations ({exams.length})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure timers, marks, negative marking, question sets from uploaded PDFs, and student assignments.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormError('');
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Create Examination
        </button>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-lg bg-[#EBF5FF] dark:bg-slate-800 text-xs font-medium text-[#1565C0] dark:text-[#64B5F6] flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback('')}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Exams Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">Examination</th>
                <th className="py-3 px-4 font-semibold">Config</th>
                <th className="py-3 px-4 font-semibold">Assignment</th>
                <th className="py-3 px-4 font-semibold">Window</th>
                <th className="py-3 px-4 font-semibold text-right">Attempts / Avg</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Loading examinations...
                  </td>
                </tr>
              ) : exams.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No examinations created yet.
                  </td>
                </tr>
              ) : (
                exams.map((ex) => (
                  <tr key={ex.id} className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-4 max-w-xs">
                      <div className="font-semibold text-[#172B4D] dark:text-white">
                        {ex.title}
                      </div>
                      <div className="text-xs text-slate-500">{ex.subjectName}</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                      <div>
                        {ex.questionCount} Qs · {ex.totalMarks} Marks · {ex.durationMinutes} min
                      </div>
                      <div className="text-slate-400">
                        {ex.negativeMarking > 0
                          ? `-${ex.negativeMarking} negative`
                          : 'No negative marking'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {ex.assignmentType === 'all'
                        ? 'All Students'
                        : ex.assignmentType === 'course'
                        ? `Course: ${ex.targetCourse}`
                        : `${ex.targetStudentIds?.length || 0} Selected`}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-mono-tabular text-slate-500">
                      <div>{ex.startDate.slice(0, 10)}</div>
                      <div>to {ex.endDate.slice(0, 10)}</div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular">
                      <div className="font-bold text-[#2196F3]">
                        {ex.attemptCount ? `${ex.avgPercentage}%` : '—'}
                      </div>
                      <div className="text-xs text-slate-500">
                        {ex.attemptCount || 0} submitted
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <div
                        className={`font-semibold ${
                          ex.isPublished
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-600'
                        }`}
                      >
                        {ex.isPublished ? 'Published' : 'Draft'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Review: {ex.allowAnswerReview ? 'On' : 'Hidden'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => handleTogglePublish(ex)}
                          title={ex.isPublished ? 'Unpublish Exam' : 'Publish Exam'}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] text-[#1565C0] dark:text-[#64B5F6] whitespace-nowrap"
                        >
                          {ex.isPublished ? (
                            <>
                              <FileEdit className="w-3.5 h-3.5" /> Unpublish
                            </>
                          ) : (
                            <>
                              <Globe className="w-3.5 h-3.5" /> Publish
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleReview(ex)}
                          title="Toggle Student Answer Review"
                          aria-label={`Toggle answer review for ${ex.title}`}
                          className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {ex.allowAnswerReview ? (
                            <Eye className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <EyeOff className="w-4 h-4 text-slate-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteExam(ex)}
                          aria-label={`Delete ${ex.title}`}
                          className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Examination Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-4 sm:p-6 flex justify-center items-start">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-exam-heading"
            className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 my-4"
          >
            <div className="flex items-center justify-between mb-4">
              <h3
                id="create-exam-heading"
                className="text-lg font-bold text-[#172B4D] dark:text-white"
              >
                Create Online Examination
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateExam} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Examination Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Monthly Computer Literacy Assessment"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Primary Subject *
                  </label>
                  <select
                    required
                    value={subjectId}
                    onChange={(e) => setSubjectId(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Instructions / Description
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Read every question carefully. Answers auto-save continuously."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Duration (min)</label>
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Marks / Q</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0.5}
                    value={marksPerQuestion}
                    onChange={(e) => setMarksPerQuestion(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Negative Mark</label>
                  <select
                    value={negativeMarking}
                    onChange={(e) => setNegativeMarking(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value={0}>None (0)</option>
                    <option value={0.25}>-0.25</option>
                    <option value={0.33}>-0.33</option>
                    <option value={0.5}>-0.50</option>
                    <option value={1}>-1.00</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Start Date</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">End Date</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              {/* Assignment Options */}
              <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                  <span>Assign Examination To:</span>
                  {(['all', 'course', 'selected'] as const).map((type) => (
                    <label key={type} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="assignmentType"
                        checked={assignmentType === type}
                        onChange={() => setAssignmentType(type)}
                      />
                      {type === 'all'
                        ? 'All Students'
                        : type === 'course'
                        ? 'Specific Course / Batch'
                        : 'Selected Students'}
                    </label>
                  ))}
                </div>

                {assignmentType === 'course' && (
                  <select
                    value={targetCourse}
                    onChange={(e) => setTargetCourse(e.target.value)}
                    className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {COURSES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                )}

                {assignmentType === 'selected' && (
                  <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                    {students.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={targetStudentIds.includes(s.id)}
                          onChange={() =>
                            setTargetStudentIds((prev) =>
                              prev.includes(s.id)
                                ? prev.filter((id) => id !== s.id)
                                : [...prev, s.id]
                            )
                          }
                        />
                        <span>
                          {s.fullName} ({s.studentCode})
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Select Questions from Question Bank / PDFs */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#172B4D] dark:text-white">
                    Select Questions ({selectedQuestionIds.length} selected · Total Marks:{' '}
                    <span className="font-mono-tabular text-[#2196F3]">
                      {selectedQuestionIds.length * marksPerQuestion}
                    </span>
                    )
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={qBankFilter}
                      onChange={(e) => setQBankFilter(e.target.value)}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="">All Uploaded PDF Banks</option>
                      {banks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title}
                        </option>
                      ))}
                    </select>
                    <select
                      value={qSubFilter}
                      onChange={(e) => setQSubFilter(e.target.value)}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="">All Subjects</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={toggleSelectAllFiltered}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-[#EBF5FF] dark:bg-slate-800 text-[#1565C0] dark:text-[#64B5F6] rounded-lg"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      Toggle All Shown
                    </button>
                  </div>
                </div>

                <div className="max-h-56 overflow-y-auto divide-y divide-[#EEF5FD] dark:divide-slate-800 border border-[#DCE8F8] dark:border-slate-800 rounded-xl">
                  {filteredQuestions.map((q) => {
                    const checked = selectedQuestionIds.includes(q.id);
                    return (
                      <label
                        key={q.id}
                        className="flex items-start gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40 text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedQuestionIds((prev) =>
                              checked
                                ? prev.filter((id) => id !== q.id)
                                : [...prev, q.id]
                            )
                          }
                          className="mt-0.5"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-[#172B4D] dark:text-white">
                            {q.questionText}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {q.subjectName} · {q.topic} · {q.difficulty}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={allowAnswerReview}
                      onChange={(e) => setAllowAnswerReview(e.target.checked)}
                    />
                    Allow Student Answer Review
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={publishNow}
                      onChange={(e) => setPublishNow(e.target.checked)}
                    />
                    Publish Immediately
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="px-4 py-2 text-sm text-slate-600 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                  >
                    {saving ? 'Creating...' : 'Save & Publish Exam'}
                  </button>
                </div>
              </div>

              {formError && <p className="text-xs text-red-600">{formError}</p>}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
