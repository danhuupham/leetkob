// Rolling-window HTTP telemetry and SQLite queue/model metrics aggregator.
import type { DatabaseSync } from 'node:sqlite';

const WINDOW_MS = 5 * 60 * 1000;
const MAX_SAMPLES = 20_000;

interface RequestSample {
  ts: number;
  status: number;
  durationMs: number;
}

export interface MetricsSnapshot {
  windowSec: number;
  totalRequests: number;
  requestsByClass: {
    '2xx': number;
    '3xx': number;
    '4xx': number;
    '5xx': number;
  };
  errorRate5xx: number;
  latencyMs: {
    p50: number;
    p95: number;
    p99: number;
  };
  dbMetrics: {
    judgeQueueDepth: number;
    runningJobs: number;
    failedJobs: number;
    modelCallsTotal: number;
    modelCostUsd: number;
  };
}

/** Computes a nearest-rank percentile (0..100) on a non-empty or empty sorted slice. */
export function computePercentile(sortedAsc: number[], pct: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return Math.round(sortedAsc[0] * 100) / 100;
  const idx = Math.ceil((pct / 100) * sortedAsc.length) - 1;
  const clamped = Math.max(0, Math.min(sortedAsc.length - 1, idx));
  return Math.round(sortedAsc[clamped] * 100) / 100;
}

export class MetricsRegistry {
  private readonly samples: RequestSample[] = [];

  recordHttp(status: number, durationMs: number, now = Date.now()): void {
    this.samples.push({ ts: now, status, durationMs });
    this.prune(now);
  }

  private prune(now: number): void {
    const cutoff = now - WINDOW_MS;
    if (this.samples.length > 0 && this.samples[0].ts < cutoff) {
      let firstActive = 0;
      while (firstActive < this.samples.length && this.samples[firstActive].ts < cutoff) {
        firstActive += 1;
      }
      if (firstActive >= this.samples.length) {
        this.samples.length = 0;
      } else {
        this.samples.splice(0, firstActive);
      }
    }
    if (this.samples.length > MAX_SAMPLES) {
      this.samples.splice(0, this.samples.length - MAX_SAMPLES);
    }
  }

  snapshot(db: DatabaseSync | null, now = Date.now()): MetricsSnapshot {
    this.prune(now);
    const byClass = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
    const durations: number[] = [];

    for (const s of this.samples) {
      durations.push(s.durationMs);
      if (s.status >= 500) byClass['5xx'] += 1;
      else if (s.status >= 400) byClass['4xx'] += 1;
      else if (s.status >= 300) byClass['3xx'] += 1;
      else if (s.status >= 200) byClass['2xx'] += 1;
    }

    durations.sort((a, b) => a - b);
    const total = this.samples.length;
    const errorRate5xx = total > 0 ? Math.round((byClass['5xx'] / total) * 10_000) / 10_000 : 0;

    const dbMetrics = {
      judgeQueueDepth: 0,
      runningJobs: 0,
      failedJobs: 0,
      modelCallsTotal: 0,
      modelCostUsd: 0,
    };

    if (db) {
      try {
        const qRow = db
          .prepare(
            `SELECT
               SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued_cnt,
               SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running_cnt,
               SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_cnt
             FROM judge_jobs`,
          )
          .get() as
          | { queued_cnt: number | null; running_cnt: number | null; failed_cnt: number | null }
          | undefined;
        dbMetrics.judgeQueueDepth = Number(qRow?.queued_cnt ?? 0);
        dbMetrics.runningJobs = Number(qRow?.running_cnt ?? 0);
        dbMetrics.failedJobs = Number(qRow?.failed_cnt ?? 0);

        const mRow = db
          .prepare(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(cost_usd), 0) AS total_usd FROM model_calls',
          )
          .get() as { cnt: number; total_usd: number } | undefined;
        dbMetrics.modelCallsTotal = Number(mRow?.cnt ?? 0);
        dbMetrics.modelCostUsd = Math.round(Number(mRow?.total_usd ?? 0) * 1_000_000) / 1_000_000;
      } catch {
        // Ignore if DB handle is closed.
      }
    }

    return {
      windowSec: WINDOW_MS / 1000,
      totalRequests: total,
      requestsByClass: byClass,
      errorRate5xx,
      latencyMs: {
        p50: computePercentile(durations, 50),
        p95: computePercentile(durations, 95),
        p99: computePercentile(durations, 99),
      },
      dbMetrics,
    };
  }
}
