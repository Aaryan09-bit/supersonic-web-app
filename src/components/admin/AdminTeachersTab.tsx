import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Plus,
  Search,
  Edit3,
  Users,
  KeyRound,
  UserCheck,
  UserX,
  Trash2,
  RefreshCw,
  Copy,
  Check,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { StudentRecord, TeacherRecord } from '../../types';
import { PasswordInput } from '../PasswordInput';
import type { AdminTabNavigationProps } from './AdminPortal';

function generateTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  let out = 'TCH';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function AdminTeachersTab({
  onSubViewChange,
  onDirtyChange,
  guardAction,
  can,
  preferences,
}: AdminTabNavigationProps = {}) {
  const canAdd = can ? can('teachers', 'add') : true;
  const canEdit = can ? can('teachers', 'edit') : true;
  const canManage = can ? can('teachers', 'manage') || can('teachers', 'edit') : true;
  const canDelete = can ? can('teachers', 'delete') : true;
  const isReadOnly = !canAdd && !canEdit && !canManage && !canDelete;
  const showCreator = Boolean(preferences?.showCreatorColumn);
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [allStudents, setAllStudents] = useState<StudentRecord[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');

  // Create / Edit Teacher modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TeacherRecord | null>(null);
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formDept, setFormDept] = useState('Programming & Web Systems');
  const [formEmail, setFormEmail] = useState('');
  const [formMobile, setFormMobile] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [formDirty, setFormDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Assign Students modal
  const [assignTeacher, setAssignTeacher] = useState<TeacherRecord | null>(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [assignDirty, setAssignDirty] = useState(false);

  // Reset Password modal
  const [resetTarget, setResetTarget] = useState<TeacherRecord | null>(null);
  const [resetPw, setResetPw] = useState('');
  const [resetDirty, setResetDirty] = useState(false);

  // Issued credentials banner
  const [issuedCreds, setIssuedCreds] = useState<{
    fullName: string;
    teacherCode: string;
    username: string;
    password: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const isDirty =
    (modalOpen && formDirty) ||
    (Boolean(assignTeacher) && assignDirty) ||
    (Boolean(resetTarget) && resetDirty);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (resetTarget) {
      onSubViewChange?.({
        trail: ['Reset Password', resetTarget.fullName],
        onClose: () => {
          setResetTarget(null);
          setResetPw('');
          setResetDirty(false);
        },
      });
    } else if (assignTeacher) {
      onSubViewChange?.({
        trail: ['Assign Students', assignTeacher.fullName],
        onClose: () => {
          setAssignTeacher(null);
          setAssignDirty(false);
        },
      });
    } else if (modalOpen) {
      onSubViewChange?.({
        trail: [editing ? `Edit ${editing.fullName}` : 'Create Teacher Account'],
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
  }, [resetTarget, assignTeacher, modalOpen, editing, onSubViewChange]);

  function requestCloseModal() {
    const closeFn = () => {
      setModalOpen(false);
      setFormDirty(false);
    };
    if (guardAction) guardAction(closeFn, formDirty);
    else closeFn();
  }

  function requestCloseAssign() {
    const closeFn = () => {
      setAssignTeacher(null);
      setAssignDirty(false);
    };
    if (guardAction) guardAction(closeFn, assignDirty);
    else closeFn();
  }

  function requestCloseReset() {
    const closeFn = () => {
      setResetTarget(null);
      setResetPw('');
      setResetDirty(false);
    };
    if (guardAction) guardAction(closeFn, resetDirty);
    else closeFn();
  }

  async function loadData() {
    setLoading(true);
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const [tRes, sRes] = await Promise.all([
        apiRequest<{ teachers: TeacherRecord[] }>(`/api/admin/teachers${qs}`),
        !can || can('students', 'view')
          ? apiRequest<{ students: StudentRecord[] }>('/api/admin/students?limit=100').catch(() => ({
              students: [],
            }))
          : Promise.resolve({ students: [] }),
      ]);
      setTeachers(tRes.teachers);
      setAllStudents(sRes.students);
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to load teachers.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function openCreateModal() {
    setEditing(null);
    setFormError('');
    setFormName('');
    setFormDept('Computer Science & Applications');
    setFormEmail('');
    setFormMobile('');
    setFormPassword(generateTempPassword());
    setFormDirty(false);
    try {
      const res = await apiRequest<{ teacherCode: string }>(
        '/api/admin/teachers/next-code'
      );
      setFormCode(res.teacherCode);
      setFormUsername(res.teacherCode);
    } catch {
      setFormCode('');
      setFormUsername('');
    }
    setModalOpen(true);
  }

  function openEditModal(t: TeacherRecord) {
    setEditing(t);
    setFormError('');
    setFormName(t.fullName);
    setFormCode(t.teacherCode);
    setFormDept(t.department);
    setFormEmail(t.email || '');
    setFormMobile(t.mobile || '');
    setFormUsername(t.username);
    setFormPassword('');
    setFormDirty(false);
    setModalOpen(true);
  }

  async function handleSaveTeacher(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editing) {
        await apiRequest(`/api/admin/teachers/${editing.id}`, {
          method: 'PUT',
          body: {
            fullName: formName,
            department: formDept,
            email: formEmail,
            mobile: formMobile,
          },
        });
        setFeedback(`Updated teacher ${formName}.`);
      } else {
        const res = await apiRequest<{
          teacherCode: string;
          username: string;
          fullName: string;
        }>('/api/admin/teachers', {
          method: 'POST',
          body: {
            fullName: formName,
            teacherCode: formCode,
            department: formDept,
            email: formEmail,
            mobile: formMobile,
            username: formUsername || formCode,
            password: formPassword,
          },
        });
        setIssuedCreds({
          fullName: res.fullName,
          teacherCode: res.teacherCode,
          username: res.username,
          password: formPassword,
        });
        setFeedback(`Created teacher account ${res.fullName} (${res.teacherCode}).`);
      }
      setFormDirty(false);
      setModalOpen(false);
      loadData();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save teacher.');
    } finally {
      setSaving(false);
    }
  }

  function openAssignModal(teacher: TeacherRecord) {
    setAssignTeacher(teacher);
    setAssignDirty(false);
    setSelectedStudentIds(
      allStudents.filter((s) => s.teacherId === teacher.id).map((s) => s.id)
    );
  }

  async function handleSaveAssignments() {
    if (!assignTeacher) return;
    try {
      await apiRequest(`/api/admin/teachers/${assignTeacher.id}/assignments`, {
        method: 'PUT',
        body: { studentIds: selectedStudentIds },
      });
      setFeedback(
        `Updated assigned student roster for ${assignTeacher.fullName} (${selectedStudentIds.length} students).`
      );
      setAssignDirty(false);
      setAssignTeacher(null);
      loadData();
    } catch (err: any) {
      setFeedback(err?.message || 'Could not update assignments.');
    }
  }

  async function handleToggleActive(t: TeacherRecord) {
    try {
      await apiRequest(`/api/admin/teachers/${t.id}`, {
        method: 'PUT',
        body: { isActive: !t.isActive },
      });
      setFeedback(`${t.fullName} is now ${!t.isActive ? 'active' : 'deactivated'}.`);
      loadData();
    } catch (err: any) {
      setFeedback(err?.message || 'Status update failed.');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget || resetPw.length < 6) return;
    try {
      await apiRequest(`/api/admin/teachers/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: { newPassword: resetPw },
      });
      setIssuedCreds({
        fullName: resetTarget.fullName,
        teacherCode: resetTarget.teacherCode,
        username: resetTarget.username,
        password: resetPw,
      });
      setResetTarget(null);
      setResetPw('');
      setResetDirty(false);
      setFeedback(`Password updated for ${resetTarget.fullName}.`);
    } catch (err: any) {
      setFeedback(err?.message || 'Password reset failed.');
    }
  }

  async function handleDeleteTeacher(t: TeacherRecord) {
    try {
      await apiRequest(`/api/admin/teachers/${t.id}`, { method: 'DELETE' });
      setFeedback(`Deleted teacher account ${t.fullName}.`);
      loadData();
    } catch (err: any) {
      setFeedback(err?.message || 'Failed to delete teacher.');
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadData();
          }}
          className="flex items-center gap-2 flex-1 min-w-[240px] max-w-md"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search teacher name, ID, department..."
              aria-label="Search teachers"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
            />
          </div>
          <button
            type="submit"
            className="px-3.5 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
          >
            Search
          </button>
        </form>

        {canAdd ? (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add New Teacher
          </button>
        ) : isReadOnly ? (
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-3 py-1.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800/70">
            View-Only Access
          </span>
        ) : null}
      </div>

      {issuedCreds && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
            <div className="font-bold">Teacher Credentials Issued — {issuedCreds.fullName}</div>
            <div className="font-mono-tabular mt-0.5">
              Teacher ID / Username: <strong>{issuedCreds.username}</strong> · Password:{' '}
              <strong>{issuedCreds.password}</strong>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(
                  `Super Sonic Computers Education — Teacher Login\nName: ${issuedCreds.fullName}\nTeacher ID: ${issuedCreds.username}\nPassword: ${issuedCreds.password}`
                );
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-lg"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Credentials'}
            </button>
            <button
              type="button"
              onClick={() => setIssuedCreds(null)}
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
          <button type="button" onClick={() => setFeedback('')}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Teachers Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">Teacher</th>
                <th className="py-3 px-4 font-semibold">Department</th>
                <th className="py-3 px-4 font-semibold">Contact</th>
                <th className="py-3 px-4 font-semibold text-right">Assigned Students</th>
                <th className="py-3 px-4 font-semibold text-right">Student Avg Score</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                {showCreator && <th className="py-3 px-4 font-semibold">Created By</th>}
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={showCreator ? 8 : 7} className="py-10 text-center text-slate-500">
                    Loading teachers...
                  </td>
                </tr>
              ) : teachers.length === 0 ? (
                <tr>
                  <td colSpan={showCreator ? 8 : 7} className="py-10 text-center text-slate-500">
                    No teachers found.
                  </td>
                </tr>
              ) : (
                teachers.map((t) => (
                  <tr
                    key={t.id}
                    className="hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#172B4D] dark:text-white">
                        {t.fullName}
                      </div>
                      <div className="text-xs font-mono-tabular text-slate-500">
                        {t.teacherCode} · @{t.username}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                      {t.department}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400">
                      <div>{t.email || '—'}</div>
                      <div className="font-mono-tabular">{t.mobile || '—'}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold">
                      {t.assignedStudentsCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      <div className="font-bold text-[#2196F3]">
                        {t.completedTestsCount > 0 ? `${t.avgStudentScore}%` : '—'}
                      </div>
                      <div className="text-xs text-slate-500">
                        {t.completedTestsCount} attempts
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">
                      <span
                        className={
                          t.isActive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {t.isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    {showCreator && (
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400">
                        {t.createdByName || '—'}
                      </td>
                    )}
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openAssignModal(t)}
                            aria-label={`Assign students to ${t.fullName}`}
                            title="Assign Students"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-[#EBF5FF] dark:bg-slate-800 hover:bg-[#D8ECFE] rounded-lg whitespace-nowrap"
                          >
                            <Users className="w-3.5 h-3.5" />
                            Assign
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(t)}
                            aria-label={`Edit ${t.fullName}`}
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(t);
                              setResetPw(generateTempPassword());
                              setResetDirty(false);
                            }}
                            aria-label={`Reset password for ${t.fullName}`}
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleToggleActive(t)}
                            aria-label={`${t.isActive ? 'Deactivate' : 'Activate'} ${t.fullName}`}
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {t.isActive ? (
                              <UserX className="w-4 h-4 text-amber-600" />
                            ) : (
                              <UserCheck className="w-4 h-4 text-emerald-600" />
                            )}
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteTeacher(t)}
                            aria-label={`Delete ${t.fullName}`}
                            className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                        {isReadOnly && (
                          <span className="text-[11px] text-slate-400">Read-only</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Teacher Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  aria-label="Go back to teachers list"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Dashboard → Teachers → {editing ? 'Edit Teacher' : 'New Teacher'}
                  </div>
                  <h2 className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate">
                    {editing ? 'Edit Teacher Account' : 'Create Teacher Account'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseModal}
                aria-label="Close teacher modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={handleSaveTeacher}
              onChange={() => setFormDirty(true)}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Teacher Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Mr. Deepak Verma"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Unique Teacher ID
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editing)}
                    value={formCode}
                    onChange={(e) => {
                      setFormCode(e.target.value);
                      if (!editing) setFormUsername(e.target.value);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Department / Specialization
                </label>
                <input
                  type="text"
                  required
                  value={formDept}
                  onChange={(e) => setFormDept(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Mobile Number
                  </label>
                  <input
                    type="tel"
                    value={formMobile}
                    onChange={(e) => setFormMobile(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              {!editing && (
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
                      className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="create-teacher-password"
                      className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                    >
                      Initial Password *
                    </label>
                    <div className="flex gap-1.5">
                      <PasswordInput
                        id="create-teacher-password"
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
                        toggleLabelContext="initial teacher password"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setFormPassword(generateTempPassword());
                          setFormDirty(true);
                        }}
                        title="Generate Password"
                        aria-label="Generate secure teacher password"
                        className="px-2.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 hover:bg-[#F3F8FF] dark:hover:bg-slate-800 shrink-0"
                      >
                        <RefreshCw className="w-4 h-4 text-[#2196F3]" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {formError && <p className="text-xs text-red-600">{formError}</p>}

              <div className="flex justify-end gap-2 pt-2">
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
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Teacher'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Students Modal */}
      {assignTeacher && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6"
          >
            <div className="flex items-center justify-between gap-3 mb-3 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseAssign}
                  aria-label="Go back to teachers list"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 truncate">
                    Dashboard → Teachers → Assign Students
                  </div>
                  <h3 className="text-base font-bold text-[#172B4D] dark:text-white truncate">
                    {assignTeacher.fullName}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseAssign}
                aria-label="Close assign students modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Teachers can only access performance records of students checked below.
            </p>

            <div className="max-h-72 overflow-y-auto divide-y divide-[#EEF5FD] dark:divide-slate-800 border border-[#DCE8F8] dark:border-slate-800 rounded-lg my-4">
              {allStudents.map((stu) => {
                const checked = selectedStudentIds.includes(stu.id);
                return (
                  <label
                    key={stu.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-[#F8FBFF] dark:hover:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setAssignDirty(true);
                          setSelectedStudentIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== stu.id)
                              : [...prev, stu.id]
                          );
                        }}
                        className="rounded border-slate-300 text-[#2196F3] focus:ring-[#2196F3]"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#172B4D] dark:text-white truncate">
                          {stu.fullName}
                        </div>
                        <div className="text-xs text-slate-500 font-mono-tabular">
                          {stu.studentCode} · {stu.course}
                        </div>
                      </div>
                    </div>
                    {stu.teacherName && stu.teacherId !== assignTeacher.id && (
                      <span className="text-[11px] text-amber-700 dark:text-amber-400 shrink-0">
                        Currently: {stu.teacherName}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs font-mono-tabular text-slate-500">
                {selectedStudentIds.length} student(s) selected
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={requestCloseAssign}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveAssignments}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                >
                  Save Assignments
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-[#172B4D]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-teacher-pw-title"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6"
          >
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E6F0FC] dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={requestCloseReset}
                  aria-label="Go back to teachers list"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
                  Back
                </button>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 font-mono-tabular truncate">
                    Teachers → Reset Password ({resetTarget.teacherCode})
                  </div>
                  <h3
                    id="reset-teacher-pw-title"
                    className="text-base font-bold text-[#172B4D] dark:text-white truncate"
                  >
                    {resetTarget.fullName}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={requestCloseReset}
                aria-label="Close reset teacher password modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <label
                  htmlFor="reset-teacher-password"
                  className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  New Password
                </label>
                <div className="flex gap-2">
                  <PasswordInput
                    id="reset-teacher-password"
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
                    toggleLabelContext="new teacher password"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setResetPw(generateTempPassword());
                      setResetDirty(true);
                    }}
                    title="Generate Password"
                    aria-label="Generate random teacher password"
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
                  Save Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
