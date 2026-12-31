import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInlineMarkdown, parseMarkdownBlocks } from '../../frontend/src/markdown.ts';
import {
  buildSubmissionsCsv,
  computeSubmissionDisplayMark,
  cppDraftStorageKey,
  describeUnsureReason,
  escapeCsvCell,
  getAppealUpholdFormMeta,
  isBanListRuleText,
  tokenizeCppLines,
  validateAppealDecisionInput,
} from '../../frontend/src/pure-utils.ts';
import { parseBanListConstraint } from '../../dist/checker/hard-rules.js';

test('parseMarkdownBlocks handles empty heading prefixes without hanging and parses tables/fences', () => {
  const blocks = parseMarkdownBlocks(
    '## \nProblem text\n\n### Input\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```cpp\nint x = 1;\n```',
  );
  assert.equal(blocks[0]?.type, 'paragraph');
  assert.deepEqual(blocks[0]?.lines, ['## ', 'Problem text']);
  assert.equal(blocks[1]?.type, 'heading');
  assert.equal(blocks[2]?.type, 'table');
  assert.equal(blocks[3]?.type, 'code');
});

test('parseInlineMarkdown preserves C++ multiplication/pointers and blocks javascript: links', () => {
  const mathTokens = parseInlineMarkdown('Compute n * m + a * b in O(n * log n)');
  assert.deepEqual(mathTokens, [{ type: 'text', value: 'Compute n * m + a * b in O(n * log n)' }]);

  const ptrTokens = parseInlineMarkdown('Given int* a and int* b');
  assert.deepEqual(ptrTokens, [{ type: 'text', value: 'Given int* a and int* b' }]);

  const styledTokens = parseInlineMarkdown('Use *iterative* merge in **O(n log n)** with `vector`');
  assert.deepEqual(styledTokens, [
    { type: 'text', value: 'Use ' },
    { type: 'em', value: 'iterative' },
    { type: 'text', value: ' merge in ' },
    { type: 'strong', value: 'O(n log n)' },
    { type: 'text', value: ' with ' },
    { type: 'code', value: 'vector' },
  ]);

  const xssTokens = parseInlineMarkdown(
    '[click](javascript:alert(1)) and [ok](https://example.com)',
  );
  assert.equal(
    xssTokens.some((t) => t.type === 'link' && t.href.startsWith('javascript:')),
    false,
  );
  assert.equal(
    xssTokens.some((t) => t.type === 'link' && t.href === 'https://example.com'),
    true,
  );
});

test('escapeCsvCell neutralizes spreadsheet formulas and buildSubmissionsCsv honors manualMark & pending state', () => {
  assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(escapeCsvCell('+1+1'), `'+1+1`);
  assert.equal(escapeCsvCell('-cmd'), `'-cmd`);
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), `'@SUM(A1:A2)`);
  assert.equal(escapeCsvCell('\t=1+1'), `'\t=1+1`);
  assert.equal(escapeCsvCell(-3), '-3');

  const csv = buildSubmissionsCsv([
    {
      id: 1,
      student: '=stu1',
      judgeStatus: 'done',
      testVerdict: 'AC',
      manualMark: 9,
      submittedAt: '2026-12-28 10:00:00',
      verdicts: [{ constraintCode: 'C1', deduction: 3, taDecision: 'violation' }],
    },
    {
      id: 2,
      student: 'stu2',
      judgeStatus: 'queued',
      testVerdict: 'PENDING',
      manualMark: null,
      submittedAt: '2026-12-28 10:05:00',
      verdicts: [],
    },
    {
      id: 3,
      student: 'stu3',
      judgeStatus: 'done',
      testVerdict: 'WA',
      manualMark: 4.5,
      submittedAt: '2026-12-28 10:06:00',
      verdicts: [],
    },
  ]);

  const lines = csv.split('\r\n');
  assert.equal(lines.length, 4);
  assert.ok(lines[1].startsWith("1,'=stu1,done,AC,C1,3,9,"));
  assert.ok(lines[2].startsWith('2,stu2,queued,PENDING,,0,,'));
  assert.ok(lines[3].startsWith('3,stu3,done,WA,,0,4.5,'));
  assert.equal(
    computeSubmissionDisplayMark({
      id: 4,
      student: 'stu4',
      judgeStatus: 'done',
      testVerdict: 'AC',
      manualMark: null,
      submittedAt: '2026-12-28 10:07:00',
      verdicts: [{ constraintCode: 'C1', deduction: 3, taDecision: 'violation' }],
    }),
    7,
  );
});

test('describeUnsureReason maps every backend UnsureReason slug to exact G1-G4 labels', () => {
  assert.match(describeUnsureReason('model-off') ?? '', /MODEL_OFF/);
  assert.match(describeUnsureReason('schema-invalid') ?? '', /^G1 /);
  assert.match(describeUnsureReason('evidence-mismatch') ?? '', /^G2 /);
  assert.match(describeUnsureReason('model-timeout') ?? '', /^G3 /);
  assert.match(describeUnsureReason('cost-cap-exceeded') ?? '', /^G4 /);
  assert.match(describeUnsureReason('model-unsure') ?? '', /uncertain/i);
  assert.equal(describeUnsureReason(null), null);
});

test('frontend isBanListRuleText matches backend parseBanListConstraint across edge cases', () => {
  const samples = [
    'Do not use `std::sort`',
    'Do not call `std::sort` from `<algorithm>`.',
    '  do not call `malloc` or `calloc`',
    'Do not use an extra auxiliary array',
    'Forbid O(n^2) loops',
    'Ban global variables',
    'Do not use `   `',
    'Implement using recursion (no iterative loops)',
    '',
  ];
  for (const rule of samples) {
    assert.equal(
      isBanListRuleText(rule),
      parseBanListConstraint(rule).isBanList,
      `Mismatch for rule: ${JSON.stringify(rule)}`,
    );
  }
});

test('tokenizeCppLines classifies C++17 syntax safely and cppDraftStorageKey isolates accounts', () => {
  const lines = tokenizeCppLines(
    '#include <vector>\n/* multi\nline */\nstd::vector<int> a = {1}; // ok',
  );
  assert.equal(lines.length, 4);
  assert.equal(lines[0][0].kind, 'preproc');
  assert.equal(lines[1][0].kind, 'comment');
  assert.equal(lines[2][0].kind, 'comment');
  assert.equal(lines[3][0].kind, 'std');
  assert.equal(lines[3][0].text, 'std::vector');
  assert.notEqual(cppDraftStorageKey(1, 3), cppDraftStorageKey(2, 3));
});

test('appeal uphold form metadata and validation require explicit newMark when manual mark override is active', () => {
  const autoMeta = getAppealUpholdFormMeta({
    hasManualMark: false,
    deductions: [{ constraintCode: 'C1' }],
  });
  assert.equal(autoMeta.canRecalculate, true);
  assert.equal(autoMeta.markRequiredOnUphold, false);
  assert.match(autoMeta.markLabel, /blank = recalculate/);

  const manualMeta = getAppealUpholdFormMeta({
    hasManualMark: true,
    deductions: [{ constraintCode: 'C1' }],
  });
  assert.equal(manualMeta.canRecalculate, false);
  assert.equal(manualMeta.markRequiredOnUphold, true);
  assert.doesNotMatch(manualMeta.markLabel, /blank = recalculate/);
  assert.match(manualMeta.markLabel, /required/i);
  assert.match(manualMeta.deductionsLegend, /manual mark override/i);

  const noDedMeta = getAppealUpholdFormMeta({
    hasManualMark: false,
    deductions: [],
  });
  assert.equal(noDedMeta.canRecalculate, false);
  assert.equal(noDedMeta.markLabel, 'Updated mark (0–10, required if upholding)');

  // Formula-graded appeal with removed deduction may omit newMark to recalculate on server.
  assert.deepEqual(
    validateAppealDecisionInput({
      decision: 'uphold',
      reason: 'Own sort implementation',
      rawMark: '',
      removeConstraints: ['C1'],
      hasManualMark: false,
    }),
    { ok: true, reason: 'Own sort implementation', removeConstraints: ['C1'] },
  );

  // Manually overridden appeal MUST reject blank newMark even when deductions are checked.
  const manualBlank = validateAppealDecisionInput({
    decision: 'uphold',
    reason: 'Drop C1',
    rawMark: '',
    removeConstraints: ['C1'],
    hasManualMark: true,
  });
  assert.equal(manualBlank.ok, false);
  if (!manualBlank.ok) {
    assert.match(manualBlank.error, /manual/i);
  }

  // Manually overridden appeal succeeds once an explicit updated mark is provided.
  assert.deepEqual(
    validateAppealDecisionInput({
      decision: 'uphold',
      reason: 'Drop C1',
      rawMark: '7.5',
      removeConstraints: ['C1'],
      hasManualMark: true,
    }),
    { ok: true, reason: 'Drop C1', newMark: 7.5, removeConstraints: ['C1'] },
  );

  // Dismiss ignores blank mark and checked deductions.
  assert.deepEqual(
    validateAppealDecisionInput({
      decision: 'dismiss',
      reason: 'Violation stands',
      rawMark: '',
      removeConstraints: ['C1'],
      hasManualMark: true,
    }),
    { ok: true, reason: 'Violation stands' },
  );
});
