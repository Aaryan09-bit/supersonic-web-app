import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHtmlExamPaper, sanitizeExamHtml } from './htmlExamParser';
import { parseAnswerKeyText, parseMcqText } from './pdfTextParser';

test('sanitizeExamHtml strips script tags, event handlers, and javascript URLs', () => {
  const dirty = `<div><script>alert(1)</script><p onclick="evil()">Hello</p><a href="javascript:steal()">link</a></div>`;
  const { sanitizedHtml, removedCount } = sanitizeExamHtml(dirty);
  assert.equal(sanitizedHtml.includes('<script'), false);
  assert.equal(sanitizedHtml.includes('onclick'), false);
  assert.equal(sanitizedHtml.includes('javascript:'), false);
  assert.ok(removedCount >= 3);
});

test('parseHtmlExamPaper extracts structured MCQs, tables, answer keys, explanations, and sections', () => {
  const html = `<!DOCTYPE html>
  <html>
  <head><title>Excel Unit Test</title></head>
  <body>
    <script>window.hacked = true;</script>
    <div class="instructions">Attempt all questions carefully.</div>
    <section>
      <h2>Section A: Spreadsheets</h2>
      <div class="question" data-question-number="1">
        <p>Q1. How many bytes are in 1 KB (2<sup>10</sup>)?</p>
        <table><tr><th>Unit</th><th>Value</th></tr><tr><td>1 KB</td><td>1024</td></tr></table>
        <ul class="options">
          <li>(A) 512</li>
          <li>(B) 1000</li>
          <li>(C) 1024</li>
          <li>(D) 2048</li>
        </ul>
        <p class="answer">Answer: C</p>
        <p class="explanation">Explanation: Binary 1 KB equals 1024 bytes.</p>
      </div>
      <div class="question" data-question-number="2">
        <p>Q2. Which function averages a range in Excel?</p>
        <ul class="options">
          <li>(A) SUM</li>
          <li>(B) AVERAGE</li>
          <li>(C) COUNT</li>
          <li>(D) MAX</li>
        </ul>
      </div>
    </section>
  </body>
  </html>`;

  const result = parseHtmlExamPaper(html, { chapter: 'Excel', marksPerQuestion: 2 });
  assert.equal(result.detectedTitle, 'Excel Unit Test');
  assert.equal(result.instructions[0], 'Attempt all questions carefully.');
  assert.equal(result.questions.length, 2);
  assert.equal(result.summary.sanitizedScriptsRemoved, 1);
  assert.equal(result.summary.verifiedAnswerKeyCount, 1);
  assert.equal(result.summary.missingAnswerKeyCount, 1);
  assert.equal(result.questions[0].correctOption, 'C');
  assert.equal(result.questions[0].options.C, '1024');
  assert.ok((result.questions[0].questionHtml || '').includes('<table>'));
  assert.equal(result.questions[1].correctOption, null);
  assert.equal(result.questions[0].sectionName, 'Section A: Spreadsheets');
});

test('parseAnswerKeyText and parseMcqText parse plain text MCQs and trailing keys', () => {
  const text = `
  Q1. Which memory is volatile?
  (A) ROM
  (B) RAM
  (C) SSD
  (D) DVD

  Q2. Which port does HTTPS use?
  A. 21
  B. 80
  C. 443
  D. 22

  ANSWER KEY:
  1. B  2. C
  `;

  const parsed = parseMcqText(text);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].correctOption, 'B');
  assert.equal(parsed[1].correctOption, 'C');

  const keys = parseAnswerKeyText('Q1: A, Q2 - D, 3) (C)');
  assert.deepEqual(keys, { '1': 'A', '2': 'D', '3': 'C' });
});
