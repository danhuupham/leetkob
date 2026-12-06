// Standalone 80-student load test client for LeeTKOB (zero repo dependencies).
// Runs in Docker via: node --experimental-strip-types run.ts
import { randomUUID } from 'node:crypto';

const TARGET_URL = (process.env.TARGET_URL || 'http://localhost:3007').replace(/\/+$/, '');
const LAB_ID = Number(process.env.LAB_ID || '3');
const CLASS_ID = Number(process.env.CLASS_ID || '2');
const STUDENTS = Math.max(1, Number(process.env.STUDENTS || '80'));
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY || '20'));
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'leetkob123';
const STUDENT_PASS = process.env.LOAD_STUDENT_PASS || 'loadtest-pass1';
const POLL_TIMEOUT_MS = Math.max(1000, Number(process.env.POLL_TIMEOUT_MS || '60000'));

const SAMPLE_CPP = `#include <iostream>
int main() {
  long long n = 0;
  if (std::cin >> n) std::cout << n << "\\n";
  return 0;
}
`;

interface RequestResult {
  status: number;
  body: Record<string, unknown>;
}

async function httpJson(
  path: string,
  method = 'GET',
  token?: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<RequestResult> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(`${TARGET_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }
  return { status: res.status, body: parsed };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

async function signIn(identifier: string, password: string): Promise<string> {
  const login = await httpJson('/api/auth/login', 'POST', undefined, { identifier, password });
  if (login.status !== 200 || typeof login.body.token !== 'string') {
    throw new Error(`Sign-in failed for ${identifier}: HTTP ${login.status}`);
  }
  return login.body.token;
}

async function provisionStudents(adminToken: string): Promise<string[]> {
  const tokens: string[] = [];
  for (let i = 1; i <= STUDENTS; i += 1) {
    const username = `load_stu_${i}`;
    await httpJson(`/api/classes/${CLASS_ID}/members`, 'POST', adminToken, {
      username,
      email: `${username}@loadtest.local`,
      role: 'student',
      password: STUDENT_PASS,
    });
    tokens.push(await signIn(username, STUDENT_PASS));
  }
  return tokens;
}

async function waitUntilJudged(token: string, submissionId: number): Promise<boolean> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const res = await httpJson(`/api/submissions/${submissionId}`, 'GET', token);
    if (
      res.status === 200 &&
      (res.body.judgeStatus === 'done' || res.body.jobStatus === 'failed')
    ) {
      return res.body.judgeStatus === 'done';
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function main(): Promise<void> {
  const adminToken = await signIn(ADMIN_USERNAME, ADMIN_PASSWORD);
  const studentTokens = await provisionStudents(adminToken);

  const submitLatencies: number[] = [];
  const e2eLatencies: number[] = [];
  let succeeded = 0;
  let failed = 0;
  let cursor = 0;

  async function workerSlot(): Promise<void> {
    while (cursor < studentTokens.length) {
      const idx = cursor;
      cursor += 1;
      const token = studentTokens[idx];
      const t0 = performance.now();
      const sub = await httpJson(
        `/api/labs/${LAB_ID}/submissions`,
        'POST',
        token,
        { code: SAMPLE_CPP },
        { 'idempotency-key': randomUUID() },
      );
      const submitMs = performance.now() - t0;
      submitLatencies.push(submitMs);

      if (sub.status !== 202 || typeof sub.body.id !== 'number') {
        failed += 1;
        continue;
      }

      const settled = await waitUntilJudged(token, sub.body.id);
      const totalMs = performance.now() - t0;
      e2eLatencies.push(totalMs);
      if (settled) succeeded += 1;
      else failed += 1;
    }
  }

  const startedAt = new Date().toISOString();
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, studentTokens.length) }, () => workerSlot()),
  );

  submitLatencies.sort((a, b) => a - b);
  e2eLatencies.sort((a, b) => a - b);
  const total = succeeded + failed;

  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    targetUrl: TARGET_URL,
    labId: LAB_ID,
    students: STUDENTS,
    concurrency: CONCURRENCY,
    total,
    succeeded,
    failed,
    errorRate: total > 0 ? Math.round((failed / total) * 10_000) / 10_000 : 0,
    submitLatencyMs: {
      p50: percentile(submitLatencies, 50),
      p95: percentile(submitLatencies, 95),
      p99: percentile(submitLatencies, 99),
    },
    e2eJudgeMs: {
      p50: percentile(e2eLatencies, 50),
      p95: percentile(e2eLatencies, 95),
      p99: percentile(e2eLatencies, 99),
    },
  };

  console.log(JSON.stringify(report, null, 2));
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
