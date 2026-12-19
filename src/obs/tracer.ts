// Lightweight request & cross-queue worker trace span recording.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { redactSensitive } from './logger.js';

export function newTraceId(): string {
  return randomBytes(16).toString('hex');
}

export interface SpanInput {
  traceId: string;
  submissionId?: number | null;
  spanName: string;
  service: 'api' | 'worker';
  status: 'ok' | 'error';
  durationMs: number;
  meta?: Record<string, unknown>;
}

let persistedSpans = 0;
const MAX_SPAN_ROWS = 20_000;

/** Records a completed execution span into `trace_spans`, ignoring closed DB handles. */
export function recordSpan(db: DatabaseSync | null, span: SpanInput): void {
  if (!db) return;
  try {
    const safeMeta = redactSensitive(span.meta ?? {});
    const subId =
      typeof span.submissionId === 'number' &&
      Number.isInteger(span.submissionId) &&
      span.submissionId > 0
        ? span.submissionId
        : null;
    db.prepare(
      `INSERT INTO trace_spans (trace_id, submission_id, span_name, service, status, duration_ms, meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      span.traceId,
      subId,
      span.spanName,
      span.service,
      span.status,
      Math.round(Math.max(0, span.durationMs) * 100) / 100,
      JSON.stringify(safeMeta),
    );
    persistedSpans += 1;
    if (persistedSpans % 200 === 0) {
      db.prepare('DELETE FROM trace_spans WHERE id <= (SELECT MAX(id) - ? FROM trace_spans)').run(
        MAX_SPAN_ROWS,
      );
    }
  } catch {
    // Do not disrupt application control flow when DB handle is closed.
  }
}
