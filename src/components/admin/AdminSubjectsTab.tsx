import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Plus,
  Search,
  Edit3,
  Trash2,
  Archive,
  FileUp,
  ClipboardList,
  CheckCircle2,
  PauseCircle,
  AlertTriangle,
  Users,
  BookOpen,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  SUBJECT_COURSES,
  SUBJECT_ICON_OPTIONS,
  evaluateSubjectDeletion,
  type SubjectStatus,
} from '../../utils/subjectRules';
import type { Subject, TeacherRecord } from '../../types';
import { SubjectIconBadge } from '../SubjectIconBadge';
import type { AdminTabNavigationProps } from './AdminPortal';

interface AdminSubjectsTabProps extends AdminTabNavigationProps {
  onOpenQuestionBank?: (subjectId: number) => void;
  onOpenCreateExam?: (subjectId: number) => void;
}

export function AdminSubjectsTab({
  onSubViewChange,
  onDirtyChange,
  guardAction,
  onOpenQuestionBank,
  onOpenCreateExam,
  can,
  preferences,
}: AdminSubjectsTabProps = {}) {
  const canAdd = can ? can('subjects', 'add') : true;
  const canEdit = can ? can('subjects', 'edit') : true;
  const canDelete = can ? can('subjects', 'delete') : true;
  const canOpenQBank = can ? can('question_papers', 'view') : true;
  const canSchedule = can
    ? can('tests', 'add') || can('test_scheduling', 'add')
    : true;
  const isReadOnly = !canAdd && !canEdit && !canDelete;
  const showCreator = Boolean(preferences?.showCreatorColumn);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [feedback, setFeedback] = useState('');

  // Add / Edit Subject Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCourse, setFormCourse] = useState<string>('All Courses');
  const [formIconMode, setFormIconMode] = useState<'preset' | 'url'>('preset');
  const [formIconKey, setFormIconKey] = useState<string>('monitor');
  const [formImageUrl, setFormImageUrl] = useState<string>('');
  const [formTeacherIds, setFormTeacherIds] = useState<number[]>([]);
  const [formStatus, setFormStatus] = useState<SubjectStatus>('active');
  const [formDirty, setFormDirty] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Safe Delete / Archive Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [confirmDeleteHistory, setConfirmDeleteHistory] = useState(false);
  const [confirmCodeInput, setConfirmCodeInput] = useState('');

  const isDirty = modalOpen && formDirty;

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (deleteTarget) {
      onSubViewChange?.({
        trail: ['Remove Subject', deleteTarget.name],
        onClose: () => setDeleteTarget(null),
      });
    } else if (modalOpen) {
      onSubViewChange?.({
        trail: [editingSubject ? `Edit ${editingSubject.name}` : 'Add Subject'],
        onClose: () => {
          setModalOpen(false);
          setFormDirty(false);
        },
      });
    } else {
      onSubViewChange?.(null);
    }
    return () => {
      onSubViewChange?.(null);
    };
  }, [deleteTarget, modalOpen, editingSubject, onSubViewChange]);

  function requestCloseModal() {
    const closeFn = () => {
      setModalOpen(false);
      setFormDirty(false);
    };
    if (guardAction) guardAction(closeFn, formDirty);
    else closeFn();
  }

  async function loadAll() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (courseFilter !== 'all') qs.set('course', courseFilter);
      if (search.trim()) qs.set('search', search.trim());

      const [subRes, tchRes] = await Promise.all([
        apiRequest<{ subjects: Subject[] }>(`/api/admin/subjects?${qs.toString()}`),
        !can || can('teachers', 'view')
          ? apiRequest<{ teachers: TeacherRecord[] }>('/api/admin/teachers').catch(() => ({
              teachers: [],
            }))
          : Promise.resolve({ teachers: [] }),
      ]);
      setSubjects(subRes.subjects);
      setTeachers(tchRes.teachers);
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to load subjects.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [statusFilter, courseFilter]);

  function openAddModal() {
    setEditingSubject(null);
    setFormName('');
    setFormCode('');
    setFormDescription('');
    setFormCourse('All Courses');
    setFormIconMode('preset');
    setFormIconKey('monitor');
    setFormImageUrl('');
    setFormTeacherIds([]);
    setFormStatus('active');
    setFormError('');
    setFormDirty(false);
    setModalOpen(true);
  }

  function openEditModal(subject: Subject) {
    setEditingSubject(subject);
    setFormName(subject.name);
    setFormCode(subject.code);
    setFormDescription(subject.description || '');
    setFormCourse(subject.course || 'All Courses');
    const rawIcon = subject.iconKey || 'monitor';
    const isUrl =
      rawIcon.startsWith('http://') ||
      rawIcon.startsWith('https://') ||
      rawIcon.startsWith('/');
    setFormIconMode(isUrl ? 'url' : 'preset');
    setFormIconKey(isUrl ? 'monitor' : rawIcon);
    setFormImageUrl(isUrl ? rawIcon : '');
    setFormTeacherIds(subject.assignedTeacherIds || []);
    setFormStatus((subject.status as SubjectStatus) || 'active');
    setFormError('');
    setFormDirty(false);
    setModalOpen(true);
  }

  function toggleTeacherSelection(teacherId: number) {
    setFormTeacherIds((prev) =>
      prev.includes(teacherId)
        ? prev.filter((id) => id !== teacherId)
        : [...prev, teacherId]
    );
    setFormDirty(true);
  }

  async function handleSaveSubject(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!formName.trim()) {
      setFormError('Subject name is required.');
      return;
    }

    const iconKey =
      formIconMode === 'url' && formImageUrl.trim()
        ? formImageUrl.trim()
        : formIconKey;

    setSaving(true);
    try {
      if (editingSubject) {
        await apiRequest(`/api/admin/subjects/${editingSubject.id}`, {
          method: 'PUT',
          body: {
            name: formName.trim(),
            code: formCode.trim().toUpperCase(),
            description: formDescription.trim(),
            course: formCourse,
            iconKey,
            assignedTeacherIds: formTeacherIds,
            status: formStatus,
          },
        });
        setFeedback(`Updated subject "${formName.trim()}" across all portals.`);
      } else {
        const created = await apiRequest<Subject>('/api/admin/subjects', {
          method: 'POST',
          body: {
            name: formName.trim(),
            code: formCode.trim().toUpperCase(),
            description: formDescription.trim(),
            course: formCourse,
            iconKey,
            assignedTeacherIds: formTeacherIds,
            status: formStatus,
          },
        });
        setFeedback(
          `Added subject "${created.name}" (${created.code}). It is now available in Question Bank, Examinations, Teacher and Student portals.`
        );
      }
      setFormDirty(false);
      setModalOpen(false);
      loadAll();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save subject.');
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStatusChange(subject: Subject, nextStatus: SubjectStatus) {
    try {
      await apiRequest(`/api/admin/subjects/${subject.id}`, {
        method: 'PUT',
        body: { status: nextStatus },
      });
      setFeedback(
        `Subject "${subject.name}" is now ${
          nextStatus === 'active'
            ? 'Active'
            : nextStatus === 'inactive'
            ? 'Inactive'
            : 'Archived'
        }. Historical questions and results remain preserved.`
      );
      setDeleteTarget(null);
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to update subject status.');
    }
  }

  function openDeleteModal(subject: Subject) {
    setDeleteTarget(subject);
    setDeleteError('');
    setConfirmDeleteHistory(false);
    setConfirmCodeInput('');
  }

  async function handleConfirmDelete(forcePermanentWithHistory = false) {
    if (!deleteTarget) return;
    setDeleteError('');

    if (forcePermanentWithHistory) {
      if (!confirmDeleteHistory) {
        setDeleteError('Please check the confirmation box before permanently deleting linked records.');
        return;
      }
      if (confirmCodeInput.trim().toUpperCase() !== deleteTarget.code.trim().toUpperCase()) {
        setDeleteError(`Please type "${deleteTarget.code}" to confirm permanent deletion.`);
        return;
      }
    }

    setDeleteBusy(true);
    try {
      const res = await apiRequest<{ message?: string }>(
        `/api/admin/subjects/${deleteTarget.id}`,
        {
          method: 'DELETE',
          body: forcePermanentWithHistory
            ? {
                confirmDeleteHistory: true,
                confirmationCode: confirmCodeInput.trim().toUpperCase(),
              }
            : undefined,
        }
      );
      setFeedback(
        res?.message ||
          `Permanently deleted subject "${deleteTarget.name}" (${deleteTarget.code}). Subject list updated across all portals.`
      );
      setDeleteTarget(null);
      setConfirmDeleteHistory(false);
      setConfirmCodeInput('');
      loadAll();
    } catch (err: any) {
      setDeleteError(
        err?.message ||
          'Subject has linked records. Archive or deactivate it, or confirm permanent deletion below.'
      );
    } finally {
      setDeleteBusy(false);
    }
  }

  const activeCount = subjects.filter((s) => (s.status || 'active') === 'active').length;
  const totalQuestions = subjects.reduce((sum, s) => sum + (s.questionCount || 0), 0);
  const totalExams = subjects.reduce((sum, s) => sum + (s.examCount || 0), 0);

  const deleteEvaluation = deleteTarget
    ? evaluateSubjectDeletion({
        questionCount: deleteTarget.questionCount || 0,
        examCount: deleteTarget.examCount || 0,
        resultCount: deleteTarget.resultCount || 0,
      })
    : null;

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Total Subjects</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white mt-1">
            {subjects.length}
          </div>
          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
            {activeCount} active
          </div>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Subject Question Bank</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#2196F3] mt-1">
            {totalQuestions}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Total linked MCQs</div>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Linked Examinations</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white mt-1">
            {totalExams}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Across all subjects</div>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Assigned Faculty</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-emerald-600 mt-1">
            {teachers.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Available for subject mapping</div>
        </div>
      </div>

      {/* Filter & Action Toolbar */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadAll();
            }}
            className="relative flex-1 min-w-[220px] max-w-sm"
          >
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subject name, code, course..."
              aria-label="Search subjects"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
            />
          </form>

          <select
            aria-label="Filter subjects by course"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
          >
            <option value="all">All Courses</option>
            {SUBJECT_COURSES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter subjects by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="archived">Archived</option>
          </select>

          <button
            type="button"
            onClick={loadAll}
            className="px-3 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
          >
            Apply
          </button>
        </div>

        {canAdd ? (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Subject
          </button>
        ) : isReadOnly ? (
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-3 py-1.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800/70">
            View-Only Access
          </span>
        ) : null}
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-lg bg-[#EBF5FF] dark:bg-slate-800 text-xs font-medium text-[#1565C0] dark:text-[#64B5F6] flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback('')}
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Subjects List */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-44 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : subjects.length === 0 ? (
        <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-[#64B5F6] mx-auto" />
          <div className="text-sm font-bold text-[#172B4D] dark:text-white">
            No subjects found
          </div>
          <p className="text-xs text-slate-500">
            {canAdd
              ? 'Adjust your filters or click "Add Subject" to create a new subject.'
              : 'Adjust your filters or contact the institute administrator to expand your subject scope.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {subjects.map((sub) => {
            const status = (sub.status || 'active') as SubjectStatus;
            const statusColor =
              status === 'active'
                ? 'text-emerald-700 dark:text-emerald-400'
                : status === 'inactive'
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400';

            return (
              <article
                key={sub.id}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-col justify-between gap-4 hover:border-[#64B5F6] transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <SubjectIconBadge iconKey={sub.iconKey} subjectName={sub.name} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-base font-bold text-[#172B4D] dark:text-white truncate">
                            {sub.name}
                          </h3>
                          <span className="text-xs font-mono-tabular font-semibold text-[#2196F3]">
                            {sub.code}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Course: <strong className="text-[#172B4D] dark:text-slate-200">{sub.course || 'All Courses'}</strong>
                          {' · '}
                          Status: <strong className={statusColor}>{status.charAt(0).toUpperCase() + status.slice(1)}</strong>
                        </div>
                      </div>
                    </div>

                    {(canEdit || canDelete) && (
                    <div className="flex items-center gap-1 shrink-0">
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(sub)}
                            aria-label={`Edit subject ${sub.name}`}
                            title="Edit Subject"
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-[#F3F8FF] dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleQuickStatusChange(
                                sub,
                                status === 'active' ? 'inactive' : 'active'
                              )
                            }
                            aria-label={`${status === 'active' ? 'Deactivate' : 'Activate'} ${sub.name}`}
                            title={status === 'active' ? 'Deactivate Subject' : 'Activate Subject'}
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-[#F3F8FF] dark:hover:bg-slate-800"
                          >
                            {status === 'active' ? (
                              <PauseCircle className="w-4 h-4 text-amber-600" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            )}
                          </button>
                        </>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => openDeleteModal(sub)}
                          aria-label={`Remove subject ${sub.name}`}
                          title="Delete or Archive Subject"
                          className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    )}
                  </div>

                  {sub.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {sub.description}
                    </p>
                  )}

                  {/* Metrics Row */}
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Questions</div>
                      <div className="text-sm font-bold font-mono-tabular text-[#172B4D] dark:text-white">
                        {sub.questionCount || 0}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {sub.chapterCount || 0} ch · {sub.topicCount || 0} topics
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Examinations</div>
                      <div className="text-sm font-bold font-mono-tabular text-[#2196F3]">
                        {sub.examCount || 0}
                      </div>
                      <div className="text-[10px] text-slate-400">Published & draft</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Student Results</div>
                      <div className="text-sm font-bold font-mono-tabular text-emerald-600">
                        {sub.resultCount || 0}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {sub.canHardDelete ? 'No history' : 'Protected'}
                      </div>
                    </div>
                  </div>

                  {/* Assigned Teachers */}
                  <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <Users className="w-3.5 h-3.5 text-[#2196F3] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">Assigned Teachers: </span>
                      {sub.assignedTeachers && sub.assignedTeachers.length > 0
                        ? sub.assignedTeachers
                            .map((t) => `${t.fullName} (${t.teacherCode})`)
                            .join(', ')
                        : 'No teacher assigned yet'}
                    </div>
                  </div>
                  {showCreator && sub.createdByName && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Created by <strong className="text-[#172B4D] dark:text-slate-200">{sub.createdByName}</strong>
                      {sub.updatedByName ? ` · Updated by ${sub.updatedByName}` : ''}
                    </div>
                  )}
                </div>

                {/* Subject-wise Direct Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#EEF5FD] dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    {onOpenQuestionBank && canOpenQBank && (
                      <button
                        type="button"
                        onClick={() => onOpenQuestionBank(sub.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 hover:bg-[#D9ECFF] dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                      >
                        <FileUp className="w-3.5 h-3.5" />
                        Question Bank ({sub.questionCount || 0})
                      </button>
                    )}
                    {onOpenCreateExam && canSchedule && status === 'active' && (
                      <button
                        type="button"
                        onClick={() => onOpenCreateExam(sub.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                      >
                        <ClipboardList className="w-3.5 h-3.5" />
                        Schedule Test
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {canEdit && status !== 'archived' && !sub.canHardDelete && (
                      <button
                        type="button"
                        onClick={() => handleQuickStatusChange(sub, 'archived')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        Archive
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => openDeleteModal(sub)}
                        aria-label={`Delete Subject ${sub.name}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Subject
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Subject Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-4 flex justify-center items-start">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="subject-form-title"
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 my-4"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  aria-label="Go back to subject management"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Dashboard → Subject Management → {editingSubject ? 'Edit Subject' : 'Add Subject'}
                  </div>
                  <h2
                    id="subject-form-title"
                    className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    {editingSubject ? `Edit Subject — ${editingSubject.name}` : 'Add New Subject'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseModal}
                aria-label="Close subject form"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveSubject}
              onChange={() => setFormDirty(true)}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="subject-name-input"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Subject Name *
                  </label>
                  <input
                    id="subject-name-input"
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      setFormDirty(true);
                    }}
                    placeholder="e.g. Cloud Computing & DevOps"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="subject-code-input"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Subject Code (optional)
                  </label>
                  <input
                    id="subject-code-input"
                    type="text"
                    value={formCode}
                    onChange={(e) => {
                      setFormCode(e.target.value.toUpperCase());
                      setFormDirty(true);
                    }}
                    placeholder="Auto-generated if blank (e.g. CC301)"
                    className="w-full px-3 py-2 text-sm font-mono-tabular uppercase rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="subject-course-select"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Course / Class *
                  </label>
                  <select
                    id="subject-course-select"
                    value={formCourse}
                    onChange={(e) => {
                      setFormCourse(e.target.value);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  >
                    {SUBJECT_COURSES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="subject-status-select"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Subject Status
                  </label>
                  <select
                    id="subject-status-select"
                    value={formStatus}
                    onChange={(e) => {
                      setFormStatus(e.target.value as SubjectStatus);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="archived">Archived (Preserve History)</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="subject-desc-input"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Subject Description
                </label>
                <textarea
                  id="subject-desc-input"
                  rows={2}
                  value={formDescription}
                  onChange={(e) => {
                    setFormDescription(e.target.value);
                    setFormDirty(true);
                  }}
                  placeholder="Syllabus highlights, learning outcomes, and core topics covered..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                />
              </div>

              {/* Subject Icon or Custom Image URL */}
              <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#172B4D] dark:text-white">
                    Subject Icon or Image (optional)
                  </span>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setFormIconMode('preset');
                        setFormDirty(true);
                      }}
                      className={`px-2.5 py-1 rounded-lg font-medium ${
                        formIconMode === 'preset'
                          ? 'bg-[#2196F3] text-white'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-[#CBDDF5] dark:border-slate-700'
                      }`}
                    >
                      Preset Icon
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormIconMode('url');
                        setFormDirty(true);
                      }}
                      className={`px-2.5 py-1 rounded-lg font-medium ${
                        formIconMode === 'url'
                          ? 'bg-[#2196F3] text-white'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-[#CBDDF5] dark:border-slate-700'
                      }`}
                    >
                      Image URL
                    </button>
                  </div>
                </div>

                {formIconMode === 'preset' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {SUBJECT_ICON_OPTIONS.map((opt) => {
                      const active = formIconKey === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            setFormIconKey(opt.key);
                            setFormDirty(true);
                          }}
                          className={`p-2 rounded-lg border text-left flex items-center gap-2 transition-colors ${
                            active
                              ? 'border-[#2196F3] bg-[#EBF5FF] dark:bg-slate-800'
                              : 'border-[#DCE8F8] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#F3F8FF]'
                          }`}
                        >
                          <SubjectIconBadge
                            iconKey={opt.key}
                            subjectName={opt.label}
                            size="sm"
                          />
                          <span className="text-[11px] font-medium text-[#172B4D] dark:text-slate-200 leading-tight">
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <SubjectIconBadge
                      iconKey={formImageUrl || 'monitor'}
                      subjectName={formName || 'Subject'}
                      size="lg"
                    />
                    <input
                      type="url"
                      value={formImageUrl}
                      onChange={(e) => {
                        setFormImageUrl(e.target.value);
                        setFormDirty(true);
                      }}
                      placeholder="https://example.com/subject-cover.png"
                      className="flex-1 px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#172B4D] dark:text-white"
                    />
                  </div>
                )}
              </div>

              {/* Assigned Teachers Multi-select */}
              <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-[#172B4D] dark:text-white">
                  Assigned Teachers ({formTeacherIds.length} selected)
                </div>
                {teachers.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No teachers found. Add teachers in the Teachers section first.
                  </p>
                ) : (
                  <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {teachers.map((t) => (
                      <label
                        key={t.id}
                        className="flex items-center gap-2 text-xs p-2 rounded-lg bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={formTeacherIds.includes(t.id)}
                          onChange={() => toggleTeacherSelection(t.id)}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-[#172B4D] dark:text-white truncate">
                            {t.fullName}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-500">
                            {t.teacherCode} · {t.department}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {formError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-60 rounded-lg"
                >
                  {saving
                    ? 'Saving...'
                    : editingSubject
                    ? 'Save Subject Changes'
                    : 'Save Subject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete / Archive Subject Confirmation Dialog */}
      {deleteTarget && deleteEvaluation && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-subject-title"
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4 my-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`p-2 rounded-lg shrink-0 ${
                    deleteEvaluation.canHardDelete
                      ? 'bg-red-50 text-red-600 dark:bg-red-950/40'
                      : 'bg-amber-50 text-amber-600 dark:bg-amber-950/40'
                  }`}
                >
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="delete-subject-title"
                    className="text-base font-bold text-[#172B4D] dark:text-white"
                  >
                    Delete Subject Confirmation
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    <strong>
                      {deleteTarget.name} ({deleteTarget.code})
                    </strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                aria-label="Close delete confirmation"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Linked Data Impact Summary */}
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/60 border border-[#E6F0FC] dark:border-slate-800">
                <div className="text-slate-500">Questions</div>
                <div className="font-mono-tabular font-bold text-sm text-[#172B4D] dark:text-white mt-0.5">
                  {deleteTarget.questionCount || 0}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/60 border border-[#E6F0FC] dark:border-slate-800">
                <div className="text-slate-500">Examinations</div>
                <div className="font-mono-tabular font-bold text-sm text-[#2196F3] mt-0.5">
                  {deleteTarget.examCount || 0}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/60 border border-[#E6F0FC] dark:border-slate-800">
                <div className="text-slate-500">Student Results</div>
                <div className="font-mono-tabular font-bold text-sm text-emerald-600 mt-0.5">
                  {deleteTarget.resultCount || 0}
                </div>
              </div>
            </div>

            <div
              className={`p-3.5 rounded-lg text-xs leading-relaxed border ${
                deleteEvaluation.canHardDelete
                  ? 'bg-[#F8FBFF] dark:bg-slate-800/60 border-[#DCE8F8] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              }`}
            >
              {deleteEvaluation.reason}
            </div>

            {!deleteEvaluation.canHardDelete && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleQuickStatusChange(deleteTarget, 'archived')}
                    className="flex-1 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                  >
                    Archive Subject (Recommended — Keep History)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickStatusChange(deleteTarget, 'inactive')}
                    className="px-3.5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-900/40 hover:bg-amber-200 rounded-lg whitespace-nowrap"
                  >
                    Deactivate
                  </button>
                </div>

                {/* Explicit Permanent Delete with Linked Data */}
                <div className="p-3.5 rounded-xl bg-red-50/70 dark:bg-red-950/25 border border-red-200 dark:border-red-900/60 space-y-2.5">
                  <div className="text-xs font-bold text-red-700 dark:text-red-400">
                    Permanent Deletion (Requires Explicit Confirmation)
                  </div>
                  <label className="flex items-start gap-2 text-xs text-red-800 dark:text-red-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmDeleteHistory}
                      onChange={(e) => setConfirmDeleteHistory(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I explicitly confirm permanently deleting this subject along with its{' '}
                      <strong>{deleteTarget.questionCount || 0}</strong> question(s),{' '}
                      <strong>{deleteTarget.examCount || 0}</strong> exam(s), and{' '}
                      <strong>{deleteTarget.resultCount || 0}</strong> student result(s).
                    </span>
                  </label>
                  <div>
                    <label
                      htmlFor="confirm-delete-subject-code"
                      className="block text-[11px] font-semibold text-red-700 dark:text-red-300 mb-1"
                    >
                      Type subject code{' '}
                      <span className="font-mono-tabular underline">{deleteTarget.code}</span> to unlock permanent delete:
                    </label>
                    <input
                      id="confirm-delete-subject-code"
                      type="text"
                      value={confirmCodeInput}
                      onChange={(e) => setConfirmCodeInput(e.target.value.toUpperCase())}
                      placeholder={deleteTarget.code}
                      className="w-full px-3 py-1.5 text-xs font-mono-tabular uppercase rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 text-[#172B4D] dark:text-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {deleteError && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {deleteError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#EEF5FD] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>

              {deleteEvaluation.canHardDelete ? (
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => handleConfirmDelete(false)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg"
                >
                  {deleteBusy ? 'Deleting...' : 'Confirm Delete Subject'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    deleteBusy ||
                    !confirmDeleteHistory ||
                    confirmCodeInput.trim().toUpperCase() !==
                      deleteTarget.code.trim().toUpperCase()
                  }
                  onClick={() => handleConfirmDelete(true)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-45 rounded-lg"
                >
                  {deleteBusy ? 'Deleting...' : 'Delete Permanently with Linked Data'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
