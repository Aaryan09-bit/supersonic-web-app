/**
 * k6 Load Testing Script for Super Sonic Computers Education
 *
 * Run against a staging environment (NEVER production):
 *   k6 run -e BASE_URL=http://127.0.0.1:3100 scripts/load-test.k6.js
 *
 * Includes progressive ramp (50 -> 100 -> 200 -> 300 -> 400 -> 500 VUs),
 * full 30-minute sustained stress stage at 500 VUs, and an instant 0 -> 500 VU spike stage.
 */

import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3100';
const STUDENT_PASSWORD = __ENV.LOAD_PASS || 'LoadPass@123';

export const options = {
  scenarios: {
    ramp_and_sustained_30m: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: 50 },
        { duration: '1m', target: 100 },
        { duration: '1m', target: 200 },
        { duration: '1m', target: 300 },
        { duration: '1m', target: 400 },
        { duration: '1m', target: 500 },
        { duration: '30m', target: 500 }, // Full 30-minute sustained stress test
        { duration: '30s', target: 0 },
      ],
    },
    spike_to_500: {
      executor: 'ramping-vus',
      startTime: '37m',
      startVUs: 0,
      stages: [
        { duration: '5s', target: 500 },
        { duration: '1m', target: 500 },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'], // >= 99% success rate
    'http_req_duration{endpoint:dashboard}': ['p(95)<500'],
    'http_req_duration{endpoint:exams}': ['p(95)<500'],
    'http_req_duration{endpoint:results}': ['p(95)<500'],
  },
};

export default function () {
  const vuIndex = ((__VU - 1) % 500) + 1;
  const studentCode = `LOAD-STU-${String(vuIndex).padStart(4, '0')}`;

  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({
      portal: 'student',
      identifier: studentCode,
      password: STUDENT_PASSWORD,
    }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { endpoint: 'login' },
    }
  );

  check(loginRes, { 'login 200': (r) => r.status === 200 });
  const token = loginRes.json('token');
  if (!token) return;

  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const dashRes = http.get(`${BASE_URL}/api/student/dashboard`, {
    headers: authHeaders,
    tags: { endpoint: 'dashboard' },
  });
  check(dashRes, { 'dashboard 200': (r) => r.status === 200 });

  sleep(0.5);

  const examsRes = http.get(`${BASE_URL}/api/student/exams`, {
    headers: authHeaders,
    tags: { endpoint: 'exams' },
  });
  check(examsRes, { 'exams 200': (r) => r.status === 200 });

  sleep(0.5);

  const resultsRes = http.get(`${BASE_URL}/api/student/results`, {
    headers: authHeaders,
    tags: { endpoint: 'results' },
  });
  check(resultsRes, { 'results 200': (r) => r.status === 200 });

  sleep(1);
}
