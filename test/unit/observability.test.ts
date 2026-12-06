import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeLineDiff } from '../../dist/diff.js';
import { evaluateSloAlerts } from '../../dist/obs/alerts.js';
import { redactSensitive } from '../../dist/obs/logger.js';
import { computePercentile, MetricsRegistry } from '../../dist/obs/metrics.js';

test('redactSensitive masks Bearer tokens, API keys, session tokens, and sensitive fields', () => {
  // Built at runtime so secret scanners don't flag these fake values as real keys.
  const fakeSession = ['ses', '0123456789abcdef0123456789abcdef'].join('_');
  const fakeApiKey = ['sk', 'abcdefghijklmnopqrst'].join('-');
  const input = {
    authorization: `Bearer ${fakeSession}`,
    password: 'my-secret-value',
    nested: {
      apiKey: 'secret-value',
      note: `Calling with Bearer tok-ta-a and ${fakeApiKey}`,
    },
    safeField: 'hello-world',
  };

  const out = redactSensitive(input) as Record<string, any>;
  assert.equal(out.authorization, '[REDACTED]');
  assert.equal(out.password, '[REDACTED]');
  assert.equal(out.nested.apiKey, '[REDACTED]');
  assert.match(out.nested.note, /Bearer \[REDACTED\]/);
  assert.match(out.nested.note, /\[REDACTED_KEY\]/);
  assert.equal(out.safeField, 'hello-world');
});

test('MetricsRegistry and evaluateSloAlerts compute percentiles and trigger SLO alerts', () => {
  assert.equal(computePercentile([], 95), 0);
  assert.equal(computePercentile([10, 20, 30, 40, 100], 50), 30);
  assert.equal(computePercentile([10, 20, 30, 40, 100], 95), 100);

  const registry = new MetricsRegistry();
  const now = 1_000_000;
  for (let i = 0; i < 18; i += 1) {
    registry.recordHttp(200, 15 + i, now);
  }
  for (let i = 0; i < 3; i += 1) {
    registry.recordHttp(500, 6200, now);
  }

  const snap = registry.snapshot(null, now);
  assert.equal(snap.totalRequests, 21);
  assert.equal(snap.requestsByClass['2xx'], 18);
  assert.equal(snap.requestsByClass['5xx'], 3);
  assert.ok(snap.errorRate5xx > 0.05);
  assert.ok(snap.latencyMs.p95 > 5000);

  const alerts = evaluateSloAlerts({
    ...snap,
    dbMetrics: { ...snap.dbMetrics, judgeQueueDepth: 55 },
  });
  const ids = alerts.map((a) => a.id);
  assert.ok(ids.includes('high-5xx-rate'));
  assert.ok(ids.includes('high-p95-latency'));
  assert.ok(ids.includes('queue-backlog'));
});

test('computeLineDiff handles identical code, edits, and large prefix/suffix fallback', () => {
  const same = computeLineDiff('a\nb\n', 'a\nb\n');
  assert.equal(same.summary.added, 0);
  assert.equal(same.summary.removed, 0);
  assert.equal(same.summary.unchanged, 3);

  const edited = computeLineDiff('int a = 1;\nreturn 0;', 'int a = 2;\nreturn 0;\n');
  assert.equal(edited.summary.added, 2);
  assert.equal(edited.summary.removed, 1);
  assert.equal(edited.summary.unchanged, 1);

  const bigOld = Array.from({ length: 600 }, (_, i) => `line ${i}`).join('\n');
  const bigNew = Array.from({ length: 600 }, (_, i) =>
    i === 300 ? 'changed 300' : `line ${i}`,
  ).join('\n');
  const bigDiff = computeLineDiff(bigOld, bigNew);
  assert.equal(bigDiff.summary.added, 1);
  assert.equal(bigDiff.summary.removed, 1);
  assert.equal(bigDiff.summary.unchanged, 599);
});
