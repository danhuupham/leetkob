import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../../dist/app.js';
import { open } from '../../dist/db.js';
import { createOpsRoutes } from '../../dist/routes/ops.js';
import { MetricsRegistry } from '../../dist/obs/metrics.js';
import { createAuth } from '../../dist/auth.js';
import { startWorkerLoop } from '../../dist/worker.js';
import { startApp } from '../helpers.ts';

test('Ops telemetry routes enforce admin RBAC, support trace lookup, and avoid code leaks', async () => {
  const app = await startApp();
  try {
    const unauth = await app.as(null).get('/api/ops/metrics');
    assert.equal(unauth.status, 401);

    const taDenied = await app.as('ta_a').get('/api/ops/metrics');
    assert.equal(taDenied.status, 403);

    const stuDenied = await app.as('stu1').get('/api/ops/logs');
    assert.equal(stuDenied.status, 403);

    // Issue a traced request and verify trace spans + logs exist via admin /api/ops/*.
    const labRes = await app.as('stu3').get('/api/labs/3', { 'x-trace-id': 'trace-custom-1234' });
    assert.equal(labRes.status, 200);
    assert.equal(labRes.headers.get('x-trace-id'), 'trace-custom-1234');

    const metricsRes = await app.as('admin').get('/api/ops/metrics');
    assert.equal(metricsRes.status, 200);
    assert.ok(metricsRes.body.totalRequests >= 1);
    assert.ok(Array.isArray(metricsRes.body.alerts));

    const traceRes = await app.as('admin').get('/api/ops/traces/trace-custom-1234');
    assert.equal(traceRes.status, 200);
    assert.equal(traceRes.body.traceId, 'trace-custom-1234');
    assert.ok(traceRes.body.spans.length >= 1);

    const logsRes = await app.as('admin').get('/api/ops/logs?traceId=trace-custom-1234');
    assert.equal(logsRes.status, 200);
    assert.ok(logsRes.body.logs.length >= 1);

    // Malformed percent-encoding in route params returns 404 (not 500).
    const malformed = await app.as('admin').get('/api/labs/%ZZ');
    assert.equal(malformed.status, 404);

    // SSE event streams must not inflate HTTP request counts or latency metrics.
    const sub = await app.as('stu3').post('/api/labs/3/submissions', {
      code: 'int main() { return 0; }',
    });
    assert.equal(sub.status, 202);
    const beforeMetrics = await app.as('admin').get('/api/ops/metrics');
    app.db
      .prepare("UPDATE submissions SET judge_status = 'done', test_verdict = 'AC' WHERE id = ?")
      .run(sub.body.id);
    app.db
      .prepare("UPDATE judge_jobs SET status = 'done' WHERE submission_id = ?")
      .run(sub.body.id);
    const sseRes = await fetch(`${app.base}/api/submissions/${sub.body.id}/events`, {
      headers: { authorization: 'Bearer tok-stu3' },
    });
    assert.equal(sseRes.status, 200);
    await sseRes.text();
    const afterMetrics = await app.as('admin').get('/api/ops/metrics');
    assert.equal(afterMetrics.body.totalRequests, beforeMetrics.body.totalRequests);
  } finally {
    await app.close();
  }
});

test('Ops telemetry allows OPS_READONLY_TOKEN when explicitly configured', async () => {
  const db = open();
  try {
    const auth = createAuth(db);
    const metrics = new MetricsRegistry();
    const routes = createOpsRoutes(db, auth, metrics, 'ops-readonly-99');
    assert.equal(routes[0][1], '/api/ops/metrics');

    const { createServer } = await import('node:http');
    const srv = createServer(async (req, res) => {
      const { matchRoute, problem } = await import('../../dist/http.js');
      const url = new URL(req.url ?? '/', 'http://x');
      const m = matchRoute(req.method, url.pathname, routes);
      if (m) return m.handler(req, res, m.params);
      return problem(res, 404, 'not-found', 'Not found');
    }).listen(0);
    await new Promise<void>((r) => srv.once('listening', () => r()));
    const addr = srv.address() as { port: number };
    try {
      const denied = await fetch(`http://127.0.0.1:${addr.port}/api/ops/metrics`, {
        headers: { authorization: 'Bearer wrong-token' },
      });
      assert.equal(denied.status, 401);

      const allowed = await fetch(`http://127.0.0.1:${addr.port}/api/ops/metrics`, {
        headers: { authorization: 'Bearer ops-readonly-99' },
      });
      assert.equal(allowed.status, 200);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  } finally {
    db.close();
  }
});

test('POST /api/labs/:labId/submissions enforces Idempotency-Key validation and 202 replay', async () => {
  const app = await startApp();
  try {
    const blankKey = await app
      .as('stu3')
      .post(
        '/api/labs/3/submissions',
        { code: 'int main() { return 0; }' },
        { 'idempotency-key': '   ' },
      );
    assert.equal(blankKey.status, 400);

    const first = await app
      .as('stu3')
      .post(
        '/api/labs/3/submissions',
        { code: 'int main() { return 0; }' },
        { 'idempotency-key': 'sub-retry-key-1' },
      );
    assert.equal(first.status, 202);

    const replay = await app
      .as('stu3')
      .post(
        '/api/labs/3/submissions',
        { code: 'int main() { return 0; }' },
        { 'idempotency-key': 'sub-retry-key-1' },
      );
    assert.equal(replay.status, 202);
    assert.equal(replay.body.id, first.body.id);

    const countRow = app.db
      .prepare('SELECT COUNT(*) AS count FROM submissions WHERE lab_id = 3 AND student_id = 6')
      .get() as { count: number };
    assert.equal(countRow.count, 1);

    // Invalid submission (errors) must not be stored under the idempotency key.
    const errRes = await app
      .as('stu3')
      .post('/api/labs/3/submissions', { code: '' }, { 'idempotency-key': 'err-key-1' });
    assert.equal(errRes.status, 400);

    const afterErr = await app
      .as('stu3')
      .post(
        '/api/labs/3/submissions',
        { code: 'int main() { return 1; }' },
        { 'idempotency-key': 'err-key-1' },
      );
    assert.equal(afterErr.status, 202);
    assert.notEqual(afterErr.body.id, first.body.id);
  } finally {
    await app.close();
  }
});

test('startWorkerLoop concurrency pool processes queued jobs in parallel without duplicate claiming', async () => {
  const db = open();
  try {
    const server = createApp(db).listen(0);
    await new Promise<void>((r) => server.once('listening', () => r()));
    const addr = server.address() as { port: number };
    try {
      for (let i = 0; i < 4; i += 1) {
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/labs/3/submissions`, {
          method: 'POST',
          headers: { authorization: 'Bearer tok-stu3', 'content-type': 'application/json' },
          body: JSON.stringify({ code: 'int main() { return 0; }' }),
        });
        assert.equal(res.status, 202);
      }
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }

    let maxInFlight = 0;
    let inFlight = 0;
    const processedJobIds = new Set<number>();
    const abort = new AbortController();

    const loopPromise = startWorkerLoop({
      db,
      signal: abort.signal,
      pollIntervalMs: 10,
      concurrency: 4,
      sandboxRunner: async ({ jobId }) => {
        processedJobIds.add(jobId);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 40));
        inFlight -= 1;
        return {
          testVerdict: 'AC',
          compileStderr: '',
          testResults: [{ ordinal: 1, verdict: 'AC' }],
          durationMs: 40,
        };
      },
      constraintChecker: async () => [],
    });

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const remaining = db
        .prepare("SELECT COUNT(*) AS cnt FROM judge_jobs WHERE status IN ('queued', 'running')")
        .get() as { cnt: number };
      if (remaining.cnt === 0) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    // Wait a few idle poll ticks and verify abort listeners do not accumulate.
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(getEventListeners(abort.signal, 'abort').length <= 4);

    abort.abort();
    await loopPromise;

    assert.equal(processedJobIds.size, 4);
    assert.ok(maxInFlight >= 2, `Expected parallel slots >= 2, got ${maxInFlight}`);
  } finally {
    db.close();
  }
});
