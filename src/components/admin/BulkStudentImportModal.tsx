import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Loader2,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  generateIssuedCredentialsCsv,
  generateStudentCsvTemplate,
  parseAndValidateStudentCsv,
} from '../../utils/csvStudentImport';
import type {
  BulkStudentImportResponse,
  TeacherRecord,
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

interface BulkStudentImportModalProps {
  teachers: TeacherRecord[];
  existingCodes: string[];
  existingUsernames: string[];
  onClose: () => void;
  onRequestClose: (isDirty: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onImported: (result: BulkStudentImportResponse) => void;
}

function triggerCsvDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function BulkStudentImportModal({
  teachers,
  existingCodes,
  existingUsernames,
  onClose,
  onRequestClose,
  onDirtyChange,
  onImported,
}: BulkStudentImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState('');
  const [defaultCourse, setDefaultCourse] = useState('ADCA');
  const [defaultTeacherId, setDefaultTeacherId] = useState(
    teachers[0]?.id ? String(teachers[0].id) : ''
  );
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [filterMode, setFilterMode] = useState<'all' | 'valid' | 'invalid'>('all');
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [importResult, setImportResult] = useState<BulkStudentImportResponse | null>(
    null
  );
  const [copiedCreds, setCopiedCreds] = useState(false);

  const teacherLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of teachers) {
      map.set(t.teacherCode.trim().toLowerCase(), `${t.fullName} (${t.teacherCode})`);
      map.set(t.fullName.trim().toLowerCase(), `${t.fullName} (${t.teacherCode})`);
      map.set(String(t.id), `${t.fullName} (${t.teacherCode})`);
    }
    return map;
  }, [teachers]);

  const parsed = useMemo(() => {
    if (!csvText.trim()) return null;
    const base = parseAndValidateStudentCsv(csvText, {
      defaultCourse,
      existingCodes,
      existingUsernames,
      startingSequence: existingCodes.length + 1,
      year: 2026,
    });

    const rows = base.rows.map((row) => {
      const extraErrors: string[] = [];
      let resolvedTeacherLabel = 'Unassigned';
      if (row.teacherRef) {
        const match = teacherLookup.get(row.teacherRef.trim().toLowerCase());
        if (match) {
          resolvedTeacherLabel = match;
        } else {
          extraErrors.push(
            `Assigned teacher "${row.teacherRef}" not found (use Teacher ID like TCH-1001).`
          );
        }
      } else if (defaultTeacherId) {
        const defT = teachers.find((t) => String(t.id) === defaultTeacherId);
        if (defT) resolvedTeacherLabel = `${defT.fullName} (${defT.teacherCode})`;
      }
      const errors = [...row.errors, ...extraErrors];
      return {
        ...row,
        errors,
        isValid: errors.length === 0,
        resolvedTeacherLabel,
      };
    });

    const validCount = rows.filter((r) => r.isValid).length;
    return {
      ...base,
      rows,
      validCount,
      invalidCount: rows.length - validCount,
    };
  }, [csvText, defaultCourse, defaultTeacherId, existingCodes, existingUsernames, teacherLookup, teachers]);

  const visibleRows = useMemo(() => {
    if (!parsed) return [];
    if (filterMode === 'valid') return parsed.rows.filter((r) => r.isValid);
    if (filterMode === 'invalid') return parsed.rows.filter((r) => !r.isValid);
    return parsed.rows;
  }, [parsed, filterMode]);

  const isDirty = Boolean(csvText.trim() && !importResult);

  async function handleFileSelected(file: File | null) {
    setErrorMsg('');
    setImportResult(null);
    if (!file) {
      setSelectedFile(null);
      setCsvText('');
      onDirtyChange?.(false);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setErrorMsg('Please select a valid .csv file.');
      return;
    }
    try {
      const text = await file.text();
      setSelectedFile(file);
      setCsvText(text);
      onDirtyChange?.(true);
    } catch {
      setErrorMsg('Could not read the selected CSV file.');
    }
  }

  function handleDownloadTemplate() {
    triggerCsvDownload(
      'supersonic-students-import-template.csv',
      generateStudentCsvTemplate()
    );
  }

  async function handleConfirmImport() {
    if (!csvText.trim() || !parsed) return;
    if (parsed.validCount === 0) {
      setErrorMsg('There are no valid rows to import. Fix the CSV and re-upload.');
      return;
    }
    if (!skipInvalid && parsed.invalidCount > 0) {
      setErrorMsg(
        `Please fix ${parsed.invalidCount} invalid row(s) or enable "Skip invalid rows".`
      );
      return;
    }

    setErrorMsg('');
    setImporting(true);
    try {
      const fd = new FormData();
      if (selectedFile) {
        fd.append('file', selectedFile);
      } else {
        const blob = new Blob([csvText], { type: 'text/csv' });
        fd.append('file', blob, 'students-upload.csv');
      }
      fd.append('defaultCourse', defaultCourse);
      if (defaultTeacherId) fd.append('defaultTeacherId', defaultTeacherId);
      fd.append('skipInvalid', String(skipInvalid));

      const res = await apiRequest<BulkStudentImportResponse>(
        '/api/admin/students/bulk',
        {
          method: 'POST',
          body: fd,
          isFormData: true,
        }
      );
      setImportResult(res);
      onDirtyChange?.(false);
      onImported(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Bulk CSV import failed.');
    } finally {
      setImporting(false);
    }
  }

  function handleDownloadIssuedCsv() {
    if (!importResult || importResult.createdStudents.length === 0) return;
    const csv = generateIssuedCredentialsCsv(importResult.createdStudents);
    triggerCsvDownload(
      `supersonic-issued-credentials-${new Date().toISOString().slice(0, 10)}.csv`,
      csv
    );
  }

  function handleCopyAllCredentials() {
    if (!importResult || importResult.createdStudents.length === 0) return;
    const lines = importResult.createdStudents.map(
      (s) =>
        `${s.fullName} | ID/Username: ${s.username} | Password: ${s.password} | Course: ${s.course}`
    );
    navigator.clipboard?.writeText(lines.join('\n'));
    setCopiedCreds(true);
    setTimeout(() => setCopiedCreds(false), 2000);
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#172B4D]/55 overflow-y-auto p-3 sm:p-6 flex justify-center items-start">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-student-import-title"
        className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl my-4 overflow-hidden"
      >
        {/* Top-left Back button & Breadcrumb Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#E6F0FC] dark:border-slate-800 bg-[#FAFCFF] dark:bg-slate-900/70 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => (importResult ? onClose() : onRequestClose(isDirty))}
              aria-label="Go back to students list"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#EBF5FF] dark:hover:bg-slate-700 text-xs font-semibold text-[#172B4D] dark:text-white shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#2196F3]" aria-hidden="true" />
              Back
            </button>
            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Dashboard → Students → Bulk CSV Registration
              </div>
              <h2
                id="bulk-student-import-title"
                className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate"
              >
                Bulk Student Registration (CSV Upload)
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={() => (importResult ? onClose() : onRequestClose(isDirty))}
            aria-label="Close bulk import modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {importResult ? (
            /* Post-import Summary & Credentials Download */
            <div className="space-y-5">
              <div className="p-5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-base font-bold text-emerald-900 dark:text-emerald-200">
                      Registered {importResult.createdCount} Student
                      {importResult.createdCount === 1 ? '' : 's'} Successfully
                    </h3>
                    <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                      {importResult.skippedCount > 0
                        ? `${importResult.skippedCount} invalid row(s) were skipped. `
                        : ''}
                      Passwords are encrypted in the database. Download the credentials CSV now to distribute initial logins to students.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadIssuedCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                  >
                    <Download className="w-4 h-4" />
                    Download Credentials CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyAllCredentials}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200 bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 rounded-lg hover:bg-emerald-100"
                  >
                    {copiedCreds ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedCreds ? 'Copied' : 'Copy All'}
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-xs font-bold text-[#172B4D] dark:text-white">
                  Newly Registered Students ({importResult.createdStudents.length})
                </div>
                <div className="overflow-x-auto max-h-64 overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-[#EEF5FD] dark:border-slate-800 text-slate-500">
                        <th className="py-2.5 px-3">Student Name</th>
                        <th className="py-2.5 px-3">Student ID / Username</th>
                        <th className="py-2.5 px-3">Initial Password</th>
                        <th className="py-2.5 px-3">Course</th>
                        <th className="py-2.5 px-3">Assigned Teacher</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
                      {importResult.createdStudents.map((s) => (
                        <tr key={s.id}>
                          <td className="py-2 px-3 font-semibold text-[#172B4D] dark:text-white">
                            {s.fullName}
                          </td>
                          <td className="py-2 px-3 font-mono-tabular text-[#2196F3]">
                            {s.username}
                          </td>
                          <td className="py-2 px-3 font-mono-tabular font-semibold">
                            {s.password}
                          </td>
                          <td className="py-2 px-3">{s.course}</td>
                          <td className="py-2 px-3 text-slate-500">
                            {s.teacherName || 'Unassigned'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {importResult.errors.length > 0 && (
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2">
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Skipped Rows ({importResult.errors.length})
                  </div>
                  <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-300">
                    {importResult.errors.map((err) => (
                      <li key={err.rowNumber}>
                        Row {err.rowNumber} ({err.fullName}): {err.errors.join(' ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setImportResult(null);
                    setSelectedFile(null);
                    setCsvText('');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 border border-[#CBDDF5] dark:border-slate-700 rounded-lg hover:bg-[#F3F8FF] dark:hover:bg-slate-800"
                >
                  Import Another CSV
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                >
                  Done & Return to Students
                </button>
              </div>
            </div>
          ) : (
            /* Upload, Configure & Validate Preview */
            <>
              {/* Step 1: Template & Defaults */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-[#F8FBFF] dark:bg-slate-800/40 border border-[#E6F0FC] dark:border-slate-800">
                <div>
                  <label
                    htmlFor="bulk-default-course"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Default Course (if omitted in CSV)
                  </label>
                  <select
                    id="bulk-default-course"
                    value={defaultCourse}
                    onChange={(e) => setDefaultCourse(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#172B4D] dark:text-white"
                  >
                    {COURSES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="bulk-default-teacher"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Default Assigned Teacher (if omitted)
                  </label>
                  <select
                    id="bulk-default-teacher"
                    value={defaultTeacherId}
                    onChange={(e) => setDefaultTeacherId(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#172B4D] dark:text-white"
                  >
                    <option value="">Unassigned</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.fullName} ({t.teacherCode})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col justify-end">
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#1565C0] dark:text-[#64B5F6] bg-white dark:bg-slate-900 border border-[#CBDDF5] dark:border-slate-700 hover:bg-[#EBF5FF] dark:hover:bg-slate-800 rounded-lg"
                  >
                    <Download className="w-4 h-4" />
                    Download Sample CSV Template
                  </button>
                </div>
              </div>

              {/* Step 2: CSV File Dropzone */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0] || null;
                  handleFileSelected(file);
                }}
                className="p-6 rounded-xl border-2 border-dashed border-[#B7D5F6] dark:border-slate-700 bg-[#FAFCFF] dark:bg-slate-800/30 text-center space-y-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-[#EBF5FF] dark:bg-slate-800 text-[#2196F3] flex items-center justify-center mx-auto">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div className="text-sm font-bold text-[#172B4D] dark:text-white">
                  {selectedFile
                    ? `Selected: ${selectedFile.name}`
                    : 'Upload Student Roster CSV File'}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
                  Supported columns: <strong>Full Name</strong> (required), Course, Email, Mobile, Student ID (auto-generated if blank), Username, Password (auto-generated if blank), and Assigned Teacher (Teacher ID or Name). Up to 500 students per upload.
                </p>
                <div className="pt-1 flex items-center justify-center gap-2">
                  <input
                    ref={fileInputRef}
                    id="bulk-csv-file-input"
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => handleFileSelected(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg"
                  >
                    <Upload className="w-4 h-4" />
                    {selectedFile ? 'Choose Different CSV' : 'Select CSV File'}
                  </button>
                  {selectedFile && (
                    <button
                      type="button"
                      onClick={() => {
                        if (fileInputRef.current) fileInputRef.current.value = '';
                        handleFileSelected(null);
                      }}
                      className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-[#CBDDF5] dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs font-medium text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Step 3: Live Validation Preview Table */}
              {parsed && parsed.rows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                      <span className="text-[#172B4D] dark:text-white">
                        Total Rows: <strong className="font-mono-tabular">{parsed.rows.length}</strong>
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-400">
                        Ready to Register:{' '}
                        <strong className="font-mono-tabular">{parsed.validCount}</strong>
                      </span>
                      {parsed.invalidCount > 0 && (
                        <span className="text-red-600 dark:text-red-400">
                          Errors Found:{' '}
                          <strong className="font-mono-tabular">{parsed.invalidCount}</strong>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setFilterMode('all')}
                        className={`px-2.5 py-1 rounded-lg font-medium ${
                          filterMode === 'all'
                            ? 'bg-[#2196F3] text-white'
                            : 'bg-[#F3F8FF] dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        All ({parsed.rows.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFilterMode('valid')}
                        className={`px-2.5 py-1 rounded-lg font-medium ${
                          filterMode === 'valid'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#F3F8FF] dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Valid ({parsed.validCount})
                      </button>
                      {parsed.invalidCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setFilterMode('invalid')}
                          className={`px-2.5 py-1 rounded-lg font-medium ${
                            filterMode === 'invalid'
                              ? 'bg-red-600 text-white'
                              : 'bg-[#F3F8FF] dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Errors ({parsed.invalidCount})
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#DCE8F8] dark:border-slate-800 overflow-hidden">
                    <div className="overflow-x-auto max-h-72 overflow-y-auto">
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="bg-[#F8FBFF] dark:bg-slate-800/60 border-b border-[#E6F0FC] dark:border-slate-800 text-slate-500">
                            <th className="py-2.5 px-3">Row</th>
                            <th className="py-2.5 px-3">Status</th>
                            <th className="py-2.5 px-3">Student Name</th>
                            <th className="py-2.5 px-3">Course</th>
                            <th className="py-2.5 px-3">Student ID / Login</th>
                            <th className="py-2.5 px-3">Contact</th>
                            <th className="py-2.5 px-3">Assigned Teacher</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF5FD] dark:divide-slate-800/80">
                          {visibleRows.map((row) => (
                            <tr
                              key={row.rowNumber}
                              className={
                                row.isValid
                                  ? 'hover:bg-[#F8FBFF] dark:hover:bg-slate-800/30'
                                  : 'bg-red-50/70 dark:bg-red-950/20'
                              }
                            >
                              <td className="py-2 px-3 font-mono-tabular text-slate-500">
                                #{row.rowNumber}
                              </td>
                              <td className="py-2 px-3">
                                {row.isValid ? (
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    Ready
                                  </span>
                                ) : (
                                  <span className="font-semibold text-red-600 dark:text-red-400">
                                    Error
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3">
                                <div className="font-semibold text-[#172B4D] dark:text-white">
                                  {row.fullName || '—'}
                                </div>
                                {row.errors.length > 0 && (
                                  <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">
                                    {row.errors.join(' ')}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3">{row.course}</td>
                              <td className="py-2 px-3 font-mono-tabular">
                                <div>{row.studentCode}</div>
                                <div className="text-[11px] text-slate-400">
                                  {row.autoGeneratedPassword
                                    ? 'Password: Auto-generated'
                                    : 'Password: Custom (masked)'}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-slate-500">
                                <div>{row.email || '—'}</div>
                                <div className="font-mono-tabular">{row.mobile || '—'}</div>
                              </td>
                              <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                                {row.resolvedTeacherLabel}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E6F0FC] dark:border-slate-800">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipInvalid}
                    onChange={(e) => setSkipInvalid(e.target.checked)}
                  />
                  Skip invalid rows and register all valid students
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRequestClose(isDirty)}
                    className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={importing || !parsed || parsed.validCount === 0}
                    onClick={handleConfirmImport}
                    className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 rounded-lg"
                  >
                    {importing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Registering Students...
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" />
                        Register {parsed?.validCount || 0} Student
                        {parsed?.validCount === 1 ? '' : 's'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
