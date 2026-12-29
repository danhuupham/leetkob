import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePublishedGrade,
  markFor,
  needsReview,
  selectPassSample,
} from '../../dist/grades.js';
import { loadConfig, getSandboxEnv } from '../../dist/config.js';
import { computeGeminiCostUsd } from '../../dist/checker/llm-client.js';

test('no violation keeps the full mark', () => {
  assert.equal(markFor([{ verdict: 'pass', deduction: 3 }]), 10);
});

test('an upheld violation takes off what the TA declared', () => {
  assert.equal(markFor([{ verdict: 'violation', decision: 'confirm', deduction: 3 }]), 7);
});

test('an overturned violation takes off nothing', () => {
  assert.equal(markFor([{ verdict: 'violation', decision: 'overturn', deduction: 3 }]), 10);
});

test('the mark never goes below 0', () => {
  const lots = [
    { verdict: 'violation', decision: 'confirm', deduction: 6 },
    { verdict: 'violation', decision: 'confirm', deduction: 6 },
  ];
  assert.equal(markFor(lots), 0);
});

test('violation and unsure need review; pass does not', () => {
  assert.equal(needsReview('violation'), true);
  assert.equal(needsReview('unsure'), true);
  assert.equal(needsReview('pass'), false);
});

test('markFor deducts each constraint at most once even with multiple violation lines (FAQ-11)', () => {
  const verdicts = [
    { constraintId: 'C1', verdict: 'violation', decision: 'confirm', deduction: 3 },
    { constraintId: 'C1', verdict: 'violation', decision: 'confirm', deduction: 3 },
    { constraintId: 'C2', verdict: 'violation', decision: 'confirm', deduction: 4 },
  ];
  assert.equal(markFor(verdicts), 3);
});

test('computePublishedGrade preserves confirmed deductions when manualMark overrides an AC grade', () => {
  const res = computePublishedGrade({
    manualMark: 7,
    testVerdict: 'AC',
    confirmedViolations: [
      {
        constraintCode: 'C1',
        text: 'Do not use std::sort',
        deduction: 3,
        evidence: [{ line: 8, text: 'std::sort(a.begin(), a.end());' }],
      },
    ],
  });
  assert.equal(res.mark, 7);
  assert.equal(res.deductions.length, 1);
  assert.equal(res.deductions[0].constraintCode, 'C1');
});

test('getSandboxEnv strips MODEL_API_KEY, SESSION_SECRET, and host secrets (Brief §5)', () => {
  const sandboxEnv = getSandboxEnv();
  assert.equal('MODEL_API_KEY' in sandboxEnv, false);
  assert.equal('SESSION_SECRET' in sandboxEnv, false);
  assert.equal('DATABASE_URL' in sandboxEnv, false);
  assert.equal(sandboxEnv.LANG, 'C.UTF-8');
});

test('loadConfig enforces FAQ-05 sandbox memory bounds (64..512 MB) and production secrets', () => {
  const cfg = loadConfig({ NODE_ENV: 'test', SANDBOX_MEMORY_LIMIT_MB: '256' });
  assert.equal(cfg.sandbox.memoryLimitMb, 256);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', SANDBOX_MEMORY_LIMIT_MB: '1024' }));
  assert.throws(() => loadConfig({ NODE_ENV: 'production', MODEL_API_KEY: '' }));
});

test('default MODEL_NAME is unified to gemini-helium across config, fallback chain, and cost calculation', () => {
  const cfg = loadConfig({ NODE_ENV: 'test' });
  assert.equal(cfg.modelName, 'gemini-helium');
  assert.deepEqual(cfg.modelFallbackNames, [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3-flash-preview',
  ]);
  const disabledFallback = loadConfig({ NODE_ENV: 'test', MODEL_FALLBACK_MODELS: '' });
  assert.deepEqual(disabledFallback.modelFallbackNames, []);
  assert.ok(Math.abs(computeGeminiCostUsd(1_000_000, 1_000_000) - 9.0) < 1e-12);
  assert.ok(
    Math.abs(computeGeminiCostUsd(1_000_000, 1_000_000, 'gemini-4-hydrogen') - 9.0) < 1e-12,
  );
  assert.equal(cfg.workerConcurrency, 4);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', WORKER_CONCURRENCY: '0' }));
  assert.throws(() => loadConfig({ NODE_ENV: 'test', WORKER_CONCURRENCY: '17' }));
});

/**
 * Deterministic Mulberry32 PRNG in [0, 1) for testing selectPassSample.
 * @param {number} seed
 * @returns {() => number}
 */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('selectPassSample draws ceil(10%) randomly using Fisher-Yates without taking the first IDs', () => {
  assert.deepEqual(selectPassSample([]), []);
  assert.deepEqual(selectPassSample([7]), [7]);

  const ids25 = Array.from({ length: 25 }, (_, i) => i + 1);
  const sampleSeed42 = selectPassSample(ids25, mulberry32(42));
  const sampleSeed42Repeat = selectPassSample(ids25, mulberry32(42));
  const sampleSeed99 = selectPassSample(ids25, mulberry32(99));

  assert.equal(sampleSeed42.length, 3);
  assert.deepEqual(sampleSeed42, sampleSeed42Repeat);
  assert.notDeepEqual(sampleSeed42, [1, 2, 3]);
  assert.notDeepEqual(sampleSeed42, sampleSeed99);
  for (const id of sampleSeed42) {
    assert.ok(ids25.includes(id));
  }

  assert.equal(
    selectPassSample(
      Array.from({ length: 10 }, (_, i) => i + 1),
      mulberry32(7),
    ).length,
    1,
  );
  assert.equal(
    selectPassSample(
      Array.from({ length: 11 }, (_, i) => i + 1),
      mulberry32(7),
    ).length,
    2,
  );
});
