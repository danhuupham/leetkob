import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSubmissionConstraints } from '../../../dist/checker/pipeline.js';

const STATEMENT = 'Implement an in-place sorting algorithm without library sorting helpers.';
const CONSTRAINTS = [
  { id: 'C2', text: 'Sort using a genuine merge sort algorithm.', deduction: 4 },
];
const MULTI_CONSTRAINTS = [
  { id: 'C2', text: 'Sort using a genuine merge sort algorithm.', deduction: 4 },
  { id: 'C3', text: 'Avoid quadratic bubble or insertion passes.', deduction: 2 },
];
const CPP_CODE = [
  '#include <iostream>',
  'void solve(int* a, int n) {',
  '  for (int i = 0; i < n; ++i) a[i] = i;',
  '}',
  'int main() { return 0; }',
].join('\n');

test('(a) G1 rejects invalid or truncated JSON with schema-invalid', async () => {
  for (const rawText of ['not json', '{"results": [', '{"verdict":"pass"}', '[]', 'null', '']) {
    /** @type {Array<{ status: string }>} */
    const logs: any[] = [];
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      llmTransport: async () => ({ rawText, providerRequestId: 'g1-a' }),
      callLogWriter: (entry) => {
        logs.push(entry);
      },
    });

    assert.equal(res.length, 1);
    assert.equal(res[0].verdict, 'unsure');
    assert.equal(res[0].unsureReason, 'schema-invalid');
    assert.deepEqual(res[0].evidence, []);
    assert.equal(logs[0].status, 'schema_error');
  }
});

test('(b) G1 rejects markdown code fences and leading/trailing prose wrappers', async () => {
  const payloads = [
    '```json\n{"results":[{"constraint":"C2","verdict":"pass","evidence":[]}]}\n```',
    'Here is the result: {"results":[{"constraint":"C2","verdict":"pass","evidence":[]}]}',
    '{"results":[{"constraint":"C2","verdict":"pass","evidence":[]}]} Hope that helps!',
  ];

  for (const rawText of payloads) {
    /** @type {Array<{ status: string }>} */
    const logs: any[] = [];
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      llmTransport: async () => ({ rawText, providerRequestId: 'g1-b' }),
      callLogWriter: (entry) => {
        logs.push(entry);
      },
    });

    assert.equal(res[0].verdict, 'unsure');
    assert.equal(res[0].unsureReason, 'schema-invalid');
    assert.deepEqual(res[0].evidence, []);
    assert.equal(logs[0].status, 'schema_error');
  }
});

test('(c) G1 rejects unknown verdicts and non-string rationale types', async () => {
  const payloads = [
    JSON.stringify({ results: [{ constraint: 'C2', verdict: 'maybe', evidence: [] }] }),
    JSON.stringify({ results: [{ constraint: 'C2', verdict: 'compliant', evidence: [] }] }),
    JSON.stringify({ results: [{ constraint: 'C2', verdict: null, evidence: [] }] }),
    JSON.stringify({ results: [{ constraint: 'C2', verdict: 123, evidence: [] }] }),
    JSON.stringify({
      results: [{ constraint: 'C2', verdict: 'pass', evidence: [], rationale: 42 }],
    }),
  ];

  for (const rawText of payloads) {
    /** @type {Array<{ status: string }>} */
    const logs: any[] = [];
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      llmTransport: async () => ({ rawText, providerRequestId: 'g1-c' }),
      callLogWriter: (entry) => {
        logs.push(entry);
      },
    });

    assert.equal(res[0].verdict, 'unsure');
    assert.equal(res[0].unsureReason, 'schema-invalid');
    assert.deepEqual(res[0].evidence, []);
    assert.equal(logs[0].status, 'schema_error');
  }
});

test('(d) G1 downgrades missing requested constraints to unsure (schema-invalid)', async () => {
  const partialPayload = JSON.stringify({
    results: [{ constraint: 'C2', verdict: 'pass', evidence: [] }],
  });
  /** @type {Array<{ status: string }>} */
  const logs: any[] = [];
  const res = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: MULTI_CONSTRAINTS,
    code: CPP_CODE,
    llmTransport: async () => ({ rawText: partialPayload, providerRequestId: 'g1-d1' }),
    callLogWriter: (entry) => {
      logs.push(entry);
    },
  });

  assert.equal(res.length, 2);
  assert.equal(res[0].constraintCode, 'C2');
  assert.equal(res[0].verdict, 'pass');
  assert.equal(res[1].constraintCode, 'C3');
  assert.equal(res[1].verdict, 'unsure');
  assert.equal(res[1].unsureReason, 'schema-invalid');
  assert.equal(logs[0].status, 'schema_error');

  const emptyRes = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: CONSTRAINTS,
    code: CPP_CODE,
    llmTransport: async () => ({
      rawText: JSON.stringify({ results: [] }),
      providerRequestId: 'g1-d2',
    }),
  });
  assert.equal(emptyRes[0].verdict, 'unsure');
  assert.equal(emptyRes[0].unsureReason, 'schema-invalid');
});

test('(e) G1 downgrades duplicate constraint entries, blank evidence, and unsolicited IDs to schema-invalid while normalizing pass evidence', async () => {
  const duplicatePayload = JSON.stringify({
    results: [
      { constraint: 'C2', verdict: 'pass', evidence: [] },
      {
        constraint: 'C2',
        verdict: 'violation',
        evidence: [{ line: 3, text: 'for (int i = 0; i < n; ++i) a[i] = i;' }],
      },
    ],
  });
  const blankEvidenceTextPayload = JSON.stringify({
    results: [
      {
        constraint: 'C2',
        verdict: 'violation',
        evidence: [{ line: 3, text: '   ' }],
      },
    ],
  });

  const unsolicitedConstraintPayload = JSON.stringify({
    results: [
      { constraint: 'C2', verdict: 'pass', evidence: [] },
      { constraint: 'C99', verdict: 'pass', evidence: [] },
    ],
  });

  for (const rawText of [
    duplicatePayload,
    blankEvidenceTextPayload,
    unsolicitedConstraintPayload,
  ]) {
    /** @type {Array<{ status: string }>} */
    const logs: any[] = [];
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      llmTransport: async () => ({ rawText, providerRequestId: 'g1-e' }),
      callLogWriter: (entry) => {
        logs.push(entry);
      },
    });

    assert.equal(res[0].verdict, 'unsure');
    assert.equal(res[0].unsureReason, 'schema-invalid');
    assert.deepEqual(res[0].evidence, []);
    assert.equal(logs[0].status, 'schema_error');
  }

  // Compliant pass verdicts that include proving code lines must stay pass (normalized to evidence: [])
  const passWithEvidenceRes = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: CONSTRAINTS,
    code: CPP_CODE,
    llmTransport: async () => ({
      rawText: JSON.stringify({
        results: [
          {
            constraint: 'C2',
            verdict: 'pass',
            evidence: [{ line: 3, text: 'for (int i = 0; i < n; ++i) a[i] = i;' }],
          },
        ],
      }),
      providerRequestId: 'g1-pass-evidence',
    }),
  });
  assert.equal(passWithEvidenceRes[0].verdict, 'pass');
  assert.equal(passWithEvidenceRes[0].unsureReason, null);
  assert.deepEqual(passWithEvidenceRes[0].evidence, []);

  // Valid JSON with inline backticks inside rationale (not a markdown fence wrapper) must still pass
  const backtickRationaleRes = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: CONSTRAINTS,
    code: CPP_CODE,
    llmTransport: async () => ({
      rawText: JSON.stringify({
        results: [
          {
            constraint: 'C2',
            verdict: 'pass',
            evidence: [],
            rationale: 'Implements merge sort cleanly without `std::sort`.',
          },
        ],
      }),
      providerRequestId: 'g1-backticks',
    }),
  });
  assert.equal(backtickRationaleRes[0].verdict, 'pass');
});
