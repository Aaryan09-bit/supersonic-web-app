import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { DetailedResultReport, ResultSummary } from '../types';
import { formatDuration } from './examEngine';

export function exportResultsToExcel(
  results: ResultSummary[],
  fileName = 'SuperSonic_Student_Performance_Report.xlsx'
) {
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
  XLSX.writeFile(wb, fileName);
}

export function exportDetailedReportToExcel(report: DetailedResultReport) {
  const summarySheet = XLSX.utils.json_to_sheet([
    {
      Institute: 'SUPER SONIC COMPUTERS EDUCATION',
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
  XLSX.writeFile(wb, `SuperSonic_Report_${safeCode}_Attempt${report.attemptId}.xlsx`);
}

export function exportResultsToPdf(
  results: ResultSummary[],
  title = 'Student Performance Summary Report'
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(16);
  doc.setTextColor(23, 43, 77);
  doc.text('SUPER SONIC COMPUTERS EDUCATION', 40, 42);

  doc.setFontSize(11);
  doc.setTextColor(71, 85, 105);
  doc.text(`${title}  |  Generated: ${new Date().toLocaleDateString()}`, 40, 62);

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
    headStyles: { fillColor: [33, 150, 243], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [243, 248, 255] },
  });

  doc.save('SuperSonic_Student_Performance_Report.pdf');
}

export function exportDetailedReportToPdf(report: DetailedResultReport) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  doc.setFontSize(15);
  doc.setTextColor(23, 43, 77);
  doc.text('SUPER SONIC COMPUTERS EDUCATION', 40, 40);

  doc.setFontSize(11);
  doc.setTextColor(33, 150, 243);
  doc.text('Individual Question-Wise Performance Report', 40, 58);

  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Student: ${report.studentName} (${report.studentCode})   |   Course: ${report.course}   |   Teacher: ${report.teacherName || 'Unassigned'}`,
    40,
    80
  );
  doc.text(
    `Examination: ${report.examTitle} (${report.subjectName})`,
    40,
    96
  );
  doc.text(
    `Score: ${report.marksObtained}/${report.totalMarks} (${report.percentage}%)   |   Accuracy: ${report.accuracy}%   |   Correct: ${report.correctCount}   |   Incorrect: ${report.incorrectCount}   |   Skipped: ${report.skippedCount}   |   Time: ${formatDuration(report.timeTakenSeconds)}`,
    40,
    112
  );

  if (report.questions.length > 0) {
    autoTable(doc, {
      startY: 130,
      head: [['Q#', 'Question & Topic', 'Selected', 'Correct', 'Status', 'Marks']],
      body: report.questions.map((q) => [
        String(q.questionOrder),
        `${q.questionText}\n[${q.topic}]`,
        q.selectedOption || 'Skipped',
        q.correctOption || '-',
        q.status.toUpperCase(),
        String(q.marksAwarded),
      ]),
      styles: { fontSize: 8.5, cellPadding: 5 },
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 260 },
        2: { cellWidth: 52 },
        3: { cellWidth: 52 },
        4: { cellWidth: 64 },
        5: { cellWidth: 44 },
      },
      headStyles: { fillColor: [33, 150, 243], textColor: 255 },
      alternateRowStyles: { fillColor: [243, 248, 255] },
    });
  }

  const safeCode = report.studentCode.replace(/[^a-zA-Z0-9_-]/g, '');
  doc.save(`SuperSonic_Report_${safeCode}_Attempt${report.attemptId}.pdf`);
}
