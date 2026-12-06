import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSubmissionConstraints } from '../../../dist/checker/pipeline.js';

const STATEMENT = 'Sort the array using merge sort.';
const CONSTRAINTS = [
  { id: 'C2', text: 'Sort using a genuine merge sort algorithm.', deduction: 4 },
];

const CPP_CODE = [
  'void solve(int* a, int n) {',
  '// comment on line 2: quickSort(a, n);',
  '  bubbleSort(a, n); // line 3',
  '  /* multi-line block comment',
  '     hiddenBubble(a, n); */',
  '  return;',
  '}',
].join('\n');

const EXPECTED_LINES = CPP_CODE.split('\n');

test('(a) G2 rejects invented code line not present in submission with evidence-mismatch', async () => {
  const res = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: CONSTRAINTS,
    code: CPP_CODE,
    llmTransport: async () => ({
      rawText: JSON.stringify({
        results: [
          {
            constraint: 'C2',
            verdict: 'violation',
            evidence: [{ line: 3, text: 'quickSort(a, n);' }],
          },
        ],
      }),
      providerRequestId: 'g2-a',
    }),
  });

  assert.equal(res.length, 1);
  assert.equal(res[0].verdict, 'unsure');
  assert.equal(res[0].unsureReason, 'evidence-mismatch');
  assert.deepEqual(res[0].evidence, []);
});

test('(b) G2 rejects real code text cited at wrong line number or out-of-range line', async () => {
  for (const badLine of [1, 4, 6, 99]) {
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      llmTransport: async () => ({
        rawText: JSON.stringify({
          results: [
            {
              constraint: 'C2',
              verdict: 'violation',
              evidence: [{ line: badLine, text: 'bubbleSort(a, n);' }],
            },
          ],
        }),
        providerRequestId: 'g2-b',
      }),
    });

    assert.equal(res[0].verdict, 'unsure');
    assert.equal(res[0].unsureReason, 'evidence-mismatch');
    assert.deepEqual(res[0].evidence, []);
  }
});

test('(c) G2 rejects text existing only in stripped comments, empty evidence, or partially bad evidence', async () => {
  const cases = [
    [{ line: 2, text: '// comment on line 2: quickSort(a, n);' }],
    [{ line: 2, text: 'comment on line 2: quickSort(a, n);' }],
    [{ line: 5, text: 'hiddenBubble(a, n); */' }],
    [],
    [
      { line: 3, text: 'bubbleSort(a, n);' },
      { line: 2, text: '// comment on line 2: quickSort(a, n);' },
    ],
  ];

  for (const evidence of cases) {
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      llmTransport: async () => ({
        rawText: JSON.stringify({
          results: [{ constraint: 'C2', verdict: 'violation', evidence }],
        }),
        providerRequestId: 'g2-c',
      }),
    });

    assert.equal(res[0].verdict, 'unsure');
    assert.equal(res[0].unsureReason, 'evidence-mismatch');
    assert.deepEqual(res[0].evidence, []);
  }
});

test('(d) G2 accepts valid stripped code citation and maps evidence text back to originalLines[line - 1]', async () => {
  for (const citedText of ['bubbleSort(a, n);', '3: bubbleSort(a, n);']) {
    const res = await checkSubmissionConstraints({
      statement: STATEMENT,
      constraints: CONSTRAINTS,
      code: CPP_CODE,
      llmTransport: async () => ({
        rawText: JSON.stringify({
          results: [
            {
              constraint: 'C2',
              verdict: 'violation',
              evidence: [
                { line: 6, text: 'return;' },
                { line: 3, text: citedText },
                { line: 3, text: citedText },
              ],
            },
          ],
        }),
        providerRequestId: 'g2-d',
      }),
    });

    assert.equal(res[0].verdict, 'violation');
    assert.equal(res[0].unsureReason, null);
    assert.deepEqual(res[0].evidence, [
      { line: 3, text: EXPECTED_LINES[2] },
      { line: 6, text: EXPECTED_LINES[5] },
    ]);
  }
});

test('(e) G2 sends a pass with a mismatched citation to TA review', async () => {
  const [result] = await checkSubmissionConstraints({
    statement: STATEMENT,
    constraints: CONSTRAINTS,
    code: CPP_CODE,
    llmTransport: async () => ({
      rawText: JSON.stringify({
        results: [
          {
            constraint: 'C2',
            verdict: 'pass',
            evidence: [{ line: 3, text: 'mergeSort(a, n);' }],
          },
        ],
      }),
      providerRequestId: 'g2-pass-mismatch',
    }),
  });

  assert.equal(result.verdict, 'unsure');
  assert.equal(result.unsureReason, 'evidence-mismatch');
  assert.deepEqual(result.evidence, []);
});
