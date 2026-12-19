import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeLineDiff } from '../../dist/diff.js';
import {
  DB_SLO_ALERT_IDS,
  evaluateSloAlerts,
  listAlertHistory,
  recordSloAlertTransitions,
} from '../../dist/obs/alerts.js';
import { redactSensitive, writeStructuredLog } from '../../dist/obs/logger.js';
import { computePercentile, MetricsRegistry } from '../../dist/obs/metrics.js';
import { open } from '../../dist/db.js';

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

test('redactSensitive strips Google API keys, emails, prompt fields, and student PII keys', () => {
  const fakeGoogleKey = ['AIzaSy', 'D9TestSecretKey1234567890'].join('');
  const payload = {
    sanitizedPrompt: 'Student 20120450 code prompt should never appear',
    rawResponse: '{"results":[]}',
    studentName: 'Nguyen Van A',
    studentId: '20120450',
    email: '20120450@student.hcmus.edu.vn',
    note: `Failed with key ${fakeGoogleKey} for user 20120450@student.hcmus.edu.vn`,
    safeCount: 42,
  };

  const out = redactSensitive(payload) as Record<string, unknown>;
  assert.equal(out.sanitizedPrompt, '[REDACTED]');
  assert.equal(out.rawResponse, '[REDACTED]');
  assert.equal(out.studentName, '[REDACTED]');
  assert.equal(out.studentId, '[REDACTED]');
  assert.equal(out.email, '[REDACTED]');
  assert.doesNotMatch(String(out.note), /AIzaSy/);
  assert.doesNotMatch(String(out.note), /student\.hcmus\.edu\.vn/);
  assert.equal(out.safeCount, 42);
});

test('MetricsRegistry tracks queue age, judge latency, model errors/timeouts, unsure share, and SLO alert persistence', () => {
  const db = open();
  try {
    // Insert a queued job aged > 60s to trigger queue-wait-age SLO alert.
    const subQueued = db
      .prepare(
        "INSERT INTO submissions (lab_id, student_id, verdict, code, judge_status, test_verdict, submitted_at) VALUES (3, 6, 'unsure', 'int main(){}', 'queued', 'PENDING', datetime('now', '-90 seconds')) RETURNING id",
      )
      .get() as { id: number };
    db.prepare(
      "INSERT INTO judge_jobs (submission_id, status, enqueued_at) VALUES (?, 'queued', datetime('now', '-90 seconds'))",
    ).run(subQueued.id);

    // Insert a completed job taking 75s to breach the 60s p95 judge latency SLO.
    const subSlow = db
      .prepare(
        "INSERT INTO submissions (lab_id, student_id, verdict, code, judge_status, test_verdict, submitted_at) VALUES (3, 6, 'pass', 'int main(){}', 'done', 'AC', datetime('now', '-80 seconds')) RETURNING id",
      )
      .get() as { id: number };
    db.prepare(
      "INSERT INTO judge_jobs (submission_id, status, enqueued_at, started_at, finished_at) VALUES (?, 'done', datetime('now', '-80 seconds'), datetime('now', '-78 seconds'), datetime('now', '-5 seconds'))",
    ).run(subSlow.id);

    // Insert model calls covering ok, timeout, and http_error plus verdicts for unsure share.
    db.prepare(
      `INSERT INTO model_calls (submission_id, lab_id, provider_request_id, model_name, constraint_codes_json, sanitized_prompt, input_tokens, output_tokens, latency_ms, cost_usd, status)
       VALUES (?, 3, 'req-1', 'gemini-4-hydrogen', '["C2"]', 'redacted', 500, 100, 1200, 0.00055, 'ok'),
              (?, 3, NULL, 'gemini-4-hydrogen', '["C2"]', 'redacted', 0, 0, 60000, 0, 'timeout'),
              (?, 3, NULL, 'gemini-4-hydrogen', '["C2"]', 'redacted', 0, 0, 400, 0, 'http_error')`,
    ).run(subSlow.id, subSlow.id, subSlow.id);
    db.prepare('UPDATE labs SET cost_spent_usd = 0.125 WHERE id = 3').run();
    db.prepare(
      `INSERT INTO constraint_verdicts (submission_id, constraint_code, verdict, source, unsure_reason, evidence_json)
       VALUES (?, 'C1', 'pass', 'hard_rule', NULL, '[]'),
              (?, 'C2', 'unsure', 'model', 'model-timeout', '[]')`,
    ).run(subSlow.id, subSlow.id);

    const registry = new MetricsRegistry();
    const snap = registry.snapshot(db);
    assert.ok(snap.dbMetrics.oldestQueuedJobAgeSec >= 60);
    assert.ok(snap.dbMetrics.judgeLatencyMs.p95 >= 60_000);
    assert.equal(snap.dbMetrics.modelCallsTotal, 3);
    assert.equal(snap.dbMetrics.modelCallsOk, 1);
    assert.equal(snap.dbMetrics.modelCallsTimeout, 1);
    assert.equal(snap.dbMetrics.modelCallsError, 1);
    assert.equal(snap.dbMetrics.verdictsTotal, 2);
    assert.equal(snap.dbMetrics.verdictsUnsure, 1);
    assert.equal(snap.dbMetrics.unsureShare, 0.5);
    assert.ok(snap.dbMetrics.labSpend.some((l) => l.labId === 3 && l.costSpentUsd === 0.125));

    const alerts = evaluateSloAlerts(snap);
    const alertIds = alerts.map((a) => a.id);
    assert.ok(alertIds.includes('queue-wait-age'));
    assert.ok(alertIds.includes('judge-p95-latency'));

    // Persist firing transitions and verify idempotency + resolution transition + matching log line.
    const fired = recordSloAlertTransitions(db, alerts, 'trace-slo-test');
    assert.ok(fired.some((e) => e.alertId === 'queue-wait-age' && e.status === 'firing'));
    assert.ok(fired.some((e) => e.alertId === 'judge-p95-latency' && e.status === 'firing'));

    const repeated = recordSloAlertTransitions(db, alerts, 'trace-slo-test');
    assert.equal(repeated.length, 0);

    const resolved = recordSloAlertTransitions(db, [], 'trace-slo-test');
    assert.ok(resolved.some((e) => e.alertId === 'queue-wait-age' && e.status === 'resolved'));

    const sloLogs = db
      .prepare("SELECT event, level, trace_id FROM request_logs WHERE event LIKE 'slo.alert.%'")
      .all() as Array<{ event: string; level: string; trace_id: string | null }>;
    assert.ok(
      sloLogs.some((l) => l.event === 'slo.alert.firing' && l.trace_id === 'trace-slo-test'),
    );
    assert.ok(sloLogs.some((l) => l.event === 'slo.alert.resolved'));

    // Structured log persists submission_id column.
    writeStructuredLog(db, {
      level: 'info',
      service: 'worker',
      traceId: 'trace-sub-col',
      submissionId: subSlow.id,
      event: 'sandbox.completed',
    });
    const subLog = db
      .prepare('SELECT submission_id FROM request_logs WHERE trace_id = ?')
      .get('trace-sub-col') as { submission_id: number | null } | undefined;
    assert.equal(subLog?.submission_id, subSlow.id);
  } finally {
    db.close();
  }
});

test('writeStructuredLog pruning deletes aged regular logs while preserving slo.alert.* logs', () => {
  const db = open();
  try {
    db.prepare(
      `INSERT INTO request_logs (id, level, service, event, meta_json)
       VALUES (1, 'warn', 'ops', 'slo.alert.firing', '{}'),
              (2, 'info', 'api', 'http.request', '{}'),
              (40000, 'info', 'api', 'http.request', '{}')`,
    ).run();

    for (let i = 0; i < 200; i += 1) {
      writeStructuredLog(db, {
        level: 'info',
        service: 'api',
        event: 'http.request',
        emitStdout: false,
      });
    }

    const alertRow = db.prepare('SELECT id FROM request_logs WHERE id = 1').get();
    const regularRow = db.prepare('SELECT id FROM request_logs WHERE id = 2').get();
    assert.ok(alertRow, 'slo.alert.firing row must survive log pruning');
    assert.equal(regularRow, undefined, 'aged regular http.request row should be pruned');
  } finally {
    db.close();
  }
});

test('DB-scoped worker SLO evaluation never resolves active HTTP SLO alerts', () => {
  const db = open();
  try {
    const httpAlert = {
      id: 'high-5xx-rate' as const,
      severity: 'critical' as const,
      metric: 'errorRate5xx',
      value: 0.25,
      threshold: 0.05,
      message: 'HTTP 5xx error rate 25.00% exceeds 5% SLO',
    };
    const fired = recordSloAlertTransitions(db, [httpAlert], 'trace-api-500');
    assert.equal(fired.length, 1);
    assert.equal(fired[0].status, 'firing');

    // Worker evaluates DB-only alerts with empty active list; must NOT resolve high-5xx-rate.
    const workerTransitions = recordSloAlertTransitions(db, [], null, DB_SLO_ALERT_IDS);
    assert.equal(workerTransitions.length, 0);

    const history = listAlertHistory(db, 10);
    assert.equal(history.length, 1);
    assert.equal(history[0].alertId, 'high-5xx-rate');
    assert.equal(history[0].status, 'firing');
  } finally {
    db.close();
  }
});
