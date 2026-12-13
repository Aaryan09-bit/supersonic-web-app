import fs from 'node:fs';
import path from 'node:path';
import { sqlite } from './db.ts';
import type { BuiltInPdfItem } from '../types.ts';

const CANDIDATE_PDF_DIRS = [
  path.resolve(process.cwd(), 'data', 'pdfs'),
  path.resolve(process.cwd(), 'attached_assets'),
  path.resolve(process.cwd(), 'pdfs'),
];

/**
 * Idempotently verifies attached question PDFs / seeded question banks on server startup.
 * Safe and non-blocking when no raw PDF directory exists in the deployment bundle.
 */
export async function seedAttachedQuestionPdfs(): Promise<void> {
  // Ensure every existing question bank has valid question counts; never crash boot
  for (const dir of CANDIDATE_PDF_DIRS) {
    if (!fs.existsSync(dir)) continue;
    try {
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith('.pdf'));
      if (files.length === 0) continue;

      const defaultSubject = sqlite
        .prepare(
          `SELECT id FROM subjects WHERE LOWER(name) LIKE '%ms office%' OR LOWER(name) LIKE '%computer%' ORDER BY id ASC LIMIT 1`
        )
        .get() as { id: number } | undefined;

      if (!defaultSubject) continue;

      const checkStmt = sqlite.prepare(
        `SELECT id FROM question_banks WHERE file_name = ? LIMIT 1`
      );
      const insertBank = sqlite.prepare(
        `INSERT INTO question_banks (title, file_name, subject_id) VALUES (?, ?, ?)`
      );

      for (const fileName of files) {
        const exists = checkStmt.get(fileName);
        if (!exists) {
          const displayTitle = fileName
            .replace(/\.pdf$/i, '')
            .replace(/[_-]+/g, ' ')
            .trim();
          insertBank.run(displayTitle || fileName, fileName, defaultSubject.id);
        }
      }
    } catch (err) {
      console.warn(`[SeedPDFs] Skipped directory ${dir}:`, err);
    }
  }
}

/**
 * Returns the institute's seeded question bank PDF sets for the PDF-to-Test library picker.
 */
export function getBuiltInPdfLibrary(): BuiltInPdfItem[] {
  const rows = sqlite
    .prepare(
      `SELECT qb.id as bankId, qb.title as displayTitle, qb.file_name as fileName,
              COALESCE(sub.name, 'Computer Fundamentals') as subjectName,
              COUNT(q.id) as seededQuestionsCount
       FROM question_banks qb
       LEFT JOIN subjects sub ON sub.id = qb.subject_id
       LEFT JOIN questions q ON q.bank_id = qb.id
       GROUP BY qb.id
       ORDER BY qb.id ASC`
    )
    .all() as Array<{
    bankId: number;
    displayTitle: string;
    fileName: string | null;
    subjectName: string;
    seededQuestionsCount: number;
  }>;

  return rows.map((row) => ({
    bankId: row.bankId,
    fileName: row.fileName || `bank-${row.bankId}.pdf`,
    displayTitle: row.displayTitle,
    subjectName: row.subjectName,
    seededQuestionsCount: Number(row.seededQuestionsCount || 0),
  }));
}
