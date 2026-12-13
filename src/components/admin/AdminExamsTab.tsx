import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  CheckSquare,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  FileEdit,
  Globe,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UsersRound,
  X,
  Ban,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  extractDistinctChaptersAndTopics,
  filterSubjectQuestions,
  selectFirstNQuestionIds,
} from '../../utils/subjectRules';
import {
  DEFAULT_ENTRY_WINDOW_MINUTES,
  computeEntryDeadlineIso,
  computeScheduledEndIso,
} from '../../utils/testScheduleRules';
import type {
  AdminTestStatus,
  ExamScheduleStatus,
  ExaminationRecord,
  QuestionBankRecord,
  QuestionRecord,
  StudentRecord,
  Subject,
} from '../../types';
import type { AdminTabNavigationProps } from './AdminPortal';
import { ExamAttendanceModal } from './ExamAttendanceModal';

const COURSES = [
  'DCA',
  'ADCA',
  'Python & Data Science',
  'Full-Stack Web Dev',
  'Tally Prime & GST',
  'CCC & Office Automation',
  'Networking & Cyber Security',
];

const STATUS_FILTERS: Array<'All' | AdminTestStatus> = [
  'All',
  'Scheduled',
  'Published',
  'Active',
  'Locked',
  'Completed',
  'Cancelled',
];

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toLocalTimeInput(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

function combineLocalDateAndTimeToIso(dateStr: string, timeStr: string): string {
  if (!dateStr) return new Date().toISOString();
  const safeTime = timeStr && /^\d{2}:\d{2}/.test(timeStr) ? timeStr : '10:00';
  const combined = new Date(`${dateStr}T${safeTime}:00`);
  if (Number.isNaN(combined.getTime())) {
    return new Date().toISOString();
  }
  return combined.toISOString();
}

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusTextClass(status?: AdminTestStatus): string {
  switch (status) {
    case 'Active':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Published':
    case 'Scheduled':
      return 'text-[#1565C0] dark:text-[#64B5F6]';
    case 'Locked':
      return 'text-red-700 dark:text-red-400';
    case 'Cancelled':
      return 'text-slate-500 dark:text-slate-400 line-through';
    case 'Completed':
      return 'text-emerald-700 dark:text-emerald-400';
    default:
      return 'text-slate-600 dark:text-slate-300';
  }
}

interface AdminExamsTabProps extends AdminTabNavigationProps {
  initialSubjectId?: number | null;
  onConsumeInitialSubject?: () => void;
  openScheduleOnMount?: boolean;
  onConsumeOpenSchedule?: () => void;
}

export function AdminExamsTab({
  onSubViewChange,
  onDirtyChange,
  guardAction,
  initialSubjectId,
  onConsumeInitialSubject,
  openScheduleOnMount,
  onConsumeOpenSchedule,
  can,
  preferences,
}: AdminExamsTabProps = {}) {
  const canAdd = can ? can('tests', 'add') || can('test_scheduling', 'add') : true;
  const canEdit = can ? can('tests', 'edit') || can('test_scheduling', 'edit') : true;
  const canPublish = can
    ? can('tests', 'publish') || can('test_scheduling', 'publish')
    : true;
  const canCancel = can
    ? can('tests', 'manage') ||
      can('test_scheduling', 'manage') ||
      can('test_scheduling', 'edit')
    : true;
  const canDelete = can
    ? can('tests', 'delete') || can('test_scheduling', 'delete')
    : true;
  const canViewAttendance = can
    ? can('attendance', 'view') ||
      can('tests', 'view') ||
      can('test_scheduling', 'view')
    : true;
  const isReadOnly = !canAdd && !canEdit && !canPublish && !canCancel && !canDelete;
  const showCreator = Boolean(preferences?.showCreatorColumn);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [serverTimeIso, setServerTimeIso] = useState<string>('');
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [banks, setBanks] = useState<QuestionBankRecord[]>([]);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | AdminTestStatus>('All');

  // Attendance & Performance Report Modal
  const [attendanceExam, setAttendanceExam] = useState<{
    id: number;
    title: string;
  } | null>(null);

  // Cancel Test Confirmation Modal
  const [cancelTarget, setCancelTarget] = useState<ExaminationRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  // Delete Test Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<ExaminationRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Schedule / Edit Exam Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExam, setEditingExam] = useState<ExaminationRecord | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [marksPerQuestion, setMarksPerQuestion] = useState(1);
  const [negativeMarking, setNegativeMarking] = useState(0);
  const [testDate, setTestDate] = useState(toLocalDateInput(new Date()));
  const [testStartTime, setTestStartTime] = useState(toLocalTimeInput(new Date()));
  const [assignmentType, setAssignmentType] = useState<'all' | 'course' | 'selected'>('all');
  const [targetCourse, setTargetCourse] = useState('ADCA');
  const [targetStudentIds, setTargetStudentIds] = useState<number[]>([]);
  const [allowAnswerReview, setAllowAnswerReview] = useState(true);
  const [publishMode, setPublishMode] = useState<ExamScheduleStatus>('published');
  const [enforceEntryWindow, setEnforceEntryWindow] = useState(true);

  // Subject-wise Question picker filters inside modal
  const [qBankFilter, setQBankFilter] = useState('');
  const [qChapterFilter, setQChapterFilter] = useState('');
  const [qTopicFilter, setQTopicFilter] = useState('');
  const [showAllSubjectsQuestions, setShowAllSubjectsQuestions] = useState(false);
  const [autoPickCount, setAutoPickCount] = useState(10);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<number[]>([]);
  const [formError, setFormError] = useState('');
  const [formDirty, setFormDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const isFormDirty = modalOpen && formDirty;

  useEffect(() => {
    onDirtyChange?.(isFormDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isFormDirty, onDirtyChange]);

  useEffect(() => {
    if (attendanceExam) {
      onSubViewChange?.({
        trail: ['Test Attendance', attendanceExam.title],
        onClose: () => setAttendanceExam(null),
      });
    } else if (modalOpen) {
      onSubViewChange?.({
        trail: [editingExam ? `Reschedule ${editingExam.title}` : 'Schedule Test'],
        onClose: () => {
          setModalOpen(false);
          setEditingExam(null);
          setFormDirty(false);
        },
      });
    } else {
      onSubViewChange?.(null);
    }
    return () => {
      onSubViewChange?.(null);
    };
  }, [attendanceExam, modalOpen, editingExam, onSubViewChange]);

  function resetScheduleForm(defaultSubjectId?: string) {
    const now = new Date();
    setEditingExam(null);
    setTitle('');
    setDescription('');
    if (defaultSubjectId) {
      setSubjectId(defaultSubjectId);
    } else if (subjects.length > 0) {
      const firstActive =
        subjects.find((s) => (s.status || 'active') === 'active') || subjects[0];
      setSubjectId(String(firstActive.id));
    }
    setDurationMinutes(30);
    setMarksPerQuestion(1);
    setNegativeMarking(0);
    setTestDate(toLocalDateInput(now));
    setTestStartTime(toLocalTimeInput(now));
    setAssignmentType('all');
    setTargetCourse('ADCA');
    setTargetStudentIds([]);
    setAllowAnswerReview(true);
    setPublishMode('published');
    setEnforceEntryWindow(true);
    setQBankFilter('');
    setQChapterFilter('');
    setQTopicFilter('');
    setShowAllSubjectsQuestions(false);
    setSelectedQuestionIds([]);
    setFormError('');
    setFormDirty(false);
  }

  function openScheduleNewModal(forcedSubjectId?: string) {
    resetScheduleForm(forcedSubjectId);
    setModalOpen(true);
  }

  function openEditExamModal(exam: ExaminationRecord) {
    const startObj = new Date(exam.startDate);
    const validStart = Number.isNaN(startObj.getTime()) ? new Date() : startObj;
    setEditingExam(exam);
    setTitle(exam.title);
    setDescription(exam.description || '');
    setSubjectId(String(exam.subjectId));
    setDurationMinutes(exam.durationMinutes);
    setMarksPerQuestion(exam.marksPerQuestion);
    setNegativeMarking(exam.negativeMarking);
    setTestDate(toLocalDateInput(validStart));
    setTestStartTime(toLocalTimeInput(validStart));
    setAssignmentType(exam.assignmentType);
    setTargetCourse(exam.targetCourse || 'ADCA');
    setTargetStudentIds(exam.targetStudentIds || []);
    setAllowAnswerReview(exam.allowAnswerReview);
    const mode: ExamScheduleStatus =
      exam.scheduleStatus === 'scheduled'
        ? 'scheduled'
        : exam.isPublished
        ? 'published'
        : 'draft';
    setPublishMode(mode);
    setEnforceEntryWindow(exam.enforceEntryWindow !== false);
    setQBankFilter('');
    setQChapterFilter('');
    setQTopicFilter('');
    setShowAllSubjectsQuestions(false);
    setSelectedQuestionIds(exam.questionIds || []);
    setFormError('');
    setFormDirty(false);
    setModalOpen(true);
  }

  function requestCloseModal() {
    const closeFn = () => {
      setModalOpen(false);
      setEditingExam(null);
      setFormDirty(false);
    };
    if (guardAction) guardAction(closeFn, isFormDirty);
    else closeFn();
  }

  async function loadAll() {
    setLoading(true);
    try {
      const [eRes, sRes, bRes, qRes, stuRes] = await Promise.all([
        apiRequest<{ serverTimeIso?: string; exams: ExaminationRecord[] }>(
          '/api/admin/exams'
        ),
        !can || can('subjects', 'view')
          ? apiRequest<{ subjects: Subject[] }>('/api/admin/subjects').catch(() => ({
              subjects: [],
            }))
          : Promise.resolve({ subjects: [] }),
        !can || can('question_papers', 'view') || can('tests', 'add') || can('tests', 'edit')
          ? apiRequest<{ banks: QuestionBankRecord[] }>('/api/admin/question-banks').catch(() => ({
              banks: [],
            }))
          : Promise.resolve({ banks: [] }),
        !can || can('question_papers', 'view') || can('tests', 'add') || can('tests', 'edit')
          ? apiRequest<{ questions: QuestionRecord[] }>(
              '/api/admin/questions?published=published'
            ).catch(() => ({ questions: [] }))
          : Promise.resolve({ questions: [] }),
        !can || can('students', 'view')
          ? apiRequest<{ students: StudentRecord[] }>('/api/admin/students?limit=200').catch(() => ({
              students: [],
            }))
          : Promise.resolve({ students: [] }),
      ]);
      setExams(eRes.exams);
      if (eRes.serverTimeIso) setServerTimeIso(eRes.serverTimeIso);
      setSubjects(sRes.subjects);
      setBanks(bRes.banks);
      setQuestions(qRes.questions);
      setStudents(stuRes.students);

      const activeSub =
        sRes.subjects.find((s) => (s.status || 'active') === 'active') ||
        sRes.subjects[0];

      if (initialSubjectId) {
        resetScheduleForm(String(initialSubjectId));
        setModalOpen(true);
        onConsumeInitialSubject?.();
        onConsumeOpenSchedule?.();
      } else if (openScheduleOnMount) {
        resetScheduleForm(activeSub ? String(activeSub.id) : '');
        setModalOpen(true);
        onConsumeOpenSchedule?.();
      } else if (activeSub && !subjectId) {
        setSubjectId(String(activeSub.id));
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

  const activeSubjectIdFilter = showAllSubjectsQuestions ? '' : subjectId;
  const { chapters: availableChapters, topics: availableTopics } =
    extractDistinctChaptersAndTopics(
      questions,
      activeSubjectIdFilter,
      qChapterFilter
    );

  const filteredQuestions = filterSubjectQuestions(questions, {
    subjectId: activeSubjectIdFilter,
    chapter: qChapterFilter,
    topic: qTopicFilter,
    bankId: qBankFilter,
  });

  const previewSchedule = useMemo(() => {
    const startIso = combineLocalDateAndTimeToIso(testDate, testStartTime);
    const entryDeadlineIso = computeEntryDeadlineIso(
      startIso,
      DEFAULT_ENTRY_WINDOW_MINUTES
    );
    const endIso = computeScheduledEndIso(
      startIso,
      durationMinutes,
      DEFAULT_ENTRY_WINDOW_MINUTES
    );
    return { startIso, entryDeadlineIso, endIso };
  }, [testDate, testStartTime, durationMinutes]);

  function toggleSelectAllFiltered() {
    const ids = filteredQuestions.map((q) => q.id);
    const allIncluded =
      ids.length > 0 && ids.every((id) => selectedQuestionIds.includes(id));
    if (allIncluded) {
      setSelectedQuestionIds((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setSelectedQuestionIds((prev) => Array.from(new Set([...prev, ...ids])));
    }
    setFormDirty(true);
  }

  function handleAutoPickNQuestions() {
    const picked = selectFirstNQuestionIds(filteredQuestions, autoPickCount);
    setSelectedQuestionIds(picked);
    setFormDirty(true);
  }

  async function handleSaveScheduledTest(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');

    if (!title.trim()) {
      setFormError('Test title is required.');
      return;
    }
    if (!subjectId) {
      setFormError('Please select a subject.');
      return;
    }
    if (!testDate || !testStartTime) {
      setFormError('Please select both the test date and start time.');
      return;
    }
    if (selectedQuestionIds.length === 0) {
      setFormError('Please select at least one question from the question paper / bank.');
      return;
    }
    if (assignmentType === 'selected' && targetStudentIds.length === 0) {
      setFormError('Please select at least one student for Selected Students availability.');
      return;
    }

    const startIso = combineLocalDateAndTimeToIso(testDate, testStartTime);
    const endIso = computeScheduledEndIso(
      startIso,
      Number(durationMinutes),
      DEFAULT_ENTRY_WINDOW_MINUTES
    );

    const payload = {
      title: title.trim(),
      description: description.trim(),
      subjectId: Number(subjectId),
      durationMinutes: Number(durationMinutes),
      marksPerQuestion: Number(marksPerQuestion),
      negativeMarking: Number(negativeMarking),
      startDate: startIso,
      endDate: endIso,
      entryWindowMinutes: DEFAULT_ENTRY_WINDOW_MINUTES,
      enforceEntryWindow,
      scheduleStatus: publishMode,
      isPublished: publishMode === 'published' || publishMode === 'scheduled',
      assignmentType,
      targetCourse: assignmentType === 'course' ? targetCourse : null,
      targetStudentIds,
      questionIds: selectedQuestionIds,
      allowAnswerReview,
    };

    setSaving(true);
    try {
      if (editingExam) {
        await apiRequest(`/api/admin/exams/${editingExam.id}`, {
          method: 'PUT',
          body: payload,
        });
        setFeedback(
          `Updated and rescheduled "${title.trim()}". Entry cutoff is set to 10 minutes after start time.`
        );
      } else {
        await apiRequest('/api/admin/exams', {
          method: 'POST',
          body: payload,
        });
        const modeLabel =
          publishMode === 'published'
            ? 'published with 10-minute automatic entry window'
            : publishMode === 'scheduled'
            ? 'scheduled (will open automatically at start time)'
            : 'saved as draft';
        setFeedback(`Test "${title.trim()}" ${modeLabel}.`);
      }

      setFormDirty(false);
      setModalOpen(false);
      setEditingExam(null);
      loadAll();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save test schedule.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePublish(exam: ExaminationRecord) {
    try {
      const nextPublished = !exam.isPublished;
      await apiRequest(`/api/admin/exams/${exam.id}`, {
        method: 'PUT',
        body: {
          isPublished: nextPublished,
          scheduleStatus: nextPublished ? 'published' : 'draft',
        },
      });
      setFeedback(
        `"${exam.title}" is now ${nextPublished ? 'Published' : 'Unpublished (Draft)'}.`
      );
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to update test publication status.');
    }
  }

  async function handleConfirmCancelExam() {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      await apiRequest(`/api/admin/exams/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: { reason: cancelReason.trim() },
      });
      setFeedback(`Cancelled test "${cancelTarget.title}". Assigned students can no longer access it.`);
      setCancelTarget(null);
      setCancelReason('');
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Could not cancel this test.');
    } finally {
      setCancelBusy(false);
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

  async function handleConfirmDeleteExam() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await apiRequest(`/api/admin/exams/${deleteTarget.id}`, { method: 'DELETE' });
      setFeedback(`Deleted examination "${deleteTarget.title}".`);
      setDeleteTarget(null);
      loadAll();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to delete examination.');
    } finally {
      setDeleteBusy(false);
    }
  }

  const filteredExams = useMemo(() => {
    if (statusFilter === 'All') return exams;
    return exams.filter((ex) => (ex.computedStatus || 'Published') === statusFilter);
  }, [exams, statusFilter]);

  const kpis = useMemo(() => {
    return {
      total: exams.length,
      active: exams.filter((e) => e.computedStatus === 'Active').length,
      upcoming: exams.filter(
        (e) => e.computedStatus === 'Scheduled' || e.computedStatus === 'Published'
      ).length,
      totalAbsent: exams.reduce((sum, e) => sum + Number(e.absentCount || 0), 0),
    };
  }, [exams]);

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Total Tests</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#172B4D] dark:text-white mt-1">
            {kpis.total}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Scheduled &amp; historical</div>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Active Right Now</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-1">
            {kpis.active}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Entry open or in progress</div>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Scheduled / Upcoming</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#2196F3] mt-1">
            {kpis.upcoming}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Awaiting start time</div>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500">Auto-Marked Absent</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-red-600 dark:text-red-400 mt-1">
            {kpis.totalAbsent}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Missed 10-min entry cutoff</div>
        </div>
      </div>

      {/* Header & Schedule Test Primary CTA */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#172B4D] dark:text-white">
            Test Scheduling &amp; Attendance Control ({filteredExams.length})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Strict 10-minute server-time entry window. Non-joiners are automatically marked ABSENT and locked out while admitted students complete full duration.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {serverTimeIso && (
            <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800 border border-[#E6F0FC] dark:border-slate-700">
              <Clock className="w-3.5 h-3.5 text-[#2196F3]" />
              Server: {formatTimeOnly(serverTimeIso)}
            </span>
          )}
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canAdd ? (
            <button
              type="button"
              onClick={() => openScheduleNewModal()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
            >
              <CalendarClock className="w-4 h-4" />
              Schedule Test
            </button>
          ) : isReadOnly ? (
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-3 py-1.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800/70">
              View-Only Access
            </span>
          ) : null}
        </div>
      </div>

      {/* Status Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5">
        {STATUS_FILTERS.map((st) => {
          const count =
            st === 'All'
              ? exams.length
              : exams.filter((e) => (e.computedStatus || 'Published') === st).length;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-[#2196F3] text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-[#DCE8F8] dark:border-slate-800 hover:bg-[#F3F8FF]'
              }`}
            >
              {st} ({count})
            </button>
          );
        })}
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

      {/* Scheduled Tests Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">Test &amp; Subject</th>
                <th className="py-3 px-4 font-semibold">Schedule &amp; 10m Cutoff</th>
                <th className="py-3 px-4 font-semibold">Availability</th>
                <th className="py-3 px-4 font-semibold">Attendance Breakdown</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    Loading scheduled tests and attendance data...
                  </td>
                </tr>
              ) : filteredExams.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No tests match this filter. Click &quot;Schedule Test&quot; to create one.
                  </td>
                </tr>
              ) : (
                filteredExams.map((ex) => {
                  const computedStatus =
                    ex.computedStatus || (ex.isPublished ? 'Published' : 'Scheduled');
                  const canModify = ex.canModifyBeforeStart !== false && computedStatus !== 'Cancelled';
                  return (
                    <tr
                      key={ex.id}
                      className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40"
                    >
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="font-semibold text-[#172B4D] dark:text-white">
                          {ex.title}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {ex.subjectName} ·{' '}
                          <span className="font-mono-tabular">
                            {ex.questionCount} Qs · {ex.totalMarks} Marks · {ex.durationMinutes} min
                          </span>
                        </div>
                        {showCreator && ex.createdByName && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            Created by {ex.createdByName}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                        <div>Start: {formatDateTimeShort(ex.startDate)}</div>
                        <div className="text-[11px] text-red-600 dark:text-red-400">
                          {ex.enforceEntryWindow === false
                            ? 'Open Entry Window'
                            : `Cutoff: ${formatTimeOnly(ex.entryDeadline)} (+${
                                ex.entryWindowMinutes || 10
                              }m)`}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          End: {formatDateTimeShort(ex.endDate)}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                        <div className="font-medium">
                          {ex.assignmentType === 'all'
                            ? 'All Students'
                            : ex.assignmentType === 'course'
                            ? `Course: ${ex.targetCourse}`
                            : `${ex.targetStudentIds?.length || 0} Selected`}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono-tabular">
                          {ex.totalAssigned ?? 0} assigned
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-xs font-mono-tabular min-w-[180px]">
                        <div className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 justify-start">
                          <span className="text-[#2196F3] font-semibold whitespace-nowrap">
                            Attempted: {ex.attemptedCount ?? 0}
                          </span>
                          <span className="text-red-600 dark:text-red-400 font-semibold whitespace-nowrap">
                            Absent: {ex.absentCount ?? 0}
                          </span>
                          <span className="text-amber-600 dark:text-amber-400 whitespace-nowrap">
                            Pending: {ex.yetToAttendCount ?? 0}
                          </span>
                          <span className="text-slate-500 whitespace-nowrap">
                            Avg: {ex.attemptCount ? `${ex.avgPercentage}%` : '—'}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-xs">
                        <div className={`font-bold ${statusTextClass(computedStatus)}`}>
                          {computedStatus}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Review: {ex.allowAnswerReview ? 'On' : 'Hidden'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {canViewAttendance && (
                            <button
                              type="button"
                              onClick={() =>
                                setAttendanceExam({ id: ex.id, title: ex.title })
                              }
                              aria-label={`View Attendance for ${ex.title}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#EBF5FF] dark:bg-slate-800 hover:bg-[#D9ECFF] text-[#1565C0] dark:text-[#64B5F6] whitespace-nowrap"
                            >
                              <UsersRound className="w-3.5 h-3.5" />
                              Attendance
                            </button>
                          )}

                          {canModify && (
                            <>
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditExamModal(ex)}
                                  aria-label={`Edit or reschedule ${ex.title}`}
                                  title="Edit / Reschedule Test"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] text-[#172B4D] dark:text-slate-200 whitespace-nowrap"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                              )}
                              {canPublish && (
                                <button
                                  type="button"
                                  onClick={() => handleTogglePublish(ex)}
                                  title={ex.isPublished ? 'Unpublish Test' : 'Publish Test'}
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
                              )}
                              {canCancel && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelTarget(ex);
                                    setCancelReason('');
                                  }}
                                  aria-label={`Cancel test ${ex.title}`}
                                  title="Cancel Test"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 text-amber-800 dark:text-amber-300 whitespace-nowrap"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  Cancel
                                </button>
                              )}
                            </>
                          )}

                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleToggleReview(ex)}
                              title="Toggle Student Answer Review"
                              aria-label={`Toggle answer review for ${ex.title}`}
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              {ex.allowAnswerReview ? (
                                <Eye className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <EyeOff className="w-4 h-4 text-slate-400" />
                              )}
                            </button>
                          )}

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(ex)}
                              aria-label={`Delete ${ex.title}`}
                              title="Delete Test"
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SCHEDULE / EDIT TEST MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-4 sm:p-6 flex justify-center items-start">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="schedule-exam-heading"
            className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 my-4"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  aria-label="Go back to examinations list"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Dashboard → Examinations → {editingExam ? 'Edit / Reschedule Test' : 'Schedule Test'}
                  </div>
                  <h3
                    id="schedule-exam-heading"
                    className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    {editingExam ? `Edit & Reschedule: ${editingExam.title}` : 'Schedule Online Test'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseModal}
                aria-label="Close schedule test modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveScheduledTest}
              onChange={() => setFormDirty(true)}
              className="space-y-5"
            >
              {/* Title & Subject */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="schedule-test-title"
                    className="block text-xs font-semibold mb-1"
                  >
                    Test Title *
                  </label>
                  <input
                    id="schedule-test-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setFormDirty(true);
                    }}
                    placeholder="e.g. Monthly Computer Literacy Assessment"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label
                    htmlFor="schedule-test-subject"
                    className="block text-xs font-semibold mb-1"
                  >
                    Select Subject *
                  </label>
                  <select
                    id="schedule-test-subject"
                    required
                    value={subjectId}
                    onChange={(e) => {
                      setSubjectId(e.target.value);
                      setQChapterFilter('');
                      setQTopicFilter('');
                      if (!editingExam) setSelectedQuestionIds([]);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {subjects
                      .filter((s) => (s.status || 'active') === 'active')
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code}) · {s.questionCount || 0} Qs
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="schedule-test-desc"
                  className="block text-xs font-semibold mb-1"
                >
                  Instructions / Description
                </label>
                <input
                  id="schedule-test-desc"
                  type="text"
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setFormDirty(true);
                  }}
                  placeholder="Read every question carefully. Students must join within 10 minutes of start time."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              {/* Date, Start Time, Duration, Marking */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label
                    htmlFor="schedule-test-date"
                    className="block text-xs font-semibold mb-1"
                  >
                    Test Date *
                  </label>
                  <input
                    id="schedule-test-date"
                    type="date"
                    required
                    value={testDate}
                    onChange={(e) => {
                      setTestDate(e.target.value);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label
                    htmlFor="schedule-test-time"
                    className="block text-xs font-semibold mb-1"
                  >
                    Start Time *
                  </label>
                  <input
                    id="schedule-test-time"
                    type="time"
                    required
                    value={testStartTime}
                    onChange={(e) => {
                      setTestStartTime(e.target.value);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label
                    htmlFor="schedule-test-duration"
                    className="block text-xs font-semibold mb-1"
                  >
                    Duration (min) *
                  </label>
                  <input
                    id="schedule-test-duration"
                    type="number"
                    min={5}
                    max={240}
                    required
                    value={durationMinutes}
                    onChange={(e) => {
                      setDurationMinutes(Number(e.target.value));
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label
                    htmlFor="schedule-test-marks"
                    className="block text-xs font-semibold mb-1"
                  >
                    Marks / Q
                  </label>
                  <input
                    id="schedule-test-marks"
                    type="number"
                    step="0.5"
                    min={0.5}
                    value={marksPerQuestion}
                    onChange={(e) => {
                      setMarksPerQuestion(Number(e.target.value));
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label
                    htmlFor="schedule-test-neg"
                    className="block text-xs font-semibold mb-1"
                  >
                    Negative Mark
                  </label>
                  <select
                    id="schedule-test-neg"
                    value={negativeMarking}
                    onChange={(e) => {
                      setNegativeMarking(Number(e.target.value));
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value={0}>None (0)</option>
                    <option value={0.25}>-0.25</option>
                    <option value={0.33}>-0.33</option>
                    <option value={0.5}>-0.50</option>
                    <option value={1}>-1.00</option>
                  </select>
                </div>
              </div>

              {/* 10-Minute Automatic Attendance & Lock Rule Preview */}
              <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#CBDDF5] dark:border-slate-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#172B4D] dark:text-white">
                    <ShieldAlert className="w-4 h-4 text-[#2196F3]" />
                    Strict 10-Minute Automatic Entry Window &amp; Lock Rule
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      setTestDate(toLocalDateInput(now));
                      setTestStartTime(toLocalTimeInput(now));
                      setFormDirty(true);
                    }}
                    className="text-[11px] font-semibold text-[#2196F3] hover:underline"
                  >
                    Set Start Time to Now
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono-tabular">
                  <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E6F0FC] dark:border-slate-800">
                    <div className="text-[10px] font-sans text-slate-500">Test Opens</div>
                    <div className="font-bold text-[#172B4D] dark:text-white">
                      {formatDateTimeShort(previewSchedule.startIso)}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/50">
                    <div className="text-[10px] font-sans text-red-600 dark:text-red-400">
                      10-Min Entry Cutoff (Auto-Absent)
                    </div>
                    <div className="font-bold text-red-700 dark:text-red-400">
                      {formatDateTimeShort(previewSchedule.entryDeadlineIso)}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E6F0FC] dark:border-slate-800">
                    <div className="text-[10px] font-sans text-slate-500">
                      Final Completion Window
                    </div>
                    <div className="font-bold text-emerald-700 dark:text-emerald-400">
                      {formatDateTimeShort(previewSchedule.endIso)}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Enforced via server time: students who do not join within 10 minutes of start time are automatically marked <strong>ABSENT</strong> and permanently locked out. Students already admitted continue uninterrupted for the full {durationMinutes}-minute duration.
                </p>
              </div>

              {/* Availability Options */}
              <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                  <span>Test Availability:</span>
                  {(['all', 'course', 'selected'] as const).map((type) => (
                    <label key={type} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="assignmentType"
                        checked={assignmentType === type}
                        onChange={() => {
                          setAssignmentType(type);
                          setFormDirty(true);
                        }}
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
                    aria-label="Target course"
                    value={targetCourse}
                    onChange={(e) => {
                      setTargetCourse(e.target.value);
                      setFormDirty(true);
                    }}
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
                          onChange={() => {
                            setTargetStudentIds((prev) =>
                              prev.includes(s.id)
                                ? prev.filter((id) => id !== s.id)
                                : [...prev, s.id]
                            );
                            setFormDirty(true);
                          }}
                        />
                        <span>
                          {s.fullName} ({s.studentCode})
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Question Paper / Question Set Selector */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#172B4D] dark:text-white">
                    Select Question Paper / Question Set ({selectedQuestionIds.length} selected of{' '}
                    {filteredQuestions.length} matching · Total Marks:{' '}
                    <span className="font-mono-tabular text-[#2196F3]">
                      {selectedQuestionIds.length * marksPerQuestion}
                    </span>
                    )
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showAllSubjectsQuestions}
                      onChange={(e) => setShowAllSubjectsQuestions(e.target.checked)}
                    />
                    Include questions from other subjects
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  <select
                    aria-label="Filter questions by PDF bank"
                    value={qBankFilter}
                    onChange={(e) => setQBankFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">All Question Papers / Banks</option>
                    {banks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter questions by chapter"
                    value={qChapterFilter}
                    onChange={(e) => {
                      setQChapterFilter(e.target.value);
                      setQTopicFilter('');
                    }}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">All Chapters ({availableChapters.length})</option>
                    {availableChapters.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter questions by topic"
                    value={qTopicFilter}
                    onChange={(e) => setQTopicFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">All Topics ({availableTopics.length})</option>
                    {availableTopics.map((tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      value={autoPickCount}
                      onChange={(e) => setAutoPickCount(Math.max(1, Number(e.target.value) || 1))}
                      aria-label="Number of questions to auto-select"
                      className="w-16 px-2 py-1.5 text-xs font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <button
                      type="button"
                      onClick={handleAutoPickNQuestions}
                      disabled={filteredQuestions.length === 0}
                      className="flex-1 px-2.5 py-1.5 text-xs font-semibold bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 text-white rounded-lg whitespace-nowrap"
                    >
                      Pick {Math.min(autoPickCount || 0, filteredQuestions.length)} Qs
                    </button>
                    <button
                      type="button"
                      onClick={toggleSelectAllFiltered}
                      title="Toggle all shown questions"
                      aria-label="Toggle all shown questions"
                      className="px-2 py-1.5 text-xs font-semibold bg-[#EBF5FF] dark:bg-slate-800 text-[#1565C0] dark:text-[#64B5F6] rounded-lg shrink-0"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="max-h-52 overflow-y-auto divide-y divide-[#EEF5FD] dark:divide-slate-800 border border-[#DCE8F8] dark:border-slate-800 rounded-xl">
                  {filteredQuestions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No published questions found for this subject/filter. Add questions in the Question Bank first or widen your filter.
                    </div>
                  ) : (
                    filteredQuestions.map((q) => {
                      const checked = selectedQuestionIds.includes(q.id);
                      return (
                        <label
                          key={q.id}
                          className="flex items-start gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40 text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedQuestionIds((prev) =>
                                checked
                                  ? prev.filter((id) => id !== q.id)
                                  : [...prev, q.id]
                              );
                              setFormDirty(true);
                            }}
                            className="mt-0.5"
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-[#172B4D] dark:text-white">
                              {q.questionText}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {q.subjectName} · Ch: {q.chapter} · Topic: {q.topic} · {q.difficulty}
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Publish Mode & Submit Controls */}
              <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                  <span>Publishing Option:</span>
                  {(
                    [
                      ['published', 'Publish Immediately'],
                      ['scheduled', 'Schedule for Later (Auto-Open at Start Time)'],
                      ['draft', 'Save as Draft (Hidden from Students)'],
                    ] as const
                  ).map(([val, label]) => (
                    <label key={val} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="publishMode"
                        checked={publishMode === val}
                        onChange={() => {
                          setPublishMode(val);
                          setFormDirty(true);
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowAnswerReview}
                      onChange={(e) => {
                        setAllowAnswerReview(e.target.checked);
                        setFormDirty(true);
                      }}
                    />
                    Allow Student Answer Review
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enforceEntryWindow}
                      onChange={(e) => {
                        setEnforceEntryWindow(e.target.checked);
                        setFormDirty(true);
                      }}
                    />
                    Enforce 10-Minute Automatic Absent &amp; Lock Rule
                  </label>
                </div>
              </div>

              {formError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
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
                    : editingExam
                    ? 'Save Rescheduled Test'
                    : publishMode === 'published'
                    ? 'Publish Test Now'
                    : publishMode === 'scheduled'
                    ? 'Schedule Test'
                    : 'Save Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CANCEL TEST CONFIRMATION DIALOG */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-exam-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3
              id="cancel-exam-title"
              className="text-base font-bold text-[#172B4D] dark:text-white"
            >
              Cancel Scheduled Test?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Cancelling <strong>{cancelTarget.title}</strong> will mark its status as{' '}
              <strong>Cancelled</strong> and prevent students from accessing it.
            </p>
            <div>
              <label
                htmlFor="cancel-exam-reason"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Reason for Cancellation (optional)
              </label>
              <input
                id="cancel-exam-reason"
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Rescheduled due to holiday"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Keep Test
              </button>
              <button
                type="button"
                disabled={cancelBusy}
                onClick={handleConfirmCancelExam}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-lg"
              >
                {cancelBusy ? 'Cancelling...' : 'Confirm Cancel Test'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE TEST CONFIRMATION DIALOG */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-exam-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <h3
              id="delete-exam-title"
              className="text-base font-bold text-[#172B4D] dark:text-white"
            >
              Delete Examination?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Are you sure you want to delete <strong>{deleteTarget.title}</strong>? A recovery snapshot will be recorded in the Activity Logs.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={handleConfirmDeleteExam}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg"
              >
                {deleteBusy ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PER-TEST ATTENDANCE & PERFORMANCE MODAL */}
      {attendanceExam && (
        <ExamAttendanceModal
          examId={attendanceExam.id}
          examTitle={attendanceExam.title}
          onClose={() => {
            setAttendanceExam(null);
            loadAll();
          }}
        />
      )}
    </div>
  );
}
