// Admin / OPS_READONLY_TOKEN observability endpoints: metrics, redacted logs, and trace spans.
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { extractBearerToken } from '../auth.js';
import { config } from '../config.js';
import { problem, send, type RouteEntry } from '../http.js';
import { evaluateSloAlerts } from '../obs/alerts.js';
import type { MetricsRegistry } from '../obs/metrics.js';
import type { AuthContext } from '../types.js';

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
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
        return send(res, 200, { ...snapshot, alerts });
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
        const traceId = url.searchParams.get('traceId')?.trim() || null;

        const clauses: string[] = [];
        const args: Array<string | number> = [];
        if (level && (level === 'info' || level === 'warn' || level === 'error')) {
          clauses.push('level = ?');
          args.push(level);
        }
        if (traceId) {
          clauses.push('trace_id = ?');
          args.push(traceId);
        }

        const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        args.push(limit);

        const rows = db
          .prepare(
            `SELECT id, ts, level, service, trace_id, method, path, status, duration_ms, event, meta_json
             FROM request_logs
             ${whereSql}
             ORDER BY id DESC
             LIMIT ?`,
          )
          .all(...args) as Array<{
          id: number;
          ts: string;
          level: string;
          service: string;
          trace_id: string | null;
          method: string | null;
          path: string | null;
          status: number | null;
          duration_ms: number | null;
          event: string;
          meta_json: string;
        }>;

        const logs = rows.map((r) => ({
          id: Number(r.id),
          ts: r.ts,
          level: r.level,
          service: r.service,
          traceId: r.trace_id,
          method: r.method,
          path: r.path,
          status: r.status,
          durationMs: r.duration_ms,
          event: r.event,
          meta: JSON.parse(r.meta_json || '{}') as Record<string, unknown>,
        }));

        return send(res, 200, { logs });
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
            `SELECT id, trace_id, span_name, service, status, duration_ms, meta_json, created_at
             FROM trace_spans
             WHERE trace_id = ?
             ORDER BY id ASC`,
          )
          .all(traceId) as Array<{
          id: number;
          trace_id: string;
          span_name: string;
          service: string;
          status: string;
          duration_ms: number;
          meta_json: string;
          created_at: string;
        }>;

        const logRows = db
          .prepare(
            `SELECT id, ts, level, service, method, path, status, duration_ms, event, meta_json
             FROM request_logs
             WHERE trace_id = ?
             ORDER BY id ASC`,
          )
          .all(traceId) as Array<{
          id: number;
          ts: string;
          level: string;
          service: string;
          method: string | null;
          path: string | null;
          status: number | null;
          duration_ms: number | null;
          event: string;
          meta_json: string;
        }>;

        return send(res, 200, {
          traceId,
          spans: spanRows.map((s) => ({
            id: Number(s.id),
            spanName: s.span_name,
            service: s.service,
            status: s.status,
            durationMs: s.duration_ms,
            meta: JSON.parse(s.meta_json || '{}') as Record<string, unknown>,
            createdAt: s.created_at,
          })),
          logs: logRows.map((l) => ({
            id: Number(l.id),
            ts: l.ts,
            level: l.level,
            service: l.service,
            method: l.method,
            path: l.path,
            status: l.status,
            durationMs: l.duration_ms,
            event: l.event,
            meta: JSON.parse(l.meta_json || '{}') as Record<string, unknown>,
          })),
        });
      },
    ],
  ];
}
