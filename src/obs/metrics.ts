// Rolling-window HTTP telemetry and SQLite queue/judge/model metrics aggregator.
import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';

const WINDOW_MS = 5 * 60 * 1000;
const MAX_SAMPLES = 20_000;

interface RequestSample {
  ts: number;
  status: number;
  durationMs: number;
}

export interface LabSpendEntry {
  labId: number;
  title: string;
  costSpentUsd: number;
  capUsd: number;
  pctOfCap: number;
}

export interface MetricsSnapshot {
  windowSec: number;
  totalRequests: number;
  requestsPerMin: number;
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
    oldestQueuedJobAgeSec: number;
    judgeLatencyMs: {
      p50: number;
      p95: number;
      p99: number;
      sampleCount: number;
    };
    recentJudgeLatency15mMs: {
      p50: number;
      p95: number;
      sampleCount: number;
    };
    sandboxLatencyMs: {
      p50: number;
      p95: number;
      sampleCount: number;
    };
    modelCallsTotal: number;
    modelCallsOk: number;
    modelCallsError: number;
    modelCallsTimeout: number;
    modelCallsCostCapped: number;
    modelLatencyMs: {
      avg: number;
      p50: number;
      p95: number;
    };
    modelCostUsd: number;
    modelCostCapPerLabUsd: number;
    verdictsTotal: number;
    verdictsUnsure: number;
    unsureShare: number;
    labSpend: LabSpendEntry[];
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
    const requestsPerMin = Math.round((total / (WINDOW_MS / 60_000)) * 100) / 100;
    const capUsd = config.modelMaxCostUsdPerLab;

    const dbMetrics: MetricsSnapshot['dbMetrics'] = {
      judgeQueueDepth: 0,
      runningJobs: 0,
      failedJobs: 0,
      oldestQueuedJobAgeSec: 0,
      judgeLatencyMs: { p50: 0, p95: 0, p99: 0, sampleCount: 0 },
      recentJudgeLatency15mMs: { p50: 0, p95: 0, sampleCount: 0 },
      sandboxLatencyMs: { p50: 0, p95: 0, sampleCount: 0 },
      modelCallsTotal: 0,
      modelCallsOk: 0,
      modelCallsError: 0,
      modelCallsTimeout: 0,
      modelCallsCostCapped: 0,
      modelLatencyMs: { avg: 0, p50: 0, p95: 0 },
      modelCostUsd: 0,
      modelCostCapPerLabUsd: capUsd,
      verdictsTotal: 0,
      verdictsUnsure: 0,
      unsureShare: 0,
      labSpend: [],
    };

    if (db) {
      try {
        const qRow = db
          .prepare(
            `SELECT
               SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued_cnt,
               SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running_cnt,
               SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_cnt,
               MAX(CASE WHEN status = 'queued' THEN MAX(0, (julianday('now') - julianday(enqueued_at)) * 86400.0) ELSE 0 END) AS oldest_age_sec
             FROM judge_jobs`,
          )
          .get() as
          | {
              queued_cnt: number | null;
              running_cnt: number | null;
              failed_cnt: number | null;
              oldest_age_sec: number | null;
            }
          | undefined;
        dbMetrics.judgeQueueDepth = Number(qRow?.queued_cnt ?? 0);
        dbMetrics.runningJobs = Number(qRow?.running_cnt ?? 0);
        dbMetrics.failedJobs = Number(qRow?.failed_cnt ?? 0);
        dbMetrics.oldestQueuedJobAgeSec = Math.round(Number(qRow?.oldest_age_sec ?? 0) * 10) / 10;

        const judgeRows = db
          .prepare(
            `SELECT
               CASE
                 WHEN j.finished_at IS NOT NULL THEN MAX(0, (julianday(j.finished_at) - julianday(j.enqueued_at)) * 86400000.0)
                 ELSE 0
               END AS wall_ms,
               (SELECT COALESCE(SUM(ts.duration_ms), 0)
                  FROM trace_spans ts
                 WHERE ts.submission_id = j.submission_id
                   AND ts.span_name IN ('queue.wait', 'worker.judge')) AS span_ms,
               (j.finished_at >= datetime('now', '-15 minutes')) AS is_recent
             FROM judge_jobs j
             WHERE j.status = 'done' AND j.finished_at IS NOT NULL
             ORDER BY j.id DESC
             LIMIT 200`,
          )
          .all() as Array<{ wall_ms: number; span_ms: number; is_recent: number }>;

        const allJudgeMs: number[] = [];
        const recentJudgeMs: number[] = [];
        for (const r of judgeRows) {
          const d =
            r.span_ms > 0 ? Math.max(Number(r.span_ms), Number(r.wall_ms)) : Number(r.wall_ms);
          if (Number.isFinite(d) && d >= 0) {
            allJudgeMs.push(d);
            if (r.is_recent) recentJudgeMs.push(d);
          }
        }
        allJudgeMs.sort((a, b) => a - b);
        recentJudgeMs.sort((a, b) => a - b);
        dbMetrics.judgeLatencyMs = {
          p50: computePercentile(allJudgeMs, 50),
          p95: computePercentile(allJudgeMs, 95),
          p99: computePercentile(allJudgeMs, 99),
          sampleCount: allJudgeMs.length,
        };
        dbMetrics.recentJudgeLatency15mMs = {
          p50: computePercentile(recentJudgeMs, 50),
          p95: computePercentile(recentJudgeMs, 95),
          sampleCount: recentJudgeMs.length,
        };

        const sandboxRows = db
          .prepare(
            `SELECT duration_ms
             FROM trace_spans
             WHERE span_name = 'sandbox.run'
             ORDER BY id DESC
             LIMIT 200`,
          )
          .all() as Array<{ duration_ms: number }>;
        const sandboxMs = sandboxRows
          .map((r) => Number(r.duration_ms))
          .filter((v) => Number.isFinite(v) && v >= 0)
          .sort((a, b) => a - b);
        dbMetrics.sandboxLatencyMs = {
          p50: computePercentile(sandboxMs, 50),
          p95: computePercentile(sandboxMs, 95),
          sampleCount: sandboxMs.length,
        };

        const mRow = db
          .prepare(
            `SELECT
               COUNT(*) AS cnt,
               SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok_cnt,
               SUM(CASE WHEN status IN ('http_error', 'schema_error') THEN 1 ELSE 0 END) AS err_cnt,
               SUM(CASE WHEN status = 'timeout' THEN 1 ELSE 0 END) AS timeout_cnt,
               SUM(CASE WHEN status = 'cost_capped' THEN 1 ELSE 0 END) AS cap_cnt,
               COALESCE(AVG(CASE WHEN status != 'cost_capped' THEN latency_ms END), 0) AS avg_lat,
               COALESCE(SUM(cost_usd), 0) AS total_usd
             FROM model_calls`,
          )
          .get() as
          | {
              cnt: number;
              ok_cnt: number | null;
              err_cnt: number | null;
              timeout_cnt: number | null;
              cap_cnt: number | null;
              avg_lat: number | null;
              total_usd: number | null;
            }
          | undefined;
        dbMetrics.modelCallsTotal = Number(mRow?.cnt ?? 0);
        dbMetrics.modelCallsOk = Number(mRow?.ok_cnt ?? 0);
        dbMetrics.modelCallsError = Number(mRow?.err_cnt ?? 0);
        dbMetrics.modelCallsTimeout = Number(mRow?.timeout_cnt ?? 0);
        dbMetrics.modelCallsCostCapped = Number(mRow?.cap_cnt ?? 0);
        dbMetrics.modelCostUsd = Math.round(Number(mRow?.total_usd ?? 0) * 1_000_000) / 1_000_000;

        const mLatRows = db
          .prepare(
            `SELECT latency_ms
             FROM model_calls
             WHERE status != 'cost_capped'
             ORDER BY id DESC
             LIMIT 200`,
          )
          .all() as Array<{ latency_ms: number }>;
        const mLats = mLatRows
          .map((r) => Number(r.latency_ms))
          .filter((v) => Number.isFinite(v) && v >= 0)
          .sort((a, b) => a - b);
        dbMetrics.modelLatencyMs = {
          avg: Math.round(Number(mRow?.avg_lat ?? 0) * 100) / 100,
          p50: computePercentile(mLats, 50),
          p95: computePercentile(mLats, 95),
        };

        const vRow = db
          .prepare(
            `SELECT
               COUNT(*) AS total_cnt,
               SUM(CASE WHEN verdict = 'unsure' THEN 1 ELSE 0 END) AS unsure_cnt
             FROM constraint_verdicts`,
          )
          .get() as { total_cnt: number; unsure_cnt: number | null } | undefined;
        dbMetrics.verdictsTotal = Number(vRow?.total_cnt ?? 0);
        dbMetrics.verdictsUnsure = Number(vRow?.unsure_cnt ?? 0);
        dbMetrics.unsureShare =
          dbMetrics.verdictsTotal > 0
            ? Math.round((dbMetrics.verdictsUnsure / dbMetrics.verdictsTotal) * 10_000) / 10_000
            : 0;

        const spendRows = db
          .prepare(
            `SELECT id, title, cost_spent_usd
             FROM labs
             WHERE cost_spent_usd > 0
             ORDER BY cost_spent_usd DESC, id DESC
             LIMIT 10`,
          )
          .all() as Array<{ id: number; title: string; cost_spent_usd: number }>;
        dbMetrics.labSpend = spendRows.map((r) => {
          const spent = Math.round(Number(r.cost_spent_usd) * 1_000_000) / 1_000_000;
          return {
            labId: Number(r.id),
            title: r.title,
            costSpentUsd: spent,
            capUsd,
            pctOfCap: capUsd > 0 ? Math.round((spent / capUsd) * 10_000) / 100 : 0,
          };
        });
      } catch {
        // Ignore if DB handle is closed.
      }
    }

    return {
      windowSec: WINDOW_MS / 1000,
      totalRequests: total,
      requestsPerMin,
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
