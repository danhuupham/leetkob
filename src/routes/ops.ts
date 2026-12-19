// Admin / OPS_READONLY_TOKEN observability endpoints: metrics, redacted logs, traces, SLO alerts, and lab telemetry.
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { extractBearerToken, parsePositiveInt } from '../auth.js';
import { config } from '../config.js';
import { problem, send, type RouteEntry } from '../http.js';
import {
  evaluateSloAlerts,
  listAlertHistory,
  recordSloAlertTransitions,
  SLO_DEFINITIONS,
} from '../obs/alerts.js';
import type { MetricsRegistry } from '../obs/metrics.js';
import type { AuthContext } from '../types.js';

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

interface LogDbRow {
  id: number;
  ts: string;
  level: string;
  service: string;
  trace_id: string | null;
  submission_id: number | null;
  method: string | null;
  path: string | null;
  status: number | null;
  duration_ms: number | null;
  event: string;
  meta_json: string;
}

interface SpanDbRow {
  id: number;
  trace_id: string;
  submission_id: number | null;
  span_name: string;
  service: string;
  status: string;
  duration_ms: number;
  meta_json: string;
  created_at: string;
}

function mapLogRow(r: LogDbRow) {
  return {
    id: Number(r.id),
    ts: r.ts,
    level: r.level,
    service: r.service,
    traceId: r.trace_id,
    submissionId: r.submission_id !== null ? Number(r.submission_id) : null,
    method: r.method,
    path: r.path,
    status: r.status,
    durationMs: r.duration_ms,
    event: r.event,
    meta: JSON.parse(r.meta_json || '{}') as Record<string, unknown>,
  };
}

function mapSpanRow(s: SpanDbRow) {
  return {
    id: Number(s.id),
    traceId: s.trace_id,
    submissionId: s.submission_id !== null ? Number(s.submission_id) : null,
    spanName: s.span_name,
    service: s.service,
    status: s.status,
    durationMs: s.duration_ms,
    meta: JSON.parse(s.meta_json || '{}') as Record<string, unknown>,
    createdAt: s.created_at,
  };
}

export function createOpsRoutes(
  db: DatabaseSync,
  auth: AuthContext,
  metrics: MetricsRegistry,
  opsTokenOverride?: string,
): RouteEntry[] {
  function requireOpsAccess(req: IncomingMessage, res: ServerResponse): boolean {
    const rawBearer = extractBearerToken(req);
    const configuredOpsToken = (opsTokenOverride ?? config.opsReadonlyToken).trim();
    if (rawBearer && configuredOpsToken && safeTokenEquals(rawBearer, configuredOpsToken)) {
      return true;
    }
    const me = auth.requireAuth(req, res);
    if (!me) return false;
    if (me.role !== 'admin') {
      problem(res, 403, 'forbidden', 'Admin role required', {
        detail: 'Operations telemetry requires admin role or valid OPS_READONLY_TOKEN',
      });
      return false;
    }
    return true;
  }

  return [
    [
      'GET',
      '/api/ops/metrics',
      (req, res) => {
        if (!requireOpsAccess(req, res)) return;
        const snapshot = metrics.snapshot(db);
        const alerts = evaluateSloAlerts(snapshot);
        recordSloAlertTransitions(db, alerts);
        const alertHistory = listAlertHistory(db, 50);
        return send(res, 200, {
          ...snapshot,
          sloDefinitions: SLO_DEFINITIONS,
          alerts,
          alertHistory,
        });
      },
    ],
    [
      'GET',
      '/api/ops/alerts',
      (req, res) => {
        if (!requireOpsAccess(req, res)) return;
        const snapshot = metrics.snapshot(db);
        const active = evaluateSloAlerts(snapshot);
        recordSloAlertTransitions(db, active);
        const history = listAlertHistory(db, 100);
        return send(res, 200, {
          sloDefinitions: SLO_DEFINITIONS,
          active,
          history,
        });
      },
    ],
    [
      'GET',
      '/api/ops/logs',
      (req, res) => {
        if (!requireOpsAccess(req, res)) return;
        const url = new URL(req.url ?? '/', 'http://x');
        const rawLimit = Number(url.searchParams.get('limit') ?? '100');
        const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(500, rawLimit) : 100;
        const level = url.searchParams.get('level')?.trim() || null;
        const service = url.searchParams.get('service')?.trim() || null;
        const traceId = url.searchParams.get('traceId')?.trim() || null;
        const rawSubId = url.searchParams.get('submissionId')?.trim() || null;
        const submissionId = rawSubId ? parsePositiveInt(rawSubId) : null;

        if (rawSubId && submissionId === null) {
          return problem(res, 400, 'validation', 'Invalid submissionId');
        }

        const clauses: string[] = [];
        const args: Array<string | number> = [];
        if (level && (level === 'info' || level === 'warn' || level === 'error')) {
          clauses.push('level = ?');
          args.push(level);
        }
        if (service && (service === 'api' || service === 'worker' || service === 'ops')) {
          clauses.push('service = ?');
          args.push(service);
        }
        if (traceId) {
          clauses.push('trace_id = ?');
          args.push(traceId);
        }
        if (submissionId !== null) {
          const subRow = db
            .prepare('SELECT trace_id FROM submissions WHERE id = ?')
            .get(submissionId) as { trace_id: string | null } | undefined;
          const subTraceId = subRow?.trace_id ?? null;
          if (subTraceId) {
            clauses.push('(submission_id = ? OR trace_id = ?)');
            args.push(submissionId, subTraceId);
          } else {
            clauses.push('submission_id = ?');
            args.push(submissionId);
          }
        }

        const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        args.push(limit);

        const rows = db
          .prepare(
            `SELECT id, ts, level, service, trace_id, submission_id, method, path, status, duration_ms, event, meta_json
             FROM request_logs
             ${whereSql}
             ORDER BY id DESC
             LIMIT ?`,
          )
          .all(...args) as unknown as LogDbRow[];

        return send(res, 200, { logs: rows.map(mapLogRow) });
      },
    ],
    [
      'GET',
      '/api/ops/traces/:traceId',
      (req, res, params) => {
        if (!requireOpsAccess(req, res)) return;
        const traceId = (params.traceId ?? '').trim();
        if (!/^[a-zA-Z0-9_-]{4,64}$/.test(traceId)) {
          return problem(res, 400, 'validation', 'Invalid traceId');
        }

        const spanRows = db
          .prepare(
            `SELECT id, trace_id, submission_id, span_name, service, status, duration_ms, meta_json, created_at
             FROM trace_spans
             WHERE trace_id = ?
             ORDER BY id ASC`,
          )
          .all(traceId) as unknown as SpanDbRow[];

        const logRows = db
          .prepare(
            `SELECT id, ts, level, service, trace_id, submission_id, method, path, status, duration_ms, event, meta_json
             FROM request_logs
             WHERE trace_id = ?
             ORDER BY id ASC`,
          )
          .all(traceId) as unknown as LogDbRow[];

        return send(res, 200, {
          traceId,
          spans: spanRows.map(mapSpanRow),
          logs: logRows.map(mapLogRow),
        });
      },
    ],
    [
      'GET',
      '/api/ops/submissions/:id/trace',
      (req, res, params) => {
        if (!requireOpsAccess(req, res)) return;
        const submissionId = parsePositiveInt(params.id);
        if (submissionId === null) {
          return problem(res, 400, 'validation', 'Invalid submissionId');
        }

        const sub = db
          .prepare(
            `SELECT id, lab_id, judge_status, test_verdict, submitted_at, trace_id
             FROM submissions
             WHERE id = ?`,
          )
          .get(submissionId) as
          | {
              id: number;
              lab_id: number;
              judge_status: string;
              test_verdict: string;
              submitted_at: string;
              trace_id: string | null;
            }
          | undefined;
        if (!sub) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const traceId = sub.trace_id;
        const spanRows = (traceId
          ? db
              .prepare(
                `SELECT id, trace_id, submission_id, span_name, service, status, duration_ms, meta_json, created_at
                   FROM trace_spans
                   WHERE submission_id = ? OR trace_id = ?
                   ORDER BY id ASC`,
              )
              .all(submissionId, traceId)
          : db
              .prepare(
                `SELECT id, trace_id, submission_id, span_name, service, status, duration_ms, meta_json, created_at
                   FROM trace_spans
                   WHERE submission_id = ?
                   ORDER BY id ASC`,
              )
              .all(submissionId)) as unknown as SpanDbRow[];

        const logRows = (traceId
          ? db
              .prepare(
                `SELECT id, ts, level, service, trace_id, submission_id, method, path, status, duration_ms, event, meta_json
                   FROM request_logs
                   WHERE submission_id = ? OR trace_id = ?
                   ORDER BY id ASC`,
              )
              .all(submissionId, traceId)
          : db
              .prepare(
                `SELECT id, ts, level, service, trace_id, submission_id, method, path, status, duration_ms, event, meta_json
                   FROM request_logs
                   WHERE submission_id = ?
                   ORDER BY id ASC`,
              )
              .all(submissionId)) as unknown as LogDbRow[];

        return send(res, 200, {
          submissionId: Number(sub.id),
          labId: Number(sub.lab_id),
          judgeStatus: sub.judge_status,
          testVerdict: sub.test_verdict,
          submittedAt: sub.submitted_at,
          traceId: traceId ?? spanRows[0]?.trace_id ?? null,
          spans: spanRows.map(mapSpanRow),
          logs: logRows.map(mapLogRow),
        });
      },
    ],
    [
      'GET',
      '/api/ops/labs/:labId/telemetry',
      (req, res, params) => {
        if (!requireOpsAccess(req, res)) return;
        const labId = parsePositiveInt(params.labId);
        if (labId === null) {
          return problem(res, 400, 'validation', 'Invalid labId');
        }

        const lab = db
          .prepare('SELECT id, title, cost_spent_usd FROM labs WHERE id = ?')
          .get(labId) as { id: number; title: string; cost_spent_usd: number } | undefined;
        if (!lab) {
          return problem(res, 404, 'not-found', 'No such lab');
        }

        const subRow = db
          .prepare(
            `SELECT
               COUNT(*) AS total_subs,
               COUNT(DISTINCT student_id) AS unique_students,
               SUM(CASE WHEN judge_status = 'done' THEN 1 ELSE 0 END) AS judged_done
             FROM submissions
             WHERE lab_id = ?`,
          )
          .get(labId) as {
          total_subs: number;
          unique_students: number;
          judged_done: number | null;
        };

        const jobRow = db
          .prepare(
            `SELECT
               SUM(CASE WHEN j.status = 'queued' THEN 1 ELSE 0 END) AS queued_jobs,
               SUM(CASE WHEN j.status = 'running' THEN 1 ELSE 0 END) AS running_jobs,
               SUM(CASE WHEN j.status = 'failed' THEN 1 ELSE 0 END) AS failed_jobs
             FROM judge_jobs j
             JOIN submissions s ON s.id = j.submission_id
             WHERE s.lab_id = ?`,
          )
          .get(labId) as {
          queued_jobs: number | null;
          running_jobs: number | null;
          failed_jobs: number | null;
        };

        const callRow = db
          .prepare(
            `SELECT
               COUNT(*) AS total_calls,
               COUNT(DISTINCT CASE WHEN status != 'cost_capped' THEN submission_id END) AS subs_reached_model,
               SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok_calls,
               SUM(CASE WHEN status IN ('http_error', 'schema_error') THEN 1 ELSE 0 END) AS err_calls,
               SUM(CASE WHEN status = 'timeout' THEN 1 ELSE 0 END) AS timeout_calls,
               SUM(CASE WHEN status = 'cost_capped' THEN 1 ELSE 0 END) AS capped_calls,
               COALESCE(SUM(cost_usd), 0) AS total_usd
             FROM model_calls
             WHERE lab_id = ?`,
          )
          .get(labId) as {
          total_calls: number;
          subs_reached_model: number;
          ok_calls: number | null;
          err_calls: number | null;
          timeout_calls: number | null;
          capped_calls: number | null;
          total_usd: number | null;
        };

        const totalSubmissions = Number(subRow.total_subs ?? 0);
        const uniqueStudents = Number(subRow.unique_students ?? 0);

        return send(res, 200, {
          labId: Number(lab.id),
          title: lab.title,
          totalSubmissions,
          uniqueStudents,
          duplicateSubmissions: Math.max(0, totalSubmissions - uniqueStudents),
          judgedDone: Number(subRow.judged_done ?? 0),
          judgedFailed: Number(jobRow.failed_jobs ?? 0),
          queuedJobs: Number(jobRow.queued_jobs ?? 0),
          runningJobs: Number(jobRow.running_jobs ?? 0),
          submissionsReachedModel: Number(callRow.subs_reached_model ?? 0),
          modelCalls: Number(callRow.total_calls ?? 0),
          modelCallsOk: Number(callRow.ok_calls ?? 0),
          modelCallsError: Number(callRow.err_calls ?? 0),
          modelCallsTimeout: Number(callRow.timeout_calls ?? 0),
          modelCallsCostCapped: Number(callRow.capped_calls ?? 0),
          modelCostUsd: Math.round(Number(callRow.total_usd ?? 0) * 1_000_000) / 1_000_000,
          costCapUsd: config.modelMaxCostUsdPerLab,
        });
      },
    ],
  ];
}
