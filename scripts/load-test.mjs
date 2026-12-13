#!/usr/bin/env node
/**
 * Super Sonic Computers Education — Automated 500-Concurrent-User Load Test Suite
 *
 * Runs against an ISOLATED staging database (data/loadtest.db) on a dedicated port (default 3100)
 * so production/real data in data/supersonic.db is NEVER touched or modified.
 *
 * Usage:
 *   node scripts/load-test.mjs                       # Full multi-stage run (50..500 VUs + 500-exam integrity + 60s sustained + 500 spike)
 *   node scripts/load-test.mjs --sustained-minutes=30 # Full 30-minute sustained stress test
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const args = process.argv.slice(2);
function getArgNum(name, fallback) {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? Number(found.slice(prefix.length)) : fallback;
}

const PORT = getArgNum('port', 3100);
const SUSTAINED_MINUTES = getArgNum('sustained-minutes', 0);
const SUSTAINED_SECONDS =
  SUSTAINED_MINUTES > 0 ? SUSTAINED_MINUTES * 60 : getArgNum('sustained-seconds', 45);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const STAGING_DB = path.resolve(process.cwd(), 'data/loadtest.db');

// Reusable keep-alive HTTP agent tuned for 500+ simultaneous sockets
const keepAliveAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 1024,
  maxFreeSockets: 512,
  timeout: 30_000,
});

function httpRequest(method, urlPath, { token, body, timeoutMs = 20_000 } = {}) {
  return new Promise((resolve) => {
    const start = performance.now();
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = {
      Accept: 'application/json',
      'Accept-Encoding': 'identity',
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: urlPath,
        method,
        headers,
        agent: keepAliveAgent,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const durationMs = performance.now() - start;
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode || 0,
            durationMs,
            json,
            rawText: text,
            error: null,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('REQUEST_TIMEOUT'));
    });

    req.on('error', (err) => {
      resolve({
        ok: false,
        status: 0,
        durationMs: performance.now() - start,
        json: null,
        rawText: '',
        error: err.message,
      });
    });

    if (payload !== null) req.write(payload);
    req.end();
  });
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[Math.max(0, idx)].toFixed(2));
}

function summarizeLatencies(latencies, okCount, failCount, wallMs, statusCounts) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const total = okCount + failCount;
  const avgMs =
    sorted.length > 0
      ? Number((sorted.reduce((s, v) => s + v, 0) / sorted.length).toFixed(2))
      : 0;
  const rps = wallMs > 0 ? Number(((total / wallMs) * 1000).toFixed(1)) : 0;
  const errorPct = total > 0 ? Number(((failCount / total) * 100).toFixed(2)) : 0;
  return {
    totalRequests: total,
    okCount,
    failCount,
    successPct: Number((100 - errorPct).toFixed(2)),
    errorPct,
    rps,
    avgMs,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length > 0 ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
    wallSeconds: Number((wallMs / 1000).toFixed(2)),
    statusCounts,
  };
}

function getProcessCpuAndMem(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ');
    const utime = Number(stat[13] || 0);
    const stime = Number(stat[14] || 0);
    const statusText = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const rssMatch = statusText.match(/VmRSS:\s+(\d+)\s+kB/);
    const rssMb = rssMatch ? Number((Number(rssMatch[1]) / 1024).toFixed(1)) : 0;
    return { cpuTicks: utime + stime, rssMb };
  } catch {
    return { cpuTicks: 0, rssMb: 0 };
  }
}

function hashScryptSync(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function seedStagingLoadTestData(dbPath) {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');

  const existingLoadUsers = db
    .prepare(`SELECT COUNT(*) as c FROM users WHERE username LIKE 'LOAD-%'`)
    .get().c;

  if (existingLoadUsers >= 999) {
    db.close();
    return;
  }

  // Share one valid scrypt hash across synthetic load-test accounts (still runs full scrypt on every login!)
  const studentHash = hashScryptSync('LoadPass@123');
  const teacherHash = hashScryptSync('LoadPass@123');

  const tx = db.transaction(() => {
    const insUser = db.prepare(
      `INSERT OR IGNORE INTO users (username, password_hash, role, full_name, email, mobile, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    );
    const insTeacher = db.prepare(
      `INSERT OR IGNORE INTO teachers (user_id, teacher_code, department) VALUES (?, ?, ?)`
    );
    const insStudent = db.prepare(
      `INSERT OR IGNORE INTO students (user_id, student_code, course) VALUES (?, ?, ?)`
    );
    const insAssign = db.prepare(
      `INSERT OR IGNORE INTO teacher_student_assignments (teacher_id, student_id) VALUES (?, ?)`
    );

    const teacherIds = [];
    for (let t = 1; t <= 20; t++) {
      const code = `LOAD-TCH-${String(t).padStart(3, '0')}`;
      const u = insUser.run(
        code,
        teacherHash,
        'teacher',
        `Load Test Instructor ${t}`,
        `load.tch${t}@staging.local`,
        `+91 90000 00${String(t).padStart(3, '0')}`
      );
      const userId =
        Number(u.lastInsertRowid) ||
        db.prepare(`SELECT id FROM users WHERE username = ?`).get(code).id;
      const tr = insTeacher.run(userId, code, t % 2 === 0 ? 'Programming' : 'Office Automation');
      const teacherId =
        Number(tr.lastInsertRowid) ||
        db.prepare(`SELECT id FROM teachers WHERE teacher_code = ?`).get(code).id;
      teacherIds.push(teacherId);
    }

    const courses = ['ADCA', 'DCA', 'Python & Data Science', 'Full-Stack Web Dev', 'Tally Prime & GST'];
    for (let s = 1; s <= 980; s++) {
      const code = `LOAD-STU-${String(s).padStart(4, '0')}`;
      const u = insUser.run(
        code,
        studentHash,
        'student',
        `Load Test Student ${s}`,
        `load.stu${s}@staging.local`,
        `+91 91000 ${String(s).padStart(5, '0')}`
      );
      const userId =
        Number(u.lastInsertRowid) ||
        db.prepare(`SELECT id FROM users WHERE username = ?`).get(code).id;
      const sr = insStudent.run(userId, code, courses[s % courses.length]);
      const studentId =
        Number(sr.lastInsertRowid) ||
        db.prepare(`SELECT id FROM students WHERE student_code = ?`).get(code).id;
      insAssign.run(teacherIds[s % teacherIds.length], studentId);
    }

    // Create a dedicated open 10-question examination for the 500-concurrent-student integrity test
    const subject = db.prepare(`SELECT id FROM subjects LIMIT 1`).get();
    const admin = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get();
    const qIds = db
      .prepare(`SELECT id FROM questions WHERE is_published = 1 ORDER BY id ASC LIMIT 10`)
      .all()
      .map((r) => r.id);

    const pastStart = new Date(Date.now() - 86400 * 1000).toISOString();
    const futureEnd = new Date(Date.now() + 86400 * 30 * 1000).toISOString();

    const examRes = db
      .prepare(
        `INSERT INTO examinations (title, description, subject_id, duration_minutes, marks_per_question, total_marks, negative_marking, start_date, end_date, assignment_type, is_published, allow_answer_review, created_by)
         VALUES (?, ?, ?, 45, 2, ?, 0.5, ?, ?, 'all', 1, 1, ?)`
      )
      .run(
        '500-User Concurrency Verification Exam',
        'Dedicated staging examination for verifying 500 simultaneous attempts, saves, and atomic grading.',
        subject.id,
        qIds.length * 2,
        pastStart,
        futureEnd,
        admin.id
      );
    const examId = Number(examRes.lastInsertRowid);
    const insEQ = db.prepare(
      `INSERT INTO examination_questions (examination_id, question_id, question_order) VALUES (?, ?, ?)`
    );
    qIds.forEach((qId, idx) => insEQ.run(examId, qId, idx + 1));
  });

  tx();
  db.close();
}

async function waitForServerHealth(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await httpRequest('GET', '/api/health', { timeoutMs: 2000 });
    if (res.ok && res.json?.status === 'ok') return res.json;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Staging server failed to become healthy within ${timeoutMs}ms`);
}

async function runPool(items, concurrency, workerFn) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await workerFn(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

async function runMixedStage({ name, vus, studentTokens, teacherTokens, adminToken, serverPid }) {
  const latencies = [];
  const statusCounts = {};
  let okCount = 0;
  let failCount = 0;

  const record = (res) => {
    latencies.push(res.durationMs);
    const k = String(res.status || res.error || 'ERR');
    statusCounts[k] = (statusCounts[k] || 0) + 1;
    if (res.ok) okCount++;
    else failCount++;
  };

  const cpuBefore = getProcessCpuAndMem(serverPid);
  const startWall = performance.now();

  // Launch `vus` virtual users concurrently (each navigates dashboard -> exams -> results/analytics)
  await Promise.all(
    Array.from({ length: vus }, async (_, i) => {
      if (i === 0) {
        // Admin accessing analytics, reports, and metrics concurrently
        record(await httpRequest('GET', '/api/admin/dashboard', { token: adminToken }));
        record(await httpRequest('GET', '/api/admin/results?page=1&limit=50', { token: adminToken }));
        record(await httpRequest('GET', '/api/admin/students?page=1&limit=50', { token: adminToken }));
        record(await httpRequest('GET', '/api/admin/metrics', { token: adminToken }));
      } else if (i % 20 === 0) {
        // Teacher viewing assigned students & performance results concurrently
        const tTok = teacherTokens[i % teacherTokens.length];
        record(await httpRequest('GET', '/api/teacher/dashboard', { token: tTok }));
        record(await httpRequest('GET', '/api/teacher/students?page=1&limit=50', { token: tTok }));
        record(await httpRequest('GET', '/api/teacher/results?page=1&limit=50', { token: tTok }));
      } else {
        // Student accessing dashboard, navigating to exams, and checking results
        const sTok = studentTokens[i % studentTokens.length];
        record(await httpRequest('GET', '/api/student/dashboard', { token: sTok }));
        record(await httpRequest('GET', '/api/student/exams', { token: sTok }));
        record(await httpRequest('GET', '/api/student/results', { token: sTok }));
      }
    })
  );

  const wallMs = performance.now() - startWall;
  const cpuAfter = getProcessCpuAndMem(serverPid);
  const health = await httpRequest('GET', '/api/health');
  const metrics = await httpRequest('GET', '/api/admin/metrics', { token: adminToken });

  const cpuSeconds = Math.max(0, (cpuAfter.cpuTicks - cpuBefore.cpuTicks) / 100);
  const cpuPct = wallMs > 0 ? Number(((cpuSeconds / (wallMs / 1000)) * 100).toFixed(1)) : 0;

  return {
    stage: name,
    vus,
    ...summarizeLatencies(latencies, okCount, failCount, wallMs, statusCounts),
    serverCpuPct: cpuPct,
    serverRssMb: cpuAfter.rssMb || health.json?.memoryMb?.rss || 0,
    heapUsedMb: health.json?.memoryMb?.heapUsed || 0,
    eventLoopP95Ms: health.json?.eventLoopLagMs?.p95Ms || 0,
    dbPingMs: health.json?.database?.latencyMs || 0,
    cacheHitRatePct: metrics.json?.cache?.hitRate || 0,
  };
}

async function main() {
  console.log('====================================================================');
  console.log('SUPER SONIC COMPUTERS EDUCATION — 500 CONCURRENT USERS LOAD TEST');
  console.log('====================================================================');

  // Clean previous staging DB so test starts deterministic & never touches data/supersonic.db
  for (const suffix of ['', '-wal', '-shm']) {
    const p = STAGING_DB + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  console.log(`[1/6] Starting isolated staging server on ${BASE_URL} (DB: data/loadtest.db)...`);
  const serverProc = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      DB_PATH: 'data/loadtest.db',
      ADMIN_PASSWORD: 'LoadTestAdmin@2026',
      UV_THREADPOOL_SIZE: '16',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (d) => {
    serverLogs += d.toString();
  });
  serverProc.stderr.on('data', (d) => {
    serverLogs += d.toString();
  });

  const cleanup = () => {
    try {
      serverProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    keepAliveAgent.destroy();
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    cleanup();
    process.exit(1);
  });

  try {
    await waitForServerHealth();
    console.log('[2/6] Seeding 1,000 dedicated staging test accounts (980 students, 20 teachers, 1 admin)...');
    seedStagingLoadTestData(STAGING_DB);

    // Find the staging 500-user exam ID
    const inspectDb = new Database(STAGING_DB, { readonly: true });
    const loadExam = inspectDb
      .prepare(`SELECT id, marks_per_question, negative_marking FROM examinations WHERE title = '500-User Concurrency Verification Exam' LIMIT 1`)
      .get();
    const totalUsers = inspectDb.prepare(`SELECT COUNT(*) as c FROM users`).get().c;
    inspectDb.close();
    console.log(`      Seeded staging DB successfully: ${totalUsers} total users, target Exam #${loadExam.id}.`);

    // Admin login
    const adminLoginRes = await httpRequest('POST', '/api/auth/login', {
      body: { portal: 'admin', identifier: 'admin', password: 'LoadTestAdmin@2026' },
    });
    if (!adminLoginRes.ok) throw new Error('Staging admin login failed: ' + adminLoginRes.rawText);
    const adminToken = adminLoginRes.json.token;

    // Login 20 test teachers
    const teacherTokens = [];
    for (let t = 1; t <= 20; t++) {
      const code = `LOAD-TCH-${String(t).padStart(3, '0')}`;
      const r = await httpRequest('POST', '/api/auth/login', {
        body: { portal: 'teacher', identifier: code, password: 'LoadPass@123' },
      });
      if (r.ok) teacherTokens.push(r.json.token);
    }

    // ==================== TEST A: 500 SIMULTANEOUS LOGINS ====================
    console.log('\n[3/6] Scenario A: 500 Students Logging In Simultaneously (Async scrypt)...');
    const loginLatencies = [];
    const loginStatus = {};
    let loginOk = 0;
    let loginFail = 0;
    const studentTokens = new Array(500);
    const loginCpuStart = getProcessCpuAndMem(serverProc.pid);
    const loginWallStart = performance.now();

    await Promise.all(
      Array.from({ length: 500 }, async (_, idx) => {
        const code = `LOAD-STU-${String(idx + 1).padStart(4, '0')}`;
        const res = await httpRequest('POST', '/api/auth/login', {
          body: { portal: 'student', identifier: code, password: 'LoadPass@123' },
          timeoutMs: 30_000,
        });
        loginLatencies.push(res.durationMs);
        const k = String(res.status || res.error || 'ERR');
        loginStatus[k] = (loginStatus[k] || 0) + 1;
        if (res.ok && res.json?.token) {
          loginOk++;
          studentTokens[idx] = res.json.token;
        } else {
          loginFail++;
        }
      })
    );
    const loginWallMs = performance.now() - loginWallStart;
    const loginCpuEnd = getProcessCpuAndMem(serverProc.pid);
    const loginSummary = summarizeLatencies(loginLatencies, loginOk, loginFail, loginWallMs, loginStatus);
    console.log('      500 Simultaneous Logins:', JSON.stringify({
      ...loginSummary,
      serverRssMb: loginCpuEnd.rssMb,
    }));

    const validStudentTokens = studentTokens.filter(Boolean);
    if (validStudentTokens.length < 500) {
      throw new Error(`Expected 500 student tokens, only got ${validStudentTokens.length}`);
    }

    // ==================== TEST B: PROGRESSIVE RAMP STAGES 50 -> 500 ====================
    console.log('\n[4/6] Running Progressive Concurrency Stages (50, 100, 200, 300, 400, 500 VUs)...');
    const stageResults = [];
    for (const vus of [50, 100, 200, 300, 400, 500]) {
      const result = await runMixedStage({
        name: `Ramp ${vus} VUs`,
        vus,
        studentTokens: validStudentTokens,
        teacherTokens,
        adminToken,
        serverPid: serverProc.pid,
      });
      stageResults.push(result);
      console.log(
        `      [${vus} VUs] Req: ${result.totalRequests} | Success: ${result.successPct}% | RPS: ${result.rps} | Avg: ${result.avgMs}ms | P95: ${result.p95Ms}ms | P99: ${result.p99Ms}ms | RAM: ${result.serverRssMb}MB | EL-P95: ${result.eventLoopP95Ms}ms`
      );
    }

    // ==================== TEST C: 500 CONCURRENT EXAM ATTEMPTS + SAVES + ATOMIC SUBMITS ====================
    console.log('\n[5/6] Scenario C: 500 Students Simultaneously Starting Exam, Saving Answers, Submitting (+50 Duplicate Race Tests) & Checking Results...');

    // C1: 500 Simultaneous Exam Starts
    const startLats = [];
    const startStatus = {};
    let startOk = 0;
    let startFail = 0;
    let answerKeyLeaks = 0;
    const sessions = new Array(500);
    const c1Start = performance.now();

    await Promise.all(
      validStudentTokens.map(async (tok, idx) => {
        const res = await httpRequest('POST', `/api/student/exams/${loadExam.id}/start`, { token: tok });
        startLats.push(res.durationMs);
        const k = String(res.status || res.error || 'ERR');
        startStatus[k] = (startStatus[k] || 0) + 1;
        if (res.ok && res.json?.session) {
          startOk++;
          sessions[idx] = res.json.session;
          if (res.rawText.includes('correctOption') || res.rawText.includes('explanation')) {
            answerKeyLeaks++;
          }
        } else {
          startFail++;
        }
      })
    );
    const c1Summary = summarizeLatencies(startLats, startOk, startFail, performance.now() - c1Start, startStatus);
    console.log(`      500 Exam Starts   -> Success: ${c1Summary.successPct}% | Avg: ${c1Summary.avgMs}ms | P95: ${c1Summary.p95Ms}ms | RPS: ${c1Summary.rps} | Answer-Key Leaks: ${answerKeyLeaks}`);

    // C2: 500 Students Saving Answers Concurrently (3 answer waves = 1,500 concurrent DB writes!)
    const saveLats = [];
    const saveStatus = {};
    let saveOk = 0;
    let saveFail = 0;
    const expectedSelections = new Map(); // studentIdx -> Map<qId, option>
    const options = ['A', 'B', 'C', 'D'];
    const c2Start = performance.now();

    await Promise.all(
      validStudentTokens.map(async (tok, idx) => {
        const sess = sessions[idx];
        if (!sess) return;
        const map = new Map();
        expectedSelections.set(idx, map);

        // Save 3 waves: single save, single save, then batch save of remaining answers
        const qs = sess.questions;
        const opt0 = options[idx % 4];
        const opt1 = options[(idx + 1) % 4];
        map.set(qs[0].questionId, opt0);
        map.set(qs[1].questionId, opt1);

        const r1 = await httpRequest('PUT', `/api/student/exams/${loadExam.id}/answers`, {
          token: tok,
          body: { questionId: qs[0].questionId, selectedOption: opt0, isMarkedForReview: false },
        });
        saveLats.push(r1.durationMs);
        saveStatus[String(r1.status || 'ERR')] = (saveStatus[String(r1.status || 'ERR')] || 0) + 1;
        if (r1.ok) saveOk++; else saveFail++;

        const r2 = await httpRequest('PUT', `/api/student/exams/${loadExam.id}/answers`, {
          token: tok,
          body: { questionId: qs[1].questionId, selectedOption: opt1, isMarkedForReview: true },
        });
        saveLats.push(r2.durationMs);
        saveStatus[String(r2.status || 'ERR')] = (saveStatus[String(r2.status || 'ERR')] || 0) + 1;
        if (r2.ok) saveOk++; else saveFail++;

        const batchRest = qs.slice(2, 8).map((q, j) => {
          const chosen = options[(idx + j + 2) % 4];
          map.set(q.questionId, chosen);
          return { questionId: q.questionId, selectedOption: chosen, isMarkedForReview: false };
        });
        // Leave last 2 questions skipped to test skipped grading too
        const r3 = await httpRequest('PUT', `/api/student/exams/${loadExam.id}/answers`, {
          token: tok,
          body: { answers: batchRest },
        });
        saveLats.push(r3.durationMs);
        saveStatus[String(r3.status || 'ERR')] = (saveStatus[String(r3.status || 'ERR')] || 0) + 1;
        if (r3.ok) saveOk++; else saveFail++;
      })
    );
    const c2Summary = summarizeLatencies(saveLats, saveOk, saveFail, performance.now() - c2Start, saveStatus);
    console.log(`      1,500 Answer Saves-> Success: ${c2Summary.successPct}% | Avg: ${c2Summary.avgMs}ms | P95: ${c2Summary.p95Ms}ms | RPS: ${c2Summary.rps}`);

    // C3: 500 Simultaneous Exam Submissions + 50 Intentional Concurrent Duplicate Submissions
    const submitLats = [];
    const submitStatus = {};
    let submitOk = 0;
    let submitFail = 0;
    const submittedReports = new Array(500);
    const c3Start = performance.now();

    const submitJobs = validStudentTokens.map((tok, idx) => async () => {
      const res = await httpRequest('POST', `/api/student/exams/${loadExam.id}/submit`, {
        token: tok,
        body: { autoSubmitted: false },
      });
      submitLats.push(res.durationMs);
      submitStatus[String(res.status || 'ERR')] = (submitStatus[String(res.status || 'ERR')] || 0) + 1;
      if (res.ok && res.json?.report) {
        submitOk++;
        submittedReports[idx] = res.json.report;
      } else {
        submitFail++;
      }
    });

    // Add 50 duplicate concurrent submit calls targeting the first 50 students AT THE EXACT SAME INSTANT
    const dupJobs = validStudentTokens.slice(0, 50).map((tok) => async () => {
      const res = await httpRequest('POST', `/api/student/exams/${loadExam.id}/submit`, {
        token: tok,
        body: { autoSubmitted: false },
      });
      submitLats.push(res.durationMs);
      submitStatus[String(res.status || 'ERR')] = (submitStatus[String(res.status || 'ERR')] || 0) + 1;
      if (res.ok && res.json?.report) submitOk++;
      else submitFail++;
    });

    await Promise.all([...submitJobs.map((fn) => fn()), ...dupJobs.map((fn) => fn())]);
    const c3Summary = summarizeLatencies(submitLats, submitOk, submitFail, performance.now() - c3Start, submitStatus);
    console.log(`      550 Submits(50dup)-> Success: ${c3Summary.successPct}% | Avg: ${c3Summary.avgMs}ms | P95: ${c3Summary.p95Ms}ms | RPS: ${c3Summary.rps}`);

    // C4: 500 Students Checking Results + 20 Teachers Checking Analytics + Admin Exporting Reports Simultaneously
    const resLats = [];
    const resStatus = {};
    let resOk = 0;
    let resFail = 0;
    const c4Start = performance.now();

    await Promise.all([
      ...validStudentTokens.map(async (tok, idx) => {
        const attemptId = submittedReports[idx]?.attemptId;
        const pathUrl = attemptId ? `/api/student/results/${attemptId}` : '/api/student/results';
        const r = await httpRequest('GET', pathUrl, { token: tok });
        resLats.push(r.durationMs);
        resStatus[String(r.status || 'ERR')] = (resStatus[String(r.status || 'ERR')] || 0) + 1;
        if (r.ok) resOk++; else resFail++;
      }),
      ...teacherTokens.map(async (tTok) => {
        const r = await httpRequest('GET', '/api/teacher/results?page=1&limit=50', { token: tTok });
        resLats.push(r.durationMs);
        resStatus[String(r.status || 'ERR')] = (resStatus[String(r.status || 'ERR')] || 0) + 1;
        if (r.ok) resOk++; else resFail++;
      }),
      // Concurrent Admin full report downloads
      ...Array.from({ length: 5 }, async () => {
        const r = await httpRequest('GET', '/api/admin/results?all=true', { token: adminToken });
        resLats.push(r.durationMs);
        resStatus[String(r.status || 'ERR')] = (resStatus[String(r.status || 'ERR')] || 0) + 1;
        if (r.ok) resOk++; else resFail++;
      }),
    ]);
    const c4Summary = summarizeLatencies(resLats, resOk, resFail, performance.now() - c4Start, resStatus);
    console.log(`      525 Result/Reports-> Success: ${c4Summary.successPct}% | Avg: ${c4Summary.avgMs}ms | P95: ${c4Summary.p95Ms}ms | RPS: ${c4Summary.rps}`);

    // ==================== DATABASE INTEGRITY VERIFICATION ====================
    const verifyDb = new Database(STAGING_DB, { readonly: true });
    const integrity = verifyDb.pragma('integrity_check', { simple: true });
    const resultCount = verifyDb
      .prepare(`SELECT COUNT(*) as c FROM results WHERE examination_id = ?`)
      .get(loadExam.id).c;
    const distinctStudents = verifyDb
      .prepare(`SELECT COUNT(DISTINCT student_id) as c FROM results WHERE examination_id = ?`)
      .get(loadExam.id).c;
    const answerRowCount = verifyDb
      .prepare(
        `SELECT COUNT(*) as c FROM student_answers sa
         JOIN student_examinations se ON se.id = sa.student_examination_id
         WHERE se.examination_id = ?`
      )
      .get(loadExam.id).c;

    // Independently verify every single one of the 500 students' marks & skipped counts!
    const correctMap = new Map(
      verifyDb
        .prepare(
          `SELECT eq.question_id, q.correct_option
           FROM examination_questions eq JOIN questions q ON q.id = eq.question_id
           WHERE eq.examination_id = ?`
        )
        .all(loadExam.id)
        .map((r) => [r.question_id, r.correct_option])
    );

    let gradingMismatches = 0;
    for (let idx = 0; idx < 500; idx++) {
      const report = submittedReports[idx];
      const expectedMap = expectedSelections.get(idx);
      if (!report || !expectedMap) {
        gradingMismatches++;
        continue;
      }
      let expCorrect = 0;
      let expIncorrect = 0;
      let expSkipped = 0;
      for (const [qId, corr] of correctMap.entries()) {
        const sel = expectedMap.get(qId) || null;
        if (!sel) expSkipped++;
        else if (sel === corr) expCorrect++;
        else expIncorrect++;
      }
      const expMarks = Math.max(
        0,
        Number((expCorrect * loadExam.marks_per_question - expIncorrect * loadExam.negative_marking).toFixed(2))
      );
      if (
        report.correctCount !== expCorrect ||
        report.incorrectCount !== expIncorrect ||
        report.skippedCount !== expSkipped ||
        Math.abs(report.marksObtained - expMarks) > 0.01
      ) {
        gradingMismatches++;
      }
    }
    verifyDb.close();

    console.log(
      `      DB INTEGRITY CHECK-> PRAGMA=${integrity} | Results=${resultCount}/500 (Distinct=${distinctStudents}) | Answers=${answerRowCount}/5000 | Grading Mismatches=${gradingMismatches}`
    );

    // ==================== TEST D: SUSTAINED 500-VU STRESS TEST ====================
    console.log(`\n[6/6] Running Sustained 500-VU Stress Test (${SUSTAINED_SECONDS}s continuous) + Instant 0→500 Spike Test...`);
    const sustainLats = [];
    const sustainStatus = {};
    let sustainOk = 0;
    let sustainFail = 0;
    const sustainEnd = Date.now() + SUSTAINED_SECONDS * 1000;
    const sustainCpuStart = getProcessCpuAndMem(serverProc.pid);
    const sustainWallStart = performance.now();
    const memSamples = [];

    const sampler = setInterval(async () => {
      const h = await httpRequest('GET', '/api/health', { timeoutMs: 3000 });
      if (h.ok && h.json) {
        memSamples.push({
          tSec: Math.round((performance.now() - sustainWallStart) / 1000),
          rssMb: h.json.memoryMb.rss,
          heapMb: h.json.memoryMb.heapUsed,
          elP95Ms: h.json.eventLoopLagMs.p95Ms,
        });
      }
    }, 10_000);

    await Promise.all(
      Array.from({ length: 500 }, async (_, i) => {
        // Stagger initial tick slightly across 500ms so sustained VUs emulate realistic continuous active sessions
        await new Promise((r) => setTimeout(r, (i * 17) % 500));
        let iter = 0;
        while (Date.now() < sustainEnd) {
          let res;
          if (i === 0) {
            res = await httpRequest('GET', iter % 2 === 0 ? '/api/admin/dashboard' : '/api/admin/results?page=1&limit=50', { token: adminToken });
          } else if (i % 25 === 0) {
            const tTok = teacherTokens[i % teacherTokens.length];
            res = await httpRequest('GET', iter % 2 === 0 ? '/api/teacher/dashboard' : '/api/teacher/students?page=1&limit=50', { token: tTok });
          } else {
            const sTok = validStudentTokens[i % validStudentTokens.length];
            const paths = ['/api/student/dashboard', '/api/student/exams', '/api/student/results'];
            res = await httpRequest('GET', paths[iter % paths.length], { token: sTok });
          }
          sustainLats.push(res.durationMs);
          const k = String(res.status || res.error || 'ERR');
          sustainStatus[k] = (sustainStatus[k] || 0) + 1;
          if (res.ok) sustainOk++; else sustainFail++;
          iter++;
          // Realistic user think time between page navigations (~800ms–1200ms) -> ~450-550 RPS sustained
          await new Promise((r) => setTimeout(r, 800 + ((i + iter) % 400)));
        }
      })
    );
    clearInterval(sampler);

    const sustainWallMs = performance.now() - sustainWallStart;
    const sustainCpuEnd = getProcessCpuAndMem(serverProc.pid);
    const sustainCpuSec = Math.max(0, (sustainCpuEnd.cpuTicks - sustainCpuStart.cpuTicks) / 100);
    const sustainCpuPct = Number(((sustainCpuSec / (sustainWallMs / 1000)) * 100).toFixed(1));
    const sustainSummary = {
      ...summarizeLatencies(sustainLats, sustainOk, sustainFail, sustainWallMs, sustainStatus),
      serverCpuPct: sustainCpuPct,
      serverRssMb: sustainCpuEnd.rssMb,
      memSamples,
    };
    console.log(
      `      Sustained 500 VUs (${SUSTAINED_SECONDS}s) -> Req: ${sustainSummary.totalRequests} | Success: ${sustainSummary.successPct}% | RPS: ${sustainSummary.rps} | Avg: ${sustainSummary.avgMs}ms | P95: ${sustainSummary.p95Ms}ms | P99: ${sustainSummary.p99Ms}ms | CPU: ${sustainSummary.serverCpuPct}% | RAM: ${sustainSummary.serverRssMb}MB`
    );

    // ==================== TEST E: INSTANT 0 -> 500 SPIKE TEST ====================
    // Pause 2s to simulate idle traffic before sudden spike
    await new Promise((r) => setTimeout(r, 2000));
    const spikeResult = await runMixedStage({
      name: 'Instant Spike 0→500 VUs',
      vus: 500,
      studentTokens: validStudentTokens,
      teacherTokens,
      adminToken,
      serverPid: serverProc.pid,
    });
    console.log(
      `      Spike 0→500 VUs   -> Req: ${spikeResult.totalRequests} | Success: ${spikeResult.successPct}% | RPS: ${spikeResult.rps} | Avg: ${spikeResult.avgMs}ms | P95: ${spikeResult.p95Ms}ms | P99: ${spikeResult.p99Ms}ms | RAM: ${spikeResult.serverRssMb}MB`
    );

    const finalMetrics = await httpRequest('GET', '/api/admin/metrics', { token: adminToken });

    const report = {
      timestamp: new Date().toISOString(),
      environment: {
        nodeVersion: process.version,
        stagingDb: 'data/loadtest.db (isolated; production untouched)',
        seededTotalUsers: totalUsers,
        sustainedSecondsExecuted: SUSTAINED_SECONDS,
      },
      simultaneous500Logins: loginSummary,
      rampStages: stageResults,
      examConcurrency500: {
        starts500: c1Summary,
        answerSaves1500: c2Summary,
        submissions550With50Duplicates: c3Summary,
        resultsAndReports525: c4Summary,
        integrityAudit: {
          sqliteIntegrityCheck: integrity,
          answerKeyLeaks,
          expectedResults: 500,
          actualResults: resultCount,
          distinctStudentsWithResult: distinctStudents,
          expectedAnswerRows: 5000,
          actualAnswerRows: answerRowCount,
          gradingMismatches,
        },
      },
      sustained500VUs: sustainSummary,
      spike0To500VUs: spikeResult,
      finalServerMetrics: finalMetrics.json,
    };

    const reportPath = path.resolve(process.cwd(), 'data/loadtest-report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log('\n====================================================================');
    console.log(`Full JSON report saved to ${reportPath}`);
    console.log('====================================================================');
  } finally {
    cleanup();
    // Clean up temporary staging DB files after saving JSON report
    setTimeout(() => {
      for (const suffix of ['', '-wal', '-shm']) {
        const p = STAGING_DB + suffix;
        if (fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch {}
        }
      }
    }, 300);
  }
}

main().catch((err) => {
  console.error('\nLOAD TEST FAILED:', err);
  process.exit(1);
});
