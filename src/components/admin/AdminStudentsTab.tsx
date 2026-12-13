import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Plus,
  Search,
  Eye,
  Edit3,
  KeyRound,
  Trash2,
  UserCheck,
  UserX,
  RefreshCw,
  Copy,
  Check,
  Upload,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  BarChart,
  Bar,
} from 'recharts';
import { apiRequest } from '../../lib/api';
import type {
  DetailedResultReport,
  StudentRecord,
  TeacherRecord,
} from '../../types';
import { ResultDetailModal } from '../ResultDetailModal';
import { PasswordInput } from '../PasswordInput';
import { BulkStudentImportModal } from './BulkStudentImportModal';
import type { AdminTabNavigationProps } from './AdminPortal';

const COURSES = [
  'DCA',
  'ADCA',
  'Python & Data Science',
  'Full-Stack Web Dev',
  'Tally Prime & GST',
  'CCC & Office Automation',
  'Networking & Cyber Security',
];

function randomPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  let out = 'SSC';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function AdminStudentsTab({
  onSubViewChange,
  onDirtyChange,
  guardAction,
  can,
  preferences,
}: AdminTabNavigationProps = {}) {
  const canAdd = can ? can('students', 'add') : true;
  const canEdit = can ? can('students', 'edit') : true;
  const canManage = can ? can('students', 'manage') || can('students', 'edit') : true;
  const canDelete = can ? can('students', 'delete') : true;
  const isReadOnly = !canAdd && !canEdit && !canManage && !canDelete;
  const showCreator = Boolean(preferences?.showCreatorColumn);
  const rowsPerPage = preferences?.tableRowsPerPage || 15;
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [feedback, setFeedback] = useState('');

  // Add / Edit Student modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formCourse, setFormCourse] = useState('ADCA');
  const [formMobile, setFormMobile] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formTeacherId, setFormTeacherId] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [formDirty, setFormDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Newly created credentials card
  const [issuedCreds, setIssuedCreds] = useState<{
    fullName: string;
    studentCode: string;
    username: string;
    password: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Reset Password modal
  const [resetTarget, setResetTarget] = useState<StudentRecord | null>(null);
  const [resetPw, setResetPw] = useState('');
  const [resetDirty, setResetDirty] = useState(false);

  // Student Profile modal
  const [profileData, setProfileData] = useState<any | null>(null);
  const [detailReport, setDetailReport] = useState<DetailedResultReport | null>(null);

  // Bulk CSV Import modal
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkDirty, setBulkDirty] = useState(false);

  const isDirty =
    (modalOpen && formDirty) ||
    (Boolean(resetTarget) && resetDirty) ||
    (bulkModalOpen && bulkDirty);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (detailReport) {
      onSubViewChange?.({
        trail: profileData
          ? [profileData.profile.fullName, 'Question Report']
          : ['Question Report'],
        onClose: () => setDetailReport(null),
      });
    } else if (profileData) {
      onSubViewChange?.({
        trail: ['Student Profile', profileData.profile.fullName],
        onClose: () => setProfileData(null),
      });
    } else if (bulkModalOpen) {
      onSubViewChange?.({
        trail: ['Bulk CSV Registration'],
        onClose: () => {
          setBulkModalOpen(false);
          setBulkDirty(false);
        },
      });
    } else if (resetTarget) {
      onSubViewChange?.({
        trail: ['Reset Password', resetTarget.fullName],
        onClose: () => {
          setResetTarget(null);
          setResetPw('');
          setResetDirty(false);
        },
      });
    } else if (modalOpen) {
      onSubViewChange?.({
        trail: [editingStudent ? `Edit ${editingStudent.fullName}` : 'Register New Student'],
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
  }, [detailReport, profileData, bulkModalOpen, resetTarget, modalOpen, editingStudent, onSubViewChange]);

  function requestCloseModal() {
    const closeFn = () => {
      setModalOpen(false);
      setFormDirty(false);
    };
    if (guardAction) {
      guardAction(closeFn, formDirty);
    } else {
      closeFn();
    }
  }

  function requestCloseReset() {
    const closeFn = () => {
      setResetTarget(null);
      setResetPw('');
      setResetDirty(false);
    };
    if (guardAction) {
      guardAction(closeFn, resetDirty);
    } else {
      closeFn();
    }
  }

  async function loadStudents() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(rowsPerPage),
        status: statusFilter,
      });
      if (search.trim()) qs.set('search', search.trim());
      if (teacherFilter) qs.set('teacherId', teacherFilter);

      const [sRes, tRes] = await Promise.all([
        apiRequest<{ students: StudentRecord[]; pagination: any }>(
          `/api/admin/students?${qs.toString()}`
        ),
        !can || can('teachers', 'view')
          ? apiRequest<{ teachers: TeacherRecord[] }>('/api/admin/teachers').catch(() => ({
              teachers: [],
            }))
          : Promise.resolve({ teachers: [] }),
      ]);
      setStudents(sRes.students);
      setTotalPages(sRes.pagination.totalPages);
      setTotalCount(sRes.pagination.total);
      setTeachers(tRes.teachers);
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to load students.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStudents();
  }, [page, teacherFilter, statusFilter]);

  async function openCreateModal() {
    setEditingStudent(null);
    setFormError('');
    setFormName('');
    setFormCourse('ADCA');
    setFormMobile('');
    setFormEmail('');
    setFormTeacherId(teachers[0]?.id ? String(teachers[0].id) : '');
    const pw = randomPassword();
    setFormPassword(pw);
    setFormDirty(false);
    try {
      const next = await apiRequest<{ studentCode: string }>(
        '/api/admin/students/next-code'
      );
      setFormCode(next.studentCode);
      setFormUsername(next.studentCode);
    } catch {
      setFormCode('');
      setFormUsername('');
    }
    setModalOpen(true);
  }

  function openEditModal(student: StudentRecord) {
    setEditingStudent(student);
    setFormError('');
    setFormName(student.fullName);
    setFormCode(student.studentCode);
    setFormCourse(student.course);
    setFormMobile(student.mobile || '');
    setFormEmail(student.email || '');
    setFormTeacherId(student.teacherId ? String(student.teacherId) : '');
    setFormUsername(student.username);
    setFormPassword('');
    setFormDirty(false);
    setModalOpen(true);
  }

  async function handleSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editingStudent) {
        await apiRequest(`/api/admin/students/${editingStudent.id}`, {
          method: 'PUT',
          body: {
            fullName: formName,
            course: formCourse,
            mobile: formMobile,
            email: formEmail,
            teacherId: formTeacherId ? Number(formTeacherId) : null,
          },
        });
        setFeedback(`Updated student ${formName}.`);
      } else {
        const res = await apiRequest<{
          studentCode: string;
          username: string;
          fullName: string;
        }>('/api/admin/students', {
          method: 'POST',
          body: {
            fullName: formName,
            studentCode: formCode,
            course: formCourse,
            mobile: formMobile,
            email: formEmail,
            teacherId: formTeacherId ? Number(formTeacherId) : null,
            username: formUsername || formCode,
            password: formPassword,
          },
        });
        setIssuedCreds({
          fullName: res.fullName,
          studentCode: res.studentCode,
          username: res.username,
          password: formPassword,
        });
        setFeedback(`Created student ${res.fullName} (${res.studentCode}).`);
      }
      setFormDirty(false);
      setModalOpen(false);
      loadStudents();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save student.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(student: StudentRecord) {
    try {
      await apiRequest(`/api/admin/students/${student.id}`, {
        method: 'PUT',
        body: { isActive: !student.isActive },
      });
      setFeedback(
        `${student.fullName} is now ${!student.isActive ? 'active' : 'deactivated'}.`
      );
      loadStudents();
    } catch (err: any) {
      setFeedback(err?.message || 'Could not update status.');
    }
  }

  async function handleDeleteStudent(student: StudentRecord) {
    try {
      await apiRequest(`/api/admin/students/${student.id}`, {
        method: 'DELETE',
      });
      setFeedback(`Removed student ${student.fullName} (${student.studentCode}).`);
      loadStudents();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to delete student.');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget || resetPw.length < 6) return;
    try {
      await apiRequest(`/api/admin/students/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: { newPassword: resetPw },
      });
      setIssuedCreds({
        fullName: resetTarget.fullName,
        studentCode: resetTarget.studentCode,
        username: resetTarget.username,
        password: resetPw,
      });
      setResetTarget(null);
      setResetPw('');
      setResetDirty(false);
      setFeedback(`Password reset for ${resetTarget.fullName}.`);
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to reset password.');
    }
  }

  async function openStudentProfile(studentId: number) {
    try {
      const data = await apiRequest(`/api/admin/students/${studentId}/profile`);
      setProfileData(data);
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to load student profile.');
    }
  }

  async function openAttemptReport(attemptId: number) {
    try {
      const res = await apiRequest<{ report: DetailedResultReport }>(
        `/api/admin/results/${attemptId}`
      );
      setDetailReport(res.report);
    } catch (err: any) {
      setFeedback(err?.message || 'Could not load detailed result.');
    }
  }

  function copyCredentials() {
    if (!issuedCreds) return;
    const text = `Super Sonic Computers Education — Student Login\nName: ${issuedCreds.fullName}\nStudent ID / Username: ${issuedCreds.username}\nPassword: ${issuedCreds.password}`;
    navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              loadStudents();
            }}
            className="relative flex-1 min-w-[220px] max-w-sm"
          >
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, Student ID, course..."
              aria-label="Search students"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
            />
          </form>

          <select
            aria-label="Filter by assigned teacher"
            value={teacherFilter}
            onChange={(e) => {
              setTeacherFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
          >
            <option value="">All Teachers</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.fullName} ({t.teacherCode})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by account status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Deactivated</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setPage(1);
              loadStudents();
            }}
            className="px-3 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
          >
            Apply
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canAdd ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setBulkDirty(false);
                  setBulkModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 border border-[#CBDDF5] dark:border-slate-700 hover:bg-[#D9ECFF] dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                Bulk CSV Import
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Add New Student
              </button>
            </>
          ) : isReadOnly ? (
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-3 py-1.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800/70">
              View-Only Access
            </span>
          ) : null}
        </div>
      </div>

      {/* Feedback or Issued Credentials Banner */}
      {issuedCreds && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
            <div className="font-bold">Student Credentials Issued — {issuedCreds.fullName}</div>
            <div className="font-mono-tabular mt-0.5">
              Student ID / Username: <strong>{issuedCreds.username}</strong> · Password:{' '}
              <strong>{issuedCreds.password}</strong>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyCredentials}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Credentials'}
            </button>
            <button
              type="button"
              onClick={() => setIssuedCreds(null)}
              aria-label="Dismiss credentials banner"
              className="p-1.5 text-emerald-700 hover:bg-emerald-100 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {feedback && !issuedCreds && (
        <div className="px-4 py-2.5 rounded-lg bg-[#EBF5FF] dark:bg-slate-800 text-xs font-medium text-[#1565C0] dark:text-[#64B5F6] flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback('')} aria-label="Dismiss message">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Students Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">Student</th>
                <th className="py-3 px-4 font-semibold">Course</th>
                <th className="py-3 px-4 font-semibold">Assigned Teacher</th>
                <th className="py-3 px-4 font-semibold">Contact</th>
                <th className="py-3 px-4 font-semibold text-right">Tests / Avg</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                {showCreator && <th className="py-3 px-4 font-semibold">Created By</th>}
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={showCreator ? 8 : 7} className="py-10 text-center text-slate-500">
                    Loading students...
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={showCreator ? 8 : 7} className="py-10 text-center text-slate-500">
                    No students match your filters.
                  </td>
                </tr>
              ) : (
                students.map((stu) => (
                  <tr
                    key={stu.id}
                    className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#172B4D] dark:text-white">
                        {stu.fullName}
                      </div>
                      <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                        {stu.studentCode} · @{stu.username}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                      {stu.course}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                      {stu.teacherName || 'Unassigned'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400">
                      <div>{stu.email || '—'}</div>
                      <div className="font-mono-tabular">{stu.mobile || '—'}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      <div className="font-bold text-[#172B4D] dark:text-white">
                        {stu.testsCompleted > 0 ? `${stu.avgPercentage}%` : '—'}
                      </div>
                      <div className="text-xs text-slate-500">
                        {stu.testsCompleted} test{stu.testsCompleted === 1 ? '' : 's'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">
                      <span
                        className={
                          stu.isActive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {stu.isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    {showCreator && (
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400">
                        {stu.createdByName || '—'}
                      </td>
                    )}
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openStudentProfile(stu.id)}
                          aria-label={`View profile for ${stu.fullName}`}
                          title="View Profile & History"
                          className="p-2 rounded-lg text-[#2196F3] hover:bg-[#EBF5FF] dark:hover:bg-slate-800"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(stu)}
                            aria-label={`Edit ${stu.fullName}`}
                            title="Edit Student"
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(stu);
                              setResetPw(randomPassword());
                              setResetDirty(false);
                            }}
                            aria-label={`Reset password for ${stu.fullName}`}
                            title="Reset Password"
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleToggleActive(stu)}
                            aria-label={`${stu.isActive ? 'Deactivate' : 'Activate'} ${stu.fullName}`}
                            title={stu.isActive ? 'Deactivate' : 'Activate'}
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {stu.isActive ? (
                              <UserX className="w-4 h-4 text-amber-600" />
                            ) : (
                              <UserCheck className="w-4 h-4 text-emerald-600" />
                            )}
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteStudent(stu)}
                            aria-label={`Delete ${stu.fullName}`}
                            title="Delete Student"
                            className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-[#E6F0FC] dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono-tabular">
            Showing {students.length} of {totalCount} students (Page {page} of {totalPages})
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 disabled:opacity-40 hover:bg-[#F3F8FF] dark:hover:bg-slate-800"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 disabled:opacity-40 hover:bg-[#F3F8FF] dark:hover:bg-slate-800"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Add / Edit Student Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4 overflow-y-auto">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="student-modal-title"
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  aria-label="Go back to students list"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Dashboard → Students → {editingStudent ? 'Edit Student' : 'New Student'}
                  </div>
                  <h2
                    id="student-modal-title"
                    className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    {editingStudent ? 'Edit Student Information' : 'Register New Student'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseModal}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveStudent}
              onChange={() => setFormDirty(true)}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Student Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      setFormDirty(true);
                    }}
                    placeholder="e.g. Kabir Sharma"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Unique Student ID
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingStudent)}
                    value={formCode}
                    onChange={(e) => {
                      setFormCode(e.target.value);
                      if (!editingStudent) setFormUsername(e.target.value);
                      setFormDirty(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Class / Course *
                  </label>
                  <select
                    value={formCourse}
                    onChange={(e) => setFormCourse(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  >
                    {COURSES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Assigned Teacher
                  </label>
                  <select
                    value={formTeacherId}
                    onChange={(e) => setFormTeacherId(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  >
                    <option value="">Unassigned</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.fullName} ({t.teacherCode})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Mobile Number
                  </label>
                  <input
                    type="tel"
                    value={formMobile}
                    onChange={(e) => setFormMobile(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="student@supersonic.edu"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>
              </div>

              {!editingStudent && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Login Username *
                    </label>
                    <input
                      type="text"
                      required
                      value={formUsername}
                      onChange={(e) => setFormUsername(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="create-student-password"
                      className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                    >
                      Initial Password *
                    </label>
                    <div className="flex gap-1.5">
                      <PasswordInput
                        id="create-student-password"
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={formPassword}
                        onChange={(e) => {
                          setFormPassword(e.target.value);
                          setFormDirty(true);
                        }}
                        wrapperClassName="flex-1"
                        inputClassName="py-2 font-mono-tabular"
                        resetKey={modalOpen}
                        toggleLabelContext="initial student password"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setFormPassword(randomPassword());
                          setFormDirty(true);
                        }}
                        title="Generate Password"
                        aria-label="Generate secure password"
                        className="px-2.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 hover:bg-[#F3F8FF] dark:hover:bg-slate-800 shrink-0"
                      >
                        <RefreshCw className="w-4 h-4 text-[#2196F3]" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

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
                    : editingStudent
                    ? 'Save Changes'
                    : 'Create Student Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-student-pw-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseReset}
                  aria-label="Go back to students list"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 font-mono-tabular truncate">
                    Students → Reset Password ({resetTarget.studentCode})
                  </div>
                  <h3
                    id="reset-student-pw-title"
                    className="text-base font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    {resetTarget.fullName}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseReset}
                aria-label="Close reset password modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <label
                  htmlFor="reset-student-password"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  New Password
                </label>
                <div className="flex gap-2">
                  <PasswordInput
                    id="reset-student-password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={resetPw}
                    onChange={(e) => {
                      setResetPw(e.target.value);
                      setResetDirty(true);
                    }}
                    wrapperClassName="flex-1"
                    inputClassName="py-2 font-mono-tabular"
                    resetKey={resetTarget.id}
                    toggleLabelContext="new student password"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setResetPw(randomPassword());
                      setResetDirty(true);
                    }}
                    title="Generate Password"
                    aria-label="Generate random student password"
                    className="px-3 rounded-lg border border-[#CBDDF5] dark:border-slate-700 hover:bg-[#F3F8FF] dark:hover:bg-slate-800 shrink-0"
                  >
                    <RefreshCw className="w-4 h-4 text-[#2196F3]" />
                  </button>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={requestCloseReset}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                >
                  Save New Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Individual Student Profile & Performance Modal */}
      {profileData && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-3 sm:p-6 flex justify-center items-start">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl my-4 overflow-hidden"
          >
            {/* Top-Left Back & Breadcrumb Bar */}
            <div className="px-4 sm:px-6 py-3 border-b border-[#EEF5FD] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-900/70 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setProfileData(null)}
                  aria-label="Go back to students list"
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <nav aria-label="Student profile breadcrumb" className="min-w-0 overflow-x-auto">
                  <ol className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                    <li className="text-slate-500 dark:text-slate-400">Dashboard</li>
                    <li className="inline-flex items-center gap-1.5">
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      <span className="text-slate-500 dark:text-slate-400">Students</span>
                    </li>
                    <li className="inline-flex items-center gap-1.5">
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      <span className="font-semibold text-[#172B4D] dark:text-white">
                        {profileData.profile.fullName}
                      </span>
                    </li>
                  </ol>
                </nav>
              </div>
              <button
                type="button"
                onClick={() => setProfileData(null)}
                aria-label="Close student profile"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 sm:px-6 py-4 border-b border-[#E6F0FC] dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <div className="text-xs font-mono-tabular text-slate-500">
                  {profileData.profile.studentCode} · {profileData.profile.course} · Assigned Teacher: {profileData.profile.teacherName}
                </div>
                <h2 className="text-xl font-bold text-[#172B4D] dark:text-white mt-0.5">
                  {profileData.profile.fullName}
                </h2>
                <div className="text-xs text-slate-500 mt-1">
                  {profileData.profile.email || 'No email'} · {profileData.profile.mobile || 'No mobile'}
                </div>
              </div>
            </div>

            <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                  <div className="text-xs text-slate-500">Tests Completed</div>
                  <div className="text-xl font-bold font-mono-tabular mt-1">
                    {profileData.profile.testsCompleted}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                  <div className="text-xs text-slate-500">Average Score</div>
                  <div className="text-xl font-bold font-mono-tabular text-[#2196F3] mt-1">
                    {profileData.profile.avgPercentage}%
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                  <div className="text-xs text-slate-500">Average Accuracy</div>
                  <div className="text-xl font-bold font-mono-tabular text-emerald-600 mt-1">
                    {profileData.profile.avgAccuracy}%
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800">
                  <div className="text-xs text-slate-500">Weak Topics</div>
                  <div className="text-xl font-bold font-mono-tabular text-red-600 mt-1">
                    {profileData.weakTopics.length}
                  </div>
                </div>
              </div>

              {/* Charts */}
              {profileData.scoreTrend.length > 0 && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="p-4 rounded-xl border border-[#DCE8F8] dark:border-slate-800">
                    <h3 className="text-sm font-bold mb-3">Score Progression</h3>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={profileData.scoreTrend}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Line
                            type="monotone"
                            dataKey="percentage"
                            name="Score %"
                            stroke="#2196F3"
                            strokeWidth={2.5}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                  <div className="p-4 rounded-xl border border-[#DCE8F8] dark:border-slate-800">
                    <h3 className="text-sm font-bold mb-3">Subject Accuracy</h3>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={profileData.subjectPerformance}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2ECF9" />
                          <XAxis dataKey="subjectName" tick={{ fontSize: 10 }} />
                          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Bar
                            dataKey="avgAccuracy"
                            name="Accuracy %"
                            fill="#64B5F6"
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              )}

              {/* Examination History */}
              <div>
                <h3 className="text-sm font-bold mb-3">Examination History</h3>
                <div className="overflow-x-auto border border-[#DCE8F8] dark:border-slate-800 rounded-xl">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FBFF] dark:bg-slate-800/60 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Examination</th>
                        <th className="py-2.5 px-3 font-semibold text-right">C / W / S</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Score</th>
                        <th className="py-2.5 px-3 font-semibold text-right">%</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800">
                      {profileData.history.map((h: any) => (
                        <tr key={h.attemptId}>
                          <td className="py-2.5 px-3 font-medium">
                            {h.examTitle}
                            <div className="text-slate-400">{h.subjectName}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular">
                            <span className="text-emerald-600">{h.correctCount}</span> /{' '}
                            <span className="text-red-600">{h.incorrectCount}</span> /{' '}
                            <span className="text-slate-500">{h.skippedCount}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular">
                            {h.marksObtained}/{h.totalMarks}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-[#2196F3]">
                            {h.percentage}%
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => openAttemptReport(h.attemptId)}
                              className="text-[#2196F3] font-semibold hover:underline"
                            >
                              Question Report
                            </button>
                          </td>
                        </tr>
                      ))}
                      {profileData.history.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-500">
                            No examinations attempted yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Teacher Remarks */}
              {profileData.remarks.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold mb-2">Faculty Remarks</h3>
                  <div className="space-y-2">
                    {profileData.remarks.map((r: any) => (
                      <div
                        key={r.id}
                        className="p-3.5 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/50 border border-[#E6F0FC] dark:border-slate-800 text-xs"
                      >
                        <div className="font-semibold text-[#172B4D] dark:text-white">
                          {r.teacherName} · {new Date(r.createdAt).toLocaleDateString()}
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 mt-1">{r.remark}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {bulkModalOpen && (
        <BulkStudentImportModal
          teachers={teachers}
          existingCodes={students.map((s) => s.studentCode)}
          existingUsernames={students.map((s) => s.username)}
          onClose={() => {
            setBulkModalOpen(false);
            setBulkDirty(false);
          }}
          onRequestClose={(dirty) => {
            const closeFn = () => {
              setBulkModalOpen(false);
              setBulkDirty(false);
            };
            if (guardAction) guardAction(closeFn, dirty);
            else closeFn();
          }}
          onDirtyChange={setBulkDirty}
          onImported={(result) => {
            setFeedback(
              `Bulk CSV import completed: ${result.createdCount} student${
                result.createdCount === 1 ? '' : 's'
              } registered${
                result.skippedCount > 0 ? ` (${result.skippedCount} skipped)` : ''
              }.`
            );
            setPage(1);
            loadStudents();
          }}
        />
      )}

      {detailReport && (
        <ResultDetailModal
          report={detailReport}
          onClose={() => setDetailReport(null)}
          breadcrumbTrail={[
            'Dashboard',
            'Students',
            profileData?.profile?.fullName || detailReport.studentName,
            'Question Report',
          ]}
        />
      )}
    </div>
  );
}
