import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  ActivityLogRecord,
  BrandingConfig,
  DetailedResultReport,
  ResultSummary,
} from '../types';
import { formatDuration } from './examEngine';
import { DEFAULT_BRANDING_CONFIG, hexToRgb } from './themeEngine';
import { formatAuditLogsCsv, formatAuditTimestamp } from './auditTrail';

function toRgbTuple(hex: string, fallback: [number, number, number]): [number, number, number] {
  const rgb = hexToRgb(hex);
  return rgb ? [rgb.r, rgb.g, rgb.b] : fallback;
}

function slugifyPrefix(name: string): string {
  return (
    name
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'Institute'
  );
}

/**
 * Loads the uploaded institute logo (PNG, JPG, WEBP, or SVG) into a PNG data URL
 * so jsPDF can embed it reliably inside generated PDF reports.
 */
async function loadLogoAsPngDataUrl(
  logoUrl: string | null
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!logoUrl || typeof window === 'undefined') return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Logo load failed'));
      el.src = logoUrl;
    });
    const natW = img.naturalWidth || 120;
    const natH = img.naturalHeight || 120;
    const canvas = document.createElement('canvas');
    const maxDim = 240;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    canvas.width = Math.max(1, Math.round(natW * scale));
    canvas.height = Math.max(1, Math.round(natH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
    };
  } catch {
    return null;
  }
}

export function exportResultsToExcel(
  results: ResultSummary[],
  fileName?: string,
  branding: BrandingConfig = DEFAULT_BRANDING_CONFIG
) {
  const prefix = slugifyPrefix(branding.application.appName);
  const rows = results.map((r, idx) => ({
    '#': idx + 1,
    'Student ID': r.studentCode,
    'Student Name': r.studentName,
    Course: r.course,
    'Assigned Teacher': r.teacherName || 'Unassigned',
    Examination: r.examTitle,
    Subject: r.subjectName,
    'Total Questions': r.totalQuestions,
    Correct: r.correctCount,
    Incorrect: r.incorrectCount,
    Skipped: r.skippedCount,
    'Marks Obtained': r.marksObtained,
    'Total Marks': r.totalMarks,
    'Percentage (%)': r.percentage,
    'Accuracy (%)': r.accuracy,
    'Time Taken': formatDuration(r.timeTakenSeconds),
    'Submitted Date': r.submittedAt.slice(0, 10),
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Performance Summary');
  XLSX.writeFile(wb, fileName || `${prefix}_Student_Performance_Report.xlsx`);
}

export function exportDetailedReportToExcel(
  report: DetailedResultReport,
  branding: BrandingConfig = DEFAULT_BRANDING_CONFIG
) {
  const prefix = slugifyPrefix(branding.application.appName);
  const summarySheet = XLSX.utils.json_to_sheet([
    {
      Institute: branding.application.instituteName,
      'Student Name': report.studentName,
      'Student ID': report.studentCode,
      Course: report.course,
      'Assigned Teacher': report.teacherName || 'Unassigned',
      Examination: report.examTitle,
      Subject: report.subjectName,
      'Total Questions': report.totalQuestions,
      Correct: report.correctCount,
      Incorrect: report.incorrectCount,
      Skipped: report.skippedCount,
      Score: `${report.marksObtained} / ${report.totalMarks}`,
      'Percentage (%)': report.percentage,
      'Accuracy (%)': report.accuracy,
      'Time Taken': formatDuration(report.timeTakenSeconds),
      'Submitted At': report.submittedAt.slice(0, 19).replace('T', ' '),
    },
  ]);

  const questionRows = report.questions.map((q) => ({
    'Q#': q.questionOrder,
    Subject: q.subjectName,
    Topic: q.topic,
    Difficulty: q.difficulty,
    Question: q.questionText,
    'Selected Answer': q.selectedOption || 'Skipped',
    'Correct Answer': q.correctOption || '-',
    Status: q.status.toUpperCase(),
    'Marks Awarded': q.marksAwarded,
    Explanation: q.explanation,
  }));

  const detailSheet = XLSX.utils.json_to_sheet(questionRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');
  if (questionRows.length > 0) {
    XLSX.utils.book_append_sheet(wb, detailSheet, 'Question Analysis');
  }
  const safeCode = report.studentCode.replace(/[^a-zA-Z0-9_-]/g, '');
  XLSX.writeFile(wb, `${prefix}_Report_${safeCode}_Attempt${report.attemptId}.xlsx`);
}

export async function exportResultsToPdf(
  results: ResultSummary[],
  title = 'Student Performance Summary Report',
  branding: BrandingConfig = DEFAULT_BRANDING_CONFIG
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const headingRgb = toRgbTuple(branding.theme.headingColor, [23, 43, 77]);
  const primaryRgb = toRgbTuple(branding.theme.primaryColor, [33, 150, 243]);
  const bgRgb = toRgbTuple(branding.theme.backgroundColor, [243, 248, 255]);

  const logo = await loadLogoAsPngDataUrl(branding.application.logoUrl);
  let textStartX = 40;
  if (logo) {
    const drawH = 34;
    const drawW = Math.min(90, (logo.width / logo.height) * drawH);
    doc.addImage(logo.dataUrl, 'PNG', 40, 24, drawW, drawH);
    textStartX = 40 + drawW + 12;
  }

  doc.setFontSize(16);
  doc.setTextColor(...headingRgb);
  doc.text(branding.application.instituteName, textStartX, 40);

  doc.setFontSize(10.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${title}  |  Generated: ${new Date().toLocaleDateString()}`,
    textStartX,
    58
  );

  autoTable(doc, {
    startY: 78,
    head: [
      [
        'Student ID',
        'Student Name',
        'Teacher',
        'Examination',
        'Subject',
        'Correct / Wrong / Skip',
        'Score',
        '%',
        'Accuracy',
        'Time',
      ],
    ],
    body: results.map((r) => [
      r.studentCode,
      r.studentName,
      r.teacherName || 'Unassigned',
      r.examTitle,
      r.subjectName,
      `${r.correctCount} / ${r.incorrectCount} / ${r.skippedCount}`,
      `${r.marksObtained}/${r.totalMarks}`,
      `${r.percentage}%`,
      `${r.accuracy}%`,
      formatDuration(r.timeTakenSeconds),
    ]),
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: primaryRgb, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: bgRgb },
  });

  const prefix = slugifyPrefix(branding.application.appName);
  doc.save(`${prefix}_Student_Performance_Report.pdf`);
}

export async function exportDetailedReportToPdf(
  report: DetailedResultReport,
  branding: BrandingConfig = DEFAULT_BRANDING_CONFIG
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const headingRgb = toRgbTuple(branding.theme.headingColor, [23, 43, 77]);
  const primaryRgb = toRgbTuple(branding.theme.primaryColor, [33, 150, 243]);
  const bgRgb = toRgbTuple(branding.theme.backgroundColor, [243, 248, 255]);

  const logo = await loadLogoAsPngDataUrl(branding.application.logoUrl);
  let textStartX = 40;
  if (logo) {
    const drawH = 34;
    const drawW = Math.min(84, (logo.width / logo.height) * drawH);
    doc.addImage(logo.dataUrl, 'PNG', 40, 22, drawW, drawH);
    textStartX = 40 + drawW + 12;
  }

  doc.setFontSize(15);
  doc.setTextColor(...headingRgb);
  doc.text(branding.application.instituteName, textStartX, 38);

  doc.setFontSize(10.5);
  doc.setTextColor(...primaryRgb);
  doc.text(
    branding.application.tagline
      ? `Individual Performance Report · ${branding.application.tagline}`
      : 'Individual Question-Wise Performance Report',
    textStartX,
    55
  );

  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Student: ${report.studentName} (${report.studentCode})   |   Course: ${report.course}   |   Assigned Teacher: ${report.teacherName || 'Unassigned'}`,
    40,
    78
  );
  doc.text(
    `Examination: ${report.examTitle} (${report.subjectName})   |   Date: ${new Date(report.submittedAt).toLocaleDateString()}`,
    40,
    93
  );
  doc.text(
    `Score: ${report.marksObtained}/${report.totalMarks} (${report.percentage}%)   |   Accuracy: ${report.accuracy}%   |   Correct: ${report.correctCount}   |   Incorrect: ${report.incorrectCount}   |   Unattempted: ${report.skippedCount}   |   Time: ${formatDuration(report.timeTakenSeconds)}`,
    40,
    108
  );

  let nextStartY = 124;
  if (report.weakTopics && report.weakTopics.length > 0) {
    const weakText = report.weakTopics
      .slice(0, 4)
      .map((w) => `${w.topic} (${w.accuracy}%)`)
      .join(', ');
    doc.setFontSize(8.5);
    doc.setTextColor(180, 83, 9);
    doc.text(`Areas for Improvement: ${weakText}`, 40, 122);
    nextStartY = 134;
  }

  if (report.questions.length > 0) {
    autoTable(doc, {
      startY: nextStartY,
      head: [['Q#', 'Question, Options & Detailed Explanation', 'Your Ans', 'Correct', 'Status', 'Marks']],
      body: report.questions.map((q) => {
        const optLines = q.options
          .map((o) => `(${o.optionKey}) ${o.optionText}`)
          .join('   ');
        const expLine = q.explanation
          ? `Explanation: ${q.explanation}`
          : 'Explanation: Review the verified correct answer above.';
        return [
          String(q.questionOrder),
          `${q.questionText}\n${optLines}\n${expLine}`,
          q.selectedOption || 'Unattempted',
          q.correctOption || '-',
          q.status === 'skipped' ? 'UNATTEMPTED' : q.status.toUpperCase(),
          String(q.marksAwarded),
        ];
      }),
      styles: { fontSize: 8, cellPadding: 5, overflow: 'linebreak' },
      columnStyles: {
        0: { cellWidth: 26 },
        1: { cellWidth: 274 },
        2: { cellWidth: 52 },
        3: { cellWidth: 44 },
        4: { cellWidth: 66 },
        5: { cellWidth: 38 },
      },
      headStyles: { fillColor: primaryRgb, textColor: 255 },
      alternateRowStyles: { fillColor: bgRgb },
    });
  }

  const safeCode = report.studentCode.replace(/[^a-zA-Z0-9_-]/g, '');
  const prefix = slugifyPrefix(branding.application.appName);
  doc.save(`${prefix}_Report_${safeCode}_Attempt${report.attemptId}.pdf`);
}

export function exportActivityLogsToCsv(
  logs: ActivityLogRecord[],
  branding: BrandingConfig = DEFAULT_BRANDING_CONFIG
) {
  const prefix = slugifyPrefix(branding.application.appName);
  const csv = formatAuditLogsCsv(
    logs.map((l) => ({
      id: l.id,
      createdAt: l.createdAt,
      actorName: l.actorName,
      actorIdentifier: l.actorIdentifier || (l.actorUserId ? `USR-${l.actorUserId}` : '—'),
      actorRole: l.actorRole,
      actionType: l.actionType || 'UPDATED',
      action: l.action,
      module: l.module || 'System',
      entityLabel: l.entityLabel,
      details: l.details,
      status: l.status || 'success',
      ipAddress: l.ipAddress || 'Unknown',
      deviceInfo: l.deviceInfo || 'Unknown Device',
      beforeData: l.beforeData ?? null,
      afterData: l.afterData ?? null,
    }))
  );
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${prefix}_Activity_Logs_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportActivityLogsToExcel(
  logs: ActivityLogRecord[],
  branding: BrandingConfig = DEFAULT_BRANDING_CONFIG
) {
  const prefix = slugifyPrefix(branding.application.appName);
  const rows = logs.map((l) => {
    const ts = formatAuditTimestamp(l.createdAt);
    return {
      'Log ID': l.id,
      Date: ts.displayDate,
      'Exact Time': ts.exactTime,
      'User Name': l.actorName,
      'User ID / Code': l.actorIdentifier || (l.actorUserId ? `USR-${l.actorUserId}` : '—'),
      Role: l.actorRole.toUpperCase(),
      'Action Type': l.actionType || 'UPDATED',
      Action: l.action,
      Module: l.module || 'System',
      'Target Record': l.entityLabel || '—',
      Details: l.details,
      Status: (l.status || 'success').toUpperCase(),
      'IP Address': l.ipAddress || 'Unknown',
      'Device Info': l.deviceInfo || 'Unknown Device',
      'Previous Data (Before)': l.beforeData ? JSON.stringify(l.beforeData) : '',
      'Updated Data (After)': l.afterData ? JSON.stringify(l.afterData) : '',
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Activity Audit Logs');
  XLSX.writeFile(
    wb,
    `${prefix}_Activity_Logs_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportActivityLogsToPdf(
  logs: ActivityLogRecord[],
  filterSummary = 'Complete Audit Trail',
  branding: BrandingConfig = DEFAULT_BRANDING_CONFIG
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const headingRgb = toRgbTuple(branding.theme.headingColor, [23, 43, 77]);
  const primaryRgb = toRgbTuple(branding.theme.primaryColor, [33, 150, 243]);
  const bgRgb = toRgbTuple(branding.theme.backgroundColor, [243, 248, 255]);

  const logo = await loadLogoAsPngDataUrl(branding.application.logoUrl);
  let textStartX = 40;
  if (logo) {
    const drawH = 34;
    const drawW = Math.min(90, (logo.width / logo.height) * drawH);
    doc.addImage(logo.dataUrl, 'PNG', 40, 24, drawW, drawH);
    textStartX = 40 + drawW + 12;
  }

  doc.setFontSize(15);
  doc.setTextColor(...headingRgb);
  doc.text(`${branding.application.instituteName} — Activity Audit Trail`, textStartX, 40);

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${filterSummary}  |  Records: ${logs.length}  |  Generated: ${new Date().toLocaleString()}`,
    textStartX,
    56
  );

  autoTable(doc, {
    startY: 74,
    head: [
      [
        'Date & Time',
        'User (ID · Role)',
        'Type',
        'Module',
        'Action & Details',
        'IP / Device',
      ],
    ],
    body: logs.map((l) => {
      const ts = formatAuditTimestamp(l.createdAt);
      const userCol = `${l.actorName}\n${l.actorIdentifier || '—'} · ${l.actorRole.toUpperCase()}`;
      const detailsCol = `${l.action}${l.entityLabel ? ` — ${l.entityLabel}` : ''}\n${l.details}`;
      const deviceCol = `${l.ipAddress || 'Unknown'}\n${l.deviceInfo || 'Unknown'}`;
      return [
        `${ts.displayDate}\n${ts.exactTime}`,
        userCol,
        l.actionType || 'UPDATED',
        l.module || 'System',
        detailsCol,
        deviceCol,
      ];
    }),
    styles: { fontSize: 7.5, cellPadding: 4.5, overflow: 'linebreak' },
    columnStyles: {
      0: { cellWidth: 82 },
      1: { cellWidth: 118 },
      2: { cellWidth: 68 },
      3: { cellWidth: 92 },
      4: { cellWidth: 270 },
      5: { cellWidth: 120 },
    },
    headStyles: { fillColor: primaryRgb, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: bgRgb },
  });

  const prefix = slugifyPrefix(branding.application.appName);
  doc.save(`${prefix}_Activity_Logs_${new Date().toISOString().slice(0, 10)}.pdf`);
}


