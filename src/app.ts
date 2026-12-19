import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { getResponseSubmissionId, matchRoute, problem, serveStatic } from './http.js';
import { createAuth } from './auth.js';
import { evaluateSloAlerts, recordSloAlertTransitions } from './obs/alerts.js';
import { writeStructuredLog } from './obs/logger.js';
import { MetricsRegistry } from './obs/metrics.js';
import { newTraceId, recordSpan } from './obs/tracer.js';
import { createHealthRoutes } from './routes/health.js';
import { createAuthRoutes } from './routes/auth.js';
import { createAdminRoutes } from './routes/admin.js';
import { createEventRoutes } from './routes/events.js';
import { createAppealRoutes } from './routes/appeals.js';
import { createOpsRoutes } from './routes/ops.js';
import { createQueueRoutes } from './routes/queue.js';
import { createPublishRoutes } from './routes/publish.js';
import { createLabRoutes } from './routes/labs.js';
import { createSubmissionRoutes } from './routes/submissions.js';
import { createMeRoutes } from './routes/me.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

/** Creates the LeeTKOB HTTP application server wired to the given SQLite connection. */
export function createApp(db: DatabaseSync): Server {
  // Retain db reference on the closure and server instance so V8 GC never finalizes
  // prepared statements while the HTTP server is listening (Node 22.13+ lifecycle rule).
  const activeDb = db;
  const auth = createAuth(activeDb);
  const metrics = new MetricsRegistry();
  let lastSloEvalAt = 0;

  const routes = [
    ...createHealthRoutes(activeDb),
    ...createAuthRoutes(activeDb),
    ...createAdminRoutes(activeDb, auth),
    ...createEventRoutes(activeDb, auth),
    ...createAppealRoutes(activeDb, auth),
    ...createOpsRoutes(activeDb, auth, metrics),
    ...createQueueRoutes(activeDb, auth),
    ...createPublishRoutes(activeDb, auth),
    ...createLabRoutes(activeDb, auth),
    ...createSubmissionRoutes(activeDb, auth),
    ...createMeRoutes(activeDb, auth),
  ];

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');

    const matched = matchRoute(req.method, url.pathname, routes);
    if (matched) {
      return matched.handler(req, res, matched.params);
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
      const headOnly = req.method === 'HEAD';
      if (serveStatic(PUBLIC_DIR, url.pathname, res, headOnly)) return;
      if (!url.pathname.startsWith('/assets/') && !/\.[a-z0-9]+$/i.test(url.pathname)) {
        if (serveStatic(PUBLIC_DIR, '/index.html', res, headOnly)) return;
      }
    }

    return problem(res, 404, 'not-found', 'No such lab', {
      detail: 'Requested endpoint was not found',
    });
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const incomingTrace = req.headers['x-trace-id'];
    const traceId =
      typeof incomingTrace === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(incomingTrace.trim())
        ? incomingTrace.trim()
        : newTraceId();
    const startNs = process.hrtime.bigint();
    req.headers['x-trace-id'] = traceId;
    res.setHeader('x-trace-id', traceId);

    res.once('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const status = res.statusCode;
      const isSse = url.pathname.endsWith('/events');
      const isOpsPoll = url.pathname.startsWith('/api/ops/');
      if (!isSse && !isOpsPoll) {
        metrics.recordHttp(status, durationMs);
      }

      const submissionId = getResponseSubmissionId(res);
      const isSubmitPost =
        req.method === 'POST' && /^\/api\/labs\/\d+\/submissions$/.test(url.pathname);

      if (!isOpsPoll && url.pathname.startsWith('/api/')) {
        writeStructuredLog(activeDb, {
          level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
          service: 'api',
          traceId,
          submissionId,
          method: req.method ?? 'GET',
          path: url.pathname,
          status,
          durationMs,
          event: isSse ? 'sse.closed' : 'http.request',
          ...(submissionId ? { meta: { submissionId } } : {}),
        });
        recordSpan(activeDb, {
          traceId,
          submissionId,
          spanName:
            isSubmitPost && status === 202
              ? 'http.submit'
              : `${req.method ?? 'GET'} ${url.pathname}`,
          service: 'api',
          status: status >= 500 ? 'error' : 'ok',
          durationMs,
          ...(submissionId
            ? { meta: { submissionId, method: req.method ?? 'GET', path: url.pathname, status } }
            : {}),
        });
      }

      const now = Date.now();
      const shouldEvalSlo =
        !isOpsPoll &&
        (status >= 500 ||
          now - lastSloEvalAt >= 10_000 ||
          (isSubmitPost && now - lastSloEvalAt >= 2_000));
      if (shouldEvalSlo) {
        lastSloEvalAt = now;
        const snapshot = metrics.snapshot(activeDb, now);
        const activeAlerts = evaluateSloAlerts(snapshot);
        recordSloAlertTransitions(activeDb, activeAlerts, traceId);
      }
    });

    handle(req, res).catch((e: unknown) => {
      console.error(e);
      if (!res.headersSent) {
        problem(res, 500, 'internal', 'Something went wrong', {
          detail: 'Something went wrong',
        });
      }
    });
  });

  const sloTimer = setInterval(() => {
    const now = Date.now();
    if (now - lastSloEvalAt < 10_000) return;
    lastSloEvalAt = now;
    try {
      const snapshot = metrics.snapshot(activeDb, now);
      const activeAlerts = evaluateSloAlerts(snapshot);
      recordSloAlertTransitions(activeDb, activeAlerts);
    } catch {
      // Ignore if DB handle is closing.
    }
  }, 10_000);
  sloTimer.unref?.();
  server.once('close', () => clearInterval(sloTimer));

  Object.defineProperty(server, '__db', { value: activeDb, enumerable: false });
  return server;
}
