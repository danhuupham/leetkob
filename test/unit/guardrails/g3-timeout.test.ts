import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { checkSubmissionConstraints } from '../../../dist/checker/pipeline.js';

const STATEMENT = 'Sort the array using merge sort without std::sort.';
const CONSTRAINTS = [
  { id: 'C1', text: 'Do not call `std::sort`.', deduction: 3 },
  { id: 'C2', text: 'Sort using a genuine merge sort algorithm.', deduction: 4 },
  { id: 'C3', text: 'Avoid O(n^2) passes.', deduction: 2 },
];
const CPP_CODE = [
  '#include <iostream>',
  'void solve(int* a, int n) {',
  '  for (int i = 0; i < n; ++i) a[i] = i;',
  '}',
  'int main() { return 0; }',
].join('\n');

test('(a) G3 converts transport TimeoutError / AbortError rejection into unsure (model-timeout)', async () => {
  /** @type {Array<{ status: string }>} */
  const logs: any[] = [];
  const res = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: [CONSTRAINTS[1]],
    code: CPP_CODE,
    modelConfig: { modelTimeoutMs: 500 },
    llmTransport: async () =>
      new Promise((_, rej) => {
        const timer = setTimeout(() => {
          rej(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
        }, 30);
        timer.unref?.();
      }),
    callLogWriter: (entry) => {
      logs.push(entry);
    },
  });

  assert.equal(res.length, 1);
  assert.equal(res[0].verdict, 'unsure');
  assert.equal(res[0].unsureReason, 'model-timeout');
  assert.deepEqual(res[0].evidence, []);
  assert.equal(logs[0].status, 'timeout');

  /** @type {Array<{ status: string }>} */
  const causeLogs: any[] = [];
  const causeRes = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: [CONSTRAINTS[1]],
    code: CPP_CODE,
    modelConfig: { modelTimeoutMs: 500 },
    llmTransport: async () => {
      const causeErr = /** @type {Error & { code: string, cause?: unknown }} */ Object.assign(
        new Error('connect timeout'),
        { code: 'ETIMEDOUT' },
      );
      const fetchErr = new TypeError('fetch failed', { cause: causeErr });
      causeErr.cause = fetchErr;
      throw fetchErr;
    },
    callLogWriter: (entry) => {
      causeLogs.push(entry);
    },
  });

  assert.equal(causeRes.length, 1);
  assert.equal(causeRes[0].verdict, 'unsure');
  assert.equal(causeRes[0].unsureReason, 'model-timeout');
  assert.deepEqual(causeRes[0].evidence, []);
  assert.equal(causeLogs[0].status, 'timeout');
});

test('(b) G3 aborts signal at modelTimeoutMs when fake transport listens to AbortSignal', async () => {
  /** @type {Array<{ status: string }>} */
  const logs: any[] = [];
  let sawAbort = false;
  const t0 = performance.now();

  const res = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: [CONSTRAINTS[1]],
    code: CPP_CODE,
    modelConfig: { modelTimeoutMs: 25 },
    llmTransport: async ({ signal }) =>
      new Promise((resolve, reject) => {
        const slow = setTimeout(() => {
          resolve({
            rawText: JSON.stringify({
              results: [{ constraint: 'C2', verdict: 'pass', evidence: [] }],
            }),
          });
        }, 250);
        slow.unref?.();
        signal.addEventListener(
          'abort',
          () => {
            sawAbort = true;
            clearTimeout(slow);
            reject(Object.assign(new Error('aborted by signal'), { name: 'AbortError' }));
          },
          { once: true },
        );
      }),
    callLogWriter: (entry) => {
      logs.push(entry);
    },
  });

  const elapsed = performance.now() - t0;
  assert.equal(sawAbort, true);
  assert.ok(elapsed < 200, `Expected fast abort under 200ms, took ${elapsed}ms`);
  assert.equal(res[0].verdict, 'unsure');
  assert.equal(res[0].unsureReason, 'model-timeout');
  assert.equal(logs[0].status, 'timeout');
});

test('(c) G3 forcibly cuts off a hung fake promise that ignores AbortSignal while preserving hard-rule verdicts', async () => {
  /** @type {Array<{ status: string, constraintCodes: string[] }>} */
  const logs: any[] = [];
  const t0 = performance.now();

  const res = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: CONSTRAINTS,
    code: CPP_CODE,
    modelConfig: { modelTimeoutMs: 25 },
    llmTransport: async () =>
      new Promise((resolve) => {
        const timer = setTimeout(() => {
          resolve({
            rawText: JSON.stringify({
              results: [
                { constraint: 'C2', verdict: 'pass', evidence: [] },
                { constraint: 'C3', verdict: 'pass', evidence: [] },
              ],
            }),
          });
        }, 250);
        timer.unref?.();
      }),
    callLogWriter: (entry) => {
      logs.push(entry);
    },
  });

  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 200, `Expected Promise.race cutoff under 200ms, took ${elapsed}ms`);
  assert.equal(res.length, 3);
  assert.equal(res[0].constraintCode, 'C1');
  assert.equal(res[0].source, 'hard_rule');
  assert.equal(res[0].verdict, 'pass');
  assert.equal(res[1].constraintCode, 'C2');
  assert.equal(res[1].verdict, 'unsure');
  assert.equal(res[1].unsureReason, 'model-timeout');
  assert.equal(res[2].constraintCode, 'C3');
  assert.equal(res[2].verdict, 'unsure');
  assert.equal(res[2].unsureReason, 'model-timeout');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'timeout');
  assert.deepEqual(logs[0].constraintCodes, ['C2', 'C3']);
});
