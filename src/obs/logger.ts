// Structured JSON logger with automatic redaction of credentials and tokens.
import type { DatabaseSync } from 'node:sqlite';

const SENSITIVE_KEY_RE = /(?:password|secret|token|authorization|cookie|api[-_]?key|credential)/i;
const SENSITIVE_VALUE_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]'],
  [/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]'],
  [/lk_live_[A-Za-z0-9]{8,}/g, '[REDACTED_KEY]'],
  [/\bses_[0-9a-f]{16,}/gi, '[REDACTED_SESSION]'],
  [/\btok-[A-Za-z0-9_-]{3,}/gi, '[REDACTED_TOKEN]'],
  [/gh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED_GH_TOKEN]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]'],
];

function redactString(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Recursively redacts sensitive keys and token/credential substrings before logging. */
export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitive(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export interface LogRecordInput {
  level: 'info' | 'warn' | 'error';
  service: 'api' | 'worker' | 'ops';
  event: string;
  traceId?: string | null;
  method?: string | null;
  path?: string | null;
  status?: number | null;
  durationMs?: number | null;
  meta?: Record<string, unknown>;
  emitStdout?: boolean;
}

let persistedLogs = 0;
const MAX_LOG_ROWS = 10_000;

/** Emits a structured single-line log and persists non-closed-DB records into `request_logs`. */
export function writeStructuredLog(db: DatabaseSync | null, input: LogRecordInput): string {
  const safeMeta = (redactSensitive(input.meta ?? {}) ?? {}) as Record<string, unknown>;
  const safePath = input.path ? redactString(input.path) : null;
  const safeEvent = redactString(input.event);
  const payload = {
    ts: new Date().toISOString(),
    level: input.level,
    service: input.service,
    traceId: input.traceId ?? null,
    method: input.method ?? null,
    path: safePath,
    status: input.status ?? null,
    durationMs:
      input.durationMs !== undefined && input.durationMs !== null
        ? Math.round(input.durationMs * 100) / 100
        : null,
    event: safeEvent,
    meta: safeMeta,
  };
  const line = JSON.stringify(payload);

  const shouldStdout =
    input.emitStdout ?? (process.env.NODE_ENV !== 'test' || process.env.OBS_LOG_STDOUT === '1');
  if (shouldStdout) {
    console.log(line);
  }

  if (db) {
    try {
      db.prepare(
        `INSERT INTO request_logs
           (level, service, trace_id, method, path, status, duration_ms, event, meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        payload.level,
        payload.service,
        payload.traceId,
        payload.method,
        payload.path,
        payload.status,
        payload.durationMs,
        payload.event,
        JSON.stringify(payload.meta),
      );
      persistedLogs += 1;
      if (persistedLogs % 200 === 0) {
        db.prepare(
          'DELETE FROM request_logs WHERE id <= (SELECT MAX(id) - ? FROM request_logs)',
        ).run(MAX_LOG_ROWS);
      }
    } catch {
      // Never fail request handling if the DB handle is closing/closed.
    }
  }

  return line;
}
