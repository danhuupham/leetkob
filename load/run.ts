// Standalone 80-student concurrent load test client for LeeTKOB (zero repo dependencies).
// Runs in Docker via: node --experimental-strip-types run.ts
import { randomUUID } from 'node:crypto';

const BASE_URL = (
  process.env.BASE_URL ||
  process.env.TARGET_URL ||
  'http://localhost:3007'
).replace(/\/+$/, '');
const CLASS_ID = Math.max(1, Number(process.env.CLASS_ID || '2'));
const EXPLICIT_LAB_ID = process.env.LAB_ID ? Number(process.env.LAB_ID) : 0;
const STUDENTS = Math.max(1, Number(process.env.STUDENTS || '80'));
const DISPATCH_WAVES = Math.max(1, Math.min(STUDENTS, Number(process.env.DISPATCH_WAVES || '4')));
const DISPATCH_WAVE_GAP_MS = Math.max(0, Number(process.env.DISPATCH_WAVE_GAP_MS || '1500'));
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'leetkob123';
const STUDENT_PASS = process.env.LOAD_STUDENT_PASS || 'loadtest-pass1';
const POLL_TIMEOUT_MS = Math.max(5000, Number(process.env.POLL_TIMEOUT_MS || '840000'));
const POLL_INTERVAL_MS = Math.max(250, Number(process.env.POLL_INTERVAL_MS || '1500'));
const MAX_SUBMIT_RETRIES = 6;

const MERGE_SORT_CPP = `#include <iostream>
#include <vector>

void mergeRanges(std::vector<int>& a, int l, int m, int r, std::vector<int>& tmp) {
  int i = l, j = m, k = l;
  while (i < m && j < r) {
    if (a[i] <= a[j]) tmp[k++] = a[i++];
    else tmp[k++] = a[j++];
  }
  while (i < m) tmp[k++] = a[i++];
  while (j < r) tmp[k++] = a[j++];
  for (int p = l; p < r; ++p) a[p] = tmp[p];
}

void mergeSort(std::vector<int>& a, int l, int r, std::vector<int>& tmp) {
  if (r - l <= 1) return;
  int m = l + (r - l) / 2;
  mergeSort(a, l, m, tmp);
  mergeSort(a, m, r, tmp);
  mergeRanges(a, l, m, r, tmp);
}

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  int n = 0;
  if (!(std::cin >> n)) return 0;
  std::vector<int> a(n), tmp(n);
  for (int i = 0; i < n; ++i) std::cin >> a[i];
  mergeSort(a, 0, n, tmp);
  for (int i = 0; i < n; ++i) {
    if (i > 0) std::cout << ' ';
    std::cout << a[i];
  }
  std::cout << '\\n';
  return 0;
}
`;

const STD_SORT_CPP = `#include <algorithm>
#include <iostream>
#include <vector>

int main() {
  int n = 0;
  if (!(std::cin >> n)) return 0;
  std::vector<int> a(n);
  for (int i = 0; i < n; ++i) std::cin >> a[i];
  std::sort(a.begin(), a.end());
  for (int i = 0; i < n; ++i) {
    if (i > 0) std::cout << ' ';
    std::cout << a[i];
  }
  std::cout << '\\n';
  return 0;
}
`;

const BUBBLE_SORT_CPP = `#include <iostream>
#include <utility>
#include <vector>

int main() {
  int n = 0;
  if (!(std::cin >> n)) return 0;
  std::vector<int> a(n);
  for (int i = 0; i < n; ++i) std::cin >> a[i];
  for (int i = 0; i < n; ++i) {
    for (int j = 0; j + 1 < n - i; ++j) {
      if (a[j] > a[j + 1]) std::swap(a[j], a[j + 1]);
    }
  }
  for (int i = 0; i < n; ++i) {
    if (i > 0) std::cout << ' ';
    std::cout << a[i];
  }
  std::cout << '\\n';
  return 0;
}
`;

interface RequestResult {
  status: number;
  body: Record<string, unknown>;
  retryAfterSec: number;
}

interface DispatchedSubmission {
  studentIndex: number;
  token: string;
  submissionId: number;
  submittedAtMs: number;
  settled: boolean;
  finalDone: boolean;
  judgeTimeMs: number | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatUtcFuture(hoursFromNow: number): string {
  const d = new Date(Date.now() + hoursFromNow * 3_600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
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

  const res = await fetch(`${BASE_URL}${path}`, {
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
  const rawRetryAfter = Number(res.headers.get('retry-after') || '0');
  return {
    status: res.status,
    body: parsed,
    retryAfterSec: Number.isFinite(rawRetryAfter) && rawRetryAfter > 0 ? rawRetryAfter : 0,
  };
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
  const tokens = Array.from<string>({ length: STUDENTS });
  let cursor = 0;

  async function slot(): Promise<void> {
    while (cursor < STUDENTS) {
      const idx = cursor;
      cursor += 1;
      const username = `load_stu_${String(idx + 1).padStart(2, '0')}`;
      const enroll = await httpJson(`/api/classes/${CLASS_ID}/members`, 'POST', adminToken, {
        username,
        email: `${username}@loadtest.local`,
        role: 'student',
        password: STUDENT_PASS,
      });
      if (enroll.status !== 201 && enroll.status !== 200) {
        throw new Error(`Failed to provision ${username}: HTTP ${enroll.status}`);
      }
      tokens[idx] = await signIn(username, STUDENT_PASS);
    }
  }

  await Promise.all(Array.from({ length: Math.min(8, STUDENTS) }, () => slot()));
  return tokens;
}

async function resolveLabId(adminToken: string, runId: string): Promise<number> {
  if (EXPLICIT_LAB_ID > 0) {
    return EXPLICIT_LAB_ID;
  }
  const created = await httpJson(`/api/classes/${CLASS_ID}/labs`, 'POST', adminToken, {
    title: `Load Test Merge Sort (${runId.slice(0, 8)})`,
    statement:
      '# Merge Sort Load Test\nRead integer `n` followed by `n` integers and print them sorted in non-decreasing order using merge sort.',
    deadlineAt: formatUtcFuture(24),
    cpuLimitSec: 1,
    memoryLimitMb: 256,
    tests: [
      { input: '5\n5 1 4 2 3\n', expectedOutput: '1 2 3 4 5\n' },
      { input: '1\n42\n', expectedOutput: '42\n' },
      { input: '6\n-3 0 9 -3 2 1\n', expectedOutput: '-3 -3 0 1 2 9\n' },
    ],
    constraints: [
      { code: 'C1', text: 'Do not use `std::sort`', deduction: 3 },
      {
        code: 'C2',
        text: 'Implement merge sort (divide and conquer), not an O(N^2) sorting algorithm.',
        deduction: 4,
      },
    ],
  });
  if (created.status !== 201 || typeof created.body.id !== 'number') {
    throw new Error(`Failed to create load-test lab in class ${CLASS_ID}: HTTP ${created.status}`);
  }
  return created.body.id;
}

function pickSolutionCode(studentIndex: number): string {
  if (studentIndex % 20 === 18) return STD_SORT_CPP;
  if (studentIndex % 20 === 19) return BUBBLE_SORT_CPP;
  return MERGE_SORT_CPP;
}

async function main(): Promise<void> {
  const runId = randomUUID();
  const versionRes = await httpJson('/api/version', 'GET');
  const serverCommit =
    typeof versionRes.body.commit === 'string' ? versionRes.body.commit : 'unknown';

  const adminToken = await signIn(ADMIN_USERNAME, ADMIN_PASSWORD);
  const labId = await resolveLabId(adminToken, runId);
  const studentTokens = await provisionStudents(adminToken);

  const failedByStatus: Record<string, number> = {};
  const submitLatencies: number[] = [];
  const dispatched: DispatchedSubmission[] = [];
  const seenIds = new Set<number>();
  let clientDuplicates = 0;
  let retried429 = 0;
  let server5xx = 0;

  const bumpFailure = (key: string) => {
    failedByStatus[key] = (failedByStatus[key] ?? 0) + 1;
  };

  async function submitOne(idx: number): Promise<void> {
    const token = studentTokens[idx];
    const idemKey = `load-${runId}-s${idx + 1}`;
    const code = pickSolutionCode(idx);
    const t0 = performance.now();

    for (let attempt = 0; attempt <= MAX_SUBMIT_RETRIES; attempt += 1) {
      let res: RequestResult;
      try {
        res = await httpJson(
          `/api/labs/${labId}/submissions`,
          'POST',
          token,
          { code },
          { 'idempotency-key': idemKey },
        );
      } catch {
        if (attempt < MAX_SUBMIT_RETRIES) {
          await sleep(200 * (attempt + 1) + Math.floor(Math.random() * 200));
          continue;
        }
        bumpFailure('network_error');
        return;
      }

      if (res.status === 429 && attempt < MAX_SUBMIT_RETRIES) {
        retried429 += 1;
        const waitMs =
          Math.max(res.retryAfterSec * 1000, 300 * (attempt + 1)) + Math.floor(Math.random() * 250);
        await sleep(waitMs);
        continue;
      }

      const submitMs = performance.now() - t0;
      submitLatencies.push(submitMs);

      if (res.status === 202 && typeof res.body.id === 'number') {
        const subId = res.body.id;
        if (seenIds.has(subId)) {
          clientDuplicates += 1;
        } else {
          seenIds.add(subId);
        }
        dispatched.push({
          studentIndex: idx,
          token,
          submissionId: subId,
          submittedAtMs: t0,
          settled: false,
          finalDone: false,
          judgeTimeMs: null,
        });
        return;
      }

      if (res.status >= 500) server5xx += 1;
      bumpFailure(`HTTP_${res.status}`);
      return;
    }
  }

  // Phase 1: Dispatch ALL 80 submissions from 80 distinct student accounts within 10 seconds.
  const startedAt = new Date().toISOString();
  const dispatchStartMs = performance.now();
  const waveSize = Math.ceil(STUDENTS / DISPATCH_WAVES);
  const allSubmitPromises: Array<Promise<void>> = [];

  for (let w = 0; w < DISPATCH_WAVES; w += 1) {
    const startIdx = w * waveSize;
    const endIdx = Math.min(STUDENTS, startIdx + waveSize);
    for (let idx = startIdx; idx < endIdx; idx += 1) {
      allSubmitPromises.push(submitOne(idx));
    }
    if (w + 1 < DISPATCH_WAVES && DISPATCH_WAVE_GAP_MS > 0) {
      await sleep(DISPATCH_WAVE_GAP_MS);
    }
  }
  await Promise.all(allSubmitPromises);
  const dispatchDurationSec =
    Math.round(((performance.now() - dispatchStartMs) / 1000) * 100) / 100;

  // Phase 2: Poll all accepted submissions until every job reaches a final judge result.
  const pollDeadlineMs = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < pollDeadlineMs) {
    const pending = dispatched.filter((d) => !d.settled);
    if (pending.length === 0) break;

    let pollCursor = 0;
    async function pollSlot(): Promise<void> {
      while (pollCursor < pending.length) {
        const item = pending[pollCursor];
        pollCursor += 1;
        try {
          const res = await httpJson(`/api/submissions/${item.submissionId}`, 'GET', item.token);
          if (res.status >= 500) server5xx += 1;
          if (
            res.status === 200 &&
            (res.body.judgeStatus === 'done' || res.body.jobStatus === 'failed')
          ) {
            item.settled = true;
            item.finalDone = res.body.judgeStatus === 'done';
            item.judgeTimeMs = performance.now() - item.submittedAtMs;
            if (!item.finalDone) {
              bumpFailure('job_failed');
            }
          }
        } catch {
          // Transient poll error; retry on next tick.
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(16, pending.length) }, () => pollSlot()));
    if (dispatched.some((d) => !d.settled)) {
      await sleep(POLL_INTERVAL_MS);
    }
  }

  for (const d of dispatched) {
    if (!d.settled) {
      bumpFailure('poll_timeout');
    }
  }

  const queueDrainSec = Math.round(((performance.now() - dispatchStartMs) / 1000) * 100) / 100;
  const judgeTimesMs = dispatched
    .map((d) => d.judgeTimeMs)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  submitLatencies.sort((a, b) => a - b);

  // Phase 3: Fetch server-verified model calls, cost, and duplicate count for this lab.
  let serverTelemetry: Record<string, unknown> = {};
  try {
    const tel = await httpJson(`/api/ops/labs/${labId}/telemetry`, 'GET', adminToken);
    if (tel.status === 200) {
      serverTelemetry = tel.body;
    }
  } catch {
    // Keep partial report if telemetry endpoint is unavailable.
  }

  const accepted = dispatched.length;
  const reachedFinalJudgeResult = dispatched.filter((d) => d.finalDone).length;
  const failed = STUDENTS - reachedFinalJudgeResult;
  const serverDuplicates =
    typeof serverTelemetry.duplicateSubmissions === 'number'
      ? serverTelemetry.duplicateSubmissions
      : 0;
  const createdTwice = Math.max(clientDuplicates, serverDuplicates);

  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    serverCommit,
    classId: CLASS_ID,
    labId,
    students: STUDENTS,
    dispatchDurationSec,
    accepted,
    reachedFinalJudgeResult,
    failed,
    failedByStatus,
    retried429,
    server5xx,
    createdTwice,
    submitLatencyMs: {
      p50: percentile(submitLatencies, 50),
      p95: percentile(submitLatencies, 95),
      p99: percentile(submitLatencies, 99),
    },
    judgeTimeMs: {
      p50: percentile(judgeTimesMs, 50),
      p95: percentile(judgeTimesMs, 95),
      p99: percentile(judgeTimesMs, 99),
    },
    queueDrainSec,
    submissionsReachedModel:
      typeof serverTelemetry.submissionsReachedModel === 'number'
        ? serverTelemetry.submissionsReachedModel
        : 0,
    modelCalls: typeof serverTelemetry.modelCalls === 'number' ? serverTelemetry.modelCalls : 0,
    modelCallsOk:
      typeof serverTelemetry.modelCallsOk === 'number' ? serverTelemetry.modelCallsOk : 0,
    modelCallsError:
      typeof serverTelemetry.modelCallsError === 'number' ? serverTelemetry.modelCallsError : 0,
    modelCallsTimeout:
      typeof serverTelemetry.modelCallsTimeout === 'number' ? serverTelemetry.modelCallsTimeout : 0,
    modelCallsCostCapped:
      typeof serverTelemetry.modelCallsCostCapped === 'number'
        ? serverTelemetry.modelCallsCostCapped
        : 0,
    modelCostUsd:
      typeof serverTelemetry.modelCostUsd === 'number' ? serverTelemetry.modelCostUsd : 0,
    costCapUsd: typeof serverTelemetry.costCapUsd === 'number' ? serverTelemetry.costCapUsd : 0.5,
  };

  console.log(JSON.stringify(report, null, 2));
  if (reachedFinalJudgeResult !== STUDENTS || createdTwice > 0 || server5xx > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
