import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkProblemBatchConstraints,
  checkSubmissionConstraints,
} from '../../../dist/checker/pipeline.js';
import { open } from '../../../dist/db.js';
import { createApp } from '../../../dist/app.js';
import { processNextJob } from '../../../dist/worker.js';
import { createWorkerConstraintChecker } from '../../../dist/cli/worker.js';

const STATEMENT = 'Sort the array using merge sort without std::sort.';
const CONSTRAINTS = [
  { id: 'C1', text: 'Do not call `std::sort`.', deduction: 3 },
  { id: 'C2', text: 'Sort using a genuine merge sort algorithm.', deduction: 4 },
  { id: 'C3', text: 'Avoid bubble or insertion passes.', deduction: 2 },
];
const CPP_CODE = [
  '#include <iostream>',
  'void solve(int* a, int n) {',
  '  for (int i = 0; i < n; ++i) a[i] = i;',
  '}',
  'int main() { return 0; }',
].join('\n');

test('(a) G4 skips llmTransport and returns cost-cap-exceeded when labCostSpentUsd reaches or exceeds cap', async () => {
  for (const labCostSpentUsd of [0.5, 0.55]) {
    let llmCalls = 0;
    /** @type {Array<{ status: string, costUsd: number, constraintCodes: string[] }>} */
    const logs: any[] = [];

    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: [CONSTRAINTS[1], CONSTRAINTS[2]],
      code: CPP_CODE,
      labCostSpentUsd,
      modelConfig: { modelMaxCostUsdPerLab: 0.5 },
      llmTransport: async () => {
        llmCalls += 1;
        return { rawText: '{}' };
      },
      callLogWriter: (entry) => {
        logs.push(entry);
      },
    });

    assert.equal(llmCalls, 0);
    assert.equal(res.length, 2);
    for (const item of res) {
      assert.equal(item.verdict, 'unsure');
      assert.equal(item.source, 'model');
      assert.equal(item.unsureReason, 'cost-cap-exceeded');
      assert.deepEqual(item.evidence, []);
    }
    assert.equal(logs.length, 1);
    assert.equal(logs[0].status, 'cost_capped');
    assert.equal(logs[0].costUsd, 0);
    assert.deepEqual(logs[0].constraintCodes, ['C2', 'C3']);
  }
});

test('(b) G4 crosses cap mid-lab and marks subsequent submissions as cost-cap-exceeded while still evaluating hard rules', async () => {
  let labSpent = 0.48;
  let llmCalls = 0;
  /** @type {Array<{ status: string, costUsd: number }>} */
  const logs: any[] = [];

  const runSub = () =>
    checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      labCostSpentUsd: labSpent,
      modelConfig: { modelMaxCostUsdPerLab: 0.5 },
      llmTransport: async () => {
        llmCalls += 1;
        return {
          rawText: JSON.stringify({
            results: [
              { constraint: 'C2', verdict: 'pass', evidence: [] },
              { constraint: 'C3', verdict: 'pass', evidence: [] },
            ],
          }),
          providerRequestId: 'g4-mid-1',
          inputTokens: 20_000,
          outputTokens: 4_000,
        };
      },
      callLogWriter: (entry) => {
        logs.push(entry);
        labSpent += entry.costUsd;
      },
    });

  // Submission 1 is under the $0.50 cap ($0.48), runs the model, and crosses $0.50 (+$0.022 -> $0.502).
  const firstRes = await runSub();
  assert.equal(llmCalls, 1);
  assert.equal(firstRes[0].source, 'hard_rule');
  assert.equal(firstRes[0].verdict, 'pass');
  assert.equal(firstRes[1].verdict, 'pass');
  assert.equal(firstRes[2].verdict, 'pass');
  assert.ok(labSpent >= 0.5, `Expected labSpent >= 0.50 after sub 1, got ${labSpent}`);

  // Submission 2 & 3 hit G4: hard rules still run, semantic constraints return cost-cap-exceeded with 0 LLM calls.
  for (const subRes of [await runSub(), await runSub()]) {
    assert.equal(llmCalls, 1);
    assert.equal(subRes[0].constraintCode, 'C1');
    assert.equal(subRes[0].source, 'hard_rule');
    assert.equal(subRes[0].verdict, 'pass');
    assert.equal(subRes[1].verdict, 'unsure');
    assert.equal(subRes[1].unsureReason, 'cost-cap-exceeded');
    assert.equal(subRes[2].verdict, 'unsure');
    assert.equal(subRes[2].unsureReason, 'cost-cap-exceeded');
  }

  assert.equal(logs.length, 3);
  assert.equal(logs[0].status, 'ok');
  assert.equal(logs[1].status, 'cost_capped');
  assert.equal(logs[2].status, 'cost_capped');
});

test('(c) G4 fails closed to cost-cap-exceeded on non-positive or non-finite cap values', async () => {
  for (const badCap of [0, -0.1, Number.NaN]) {
    let llmCalls = 0;
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: [CONSTRAINTS[1]],
      code: CPP_CODE,
      labCostSpentUsd: 0,
      modelConfig: { modelMaxCostUsdPerLab: badCap },
      llmTransport: async () => {
        llmCalls += 1;
        return {
          rawText: JSON.stringify({
            results: [{ constraint: 'C2', verdict: 'pass', evidence: [] }],
          }),
        };
      },
    });

    assert.equal(llmCalls, 0);
    assert.equal(res[0].verdict, 'unsure');
    assert.equal(res[0].unsureReason, 'cost-cap-exceeded');
  }
});

test('(d) G4 exposes unsureReason=cost-cap-exceeded in GET /api/labs/:labId/queue so the TA sees why (FAQ-09)', async () => {
  const db = open(':memory:', { migrateOnOpen: true, seed: true });
  const server = createApp(db).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    db.prepare(
      `UPDATE labs SET statement = ?, cost_spent_usd = 0.50, published_at = NULL WHERE id = 3`,
    ).run(STATEMENT);
    db.prepare(
      `INSERT INTO lab_tests (lab_id, ordinal, input_text, expected_output) VALUES (3, 1, '', '')`,
    ).run();
    db.prepare(
      `INSERT INTO lab_constraints (lab_id, constraint_code, rule_text, deduction) VALUES (3, 'C2', ?, 4)`,
    ).run(CONSTRAINTS[1].text);

    const submitRes = await fetch(`${baseUrl}/api/labs/3/submissions`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer tok-stu3',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code: CPP_CODE }),
    });
    assert.equal(submitRes.status, 202);

    let llmCalls = 0;
    const checker = createWorkerConstraintChecker(db, {
      modelConfig: { modelMaxCostUsdPerLab: 0.5 },
      llmTransport: async () => {
        llmCalls += 1;
        return { rawText: '{}' };
      },
    });

    const processed = await processNextJob({
      db,
      sandboxRunner: async () => ({
        testVerdict: 'AC',
        compileStderr: '',
        testResults: [{ ordinal: 1, verdict: 'AC' }],
        durationMs: 12,
      }),
      constraintChecker: checker,
    });
    assert.ok(processed);
    assert.equal(llmCalls, 0);

    const queueRes = await fetch(`${baseUrl}/api/labs/3/queue`, {
      headers: { authorization: 'Bearer tok-ta-b' },
    });
    assert.equal(queueRes.status, 200);
    const queueBody =
      /** @type {{ items: Array<{ constraintCode?: string, verdict?: string, unsureReason?: string }> }} */ await queueRes.json();
    const item = queueBody.items.find((i) => i.constraintCode === 'C2');
    assert.ok(item, 'Expected C2 cost-capped verdict to appear in TA queue');
    assert.equal(item.verdict, 'unsure');
    assert.equal(item.unsureReason, 'cost-cap-exceeded');
  } finally {
    await new Promise((resolve) => server.close(() => resolve(undefined)));
    db.close();
  }
});

test('(e) G4 skips llmTransport and returns cost-cap-exceeded across all submissions in checkProblemBatchConstraints', async () => {
  let llmCalls = 0;
  /** @type {Array<{ status: string, costUsd: number, solutions?: string[] }>} */
  const logs: any[] = [];

  const batchResults = await checkProblemBatchConstraints({
    statement: STATEMENT,
    constraints: CONSTRAINTS,
    submissions: [
      { id: 's01', code: CPP_CODE },
      { id: 's02', code: '#include <algorithm>\n' + CPP_CODE },
    ],
    labCostSpentUsd: 0.5,
    modelConfig: { modelMaxCostUsdPerLab: 0.5 },
    llmTransport: async () => {
      llmCalls += 1;
      return { rawText: '{}' };
    },
    callLogWriter: (entry) => {
      logs.push(entry);
    },
  });

  assert.equal(llmCalls, 0);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'cost_capped');
  assert.equal(logs[0].costUsd, 0);
  assert.deepEqual(logs[0].solutions, ['s01', 's02']);

  for (const subId of ['s01', 's02']) {
    const res = batchResults.get(subId);
    assert.ok(res);
    assert.equal(res[0].source, 'hard_rule');
    for (const cCode of ['C2', 'C3']) {
      const item = res.find((r) => r.constraintCode === cCode);
      assert.ok(item);
      assert.equal(item.verdict, 'unsure');
      assert.equal(item.source, 'model');
      assert.equal(item.unsureReason, 'cost-cap-exceeded');
    }
  }
});
