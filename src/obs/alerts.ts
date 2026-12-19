// Service Level Objective (SLO) alert evaluation and SQLite alert-history persistence.
import type { DatabaseSync } from 'node:sqlite';
import { writeStructuredLog } from './logger.js';
import type { MetricsSnapshot } from './metrics.js';

export type SloAlertId =
  'judge-p95-latency' | 'queue-wait-age' | 'high-5xx-rate' | 'high-p95-latency' | 'queue-backlog';

export interface SloAlert {
  id: SloAlertId;
  severity: 'warning' | 'critical';
  metric: string;
  value: number;
  threshold: number;
  message: string;
}

export interface SloDefinition {
  id: SloAlertId;
  name: string;
  objective: string;
  thresholdLabel: string;
}

export interface AlertEventRecord {
  id: number;
  alertId: SloAlertId;
  sloName: string;
  severity: 'warning' | 'critical';
  status: 'firing' | 'resolved';
  observedValue: number;
  thresholdValue: number;
  detail: string;
  traceId: string | null;
  firedAt: string;
}

export const SLO_DEFINITIONS: readonly SloDefinition[] = Object.freeze([
  {
    id: 'judge-p95-latency',
    name: 'Judge p95 Completion Time',
    objective: '95% of submissions reach a final judge result within 60 seconds (15m window)',
    thresholdLabel: '<= 60s (60,000 ms)',
  },
  {
    id: 'queue-wait-age',
    name: 'Queue Oldest Job Age',
    objective: 'Oldest queued judge job waits less than 45 seconds before claiming',
    thresholdLabel: '<= 45s',
  },
  {
    id: 'queue-backlog',
    name: 'Judge Queue Backlog',
    objective: 'Pending judge queue depth stays at or below 50 queued submissions',
    thresholdLabel: '<= 50 jobs',
  },
  {
    id: 'high-5xx-rate',
    name: 'HTTP 5xx Availability',
    objective: 'HTTP 5xx error rate stays under 5% over rolling 5m window (min 20 requests)',
    thresholdLabel: '<= 5%',
  },
  {
    id: 'high-p95-latency',
    name: 'HTTP API p95 Latency',
    objective: 'API p95 request latency stays under 5,000 ms over rolling 5m window',
    thresholdLabel: '<= 5,000 ms',
  },
]);

const SLO_NAME_BY_ID = new Map<SloAlertId, string>(SLO_DEFINITIONS.map((d) => [d.id, d.name]));

/** Evaluates active SLO breaches on judge latency, queue wait age, queue depth, HTTP 5xx, and API latency. */
export function evaluateSloAlerts(snapshot: MetricsSnapshot): SloAlert[] {
  const alerts: SloAlert[] = [];

  const recentJudge = snapshot.dbMetrics.recentJudgeLatency15mMs;
  if (recentJudge && recentJudge.sampleCount >= 1 && recentJudge.p95 > 60_000) {
    alerts.push({
      id: 'judge-p95-latency',
      severity: recentJudge.p95 > 120_000 ? 'critical' : 'warning',
      metric: 'dbMetrics.recentJudgeLatency15mMs.p95',
      value: recentJudge.p95,
      threshold: 60_000,
      message: `Judge p95 completion time ${(recentJudge.p95 / 1000).toFixed(1)}s exceeds 60s SLO (${recentJudge.sampleCount} completed jobs in 15m)`,
    });
  }

  const oldestAge = snapshot.dbMetrics.oldestQueuedJobAgeSec ?? 0;
  if (oldestAge > 45) {
    alerts.push({
      id: 'queue-wait-age',
      severity: oldestAge > 120 ? 'critical' : 'warning',
      metric: 'dbMetrics.oldestQueuedJobAgeSec',
      value: oldestAge,
      threshold: 45,
      message: `Oldest queued judge job age ${oldestAge.toFixed(1)}s exceeds 45s SLO threshold`,
    });
  }

  if (snapshot.totalRequests >= 20 && snapshot.errorRate5xx > 0.05) {
    alerts.push({
      id: 'high-5xx-rate',
      severity: 'critical',
      metric: 'errorRate5xx',
      value: snapshot.errorRate5xx,
      threshold: 0.05,
      message: `HTTP 5xx error rate ${(snapshot.errorRate5xx * 100).toFixed(2)}% exceeds 5% SLO (${snapshot.requestsByClass['5xx']}/${snapshot.totalRequests} requests)`,
    });
  }

  if (snapshot.totalRequests >= 1 && snapshot.latencyMs.p95 > 5000) {
    alerts.push({
      id: 'high-p95-latency',
      severity: 'warning',
      metric: 'latencyMs.p95',
      value: snapshot.latencyMs.p95,
      threshold: 5000,
      message: `API p95 latency ${snapshot.latencyMs.p95}ms exceeds 5000ms threshold`,
    });
  }

  if (snapshot.dbMetrics.judgeQueueDepth > 50) {
    alerts.push({
      id: 'queue-backlog',
      severity: 'warning',
      metric: 'dbMetrics.judgeQueueDepth',
      value: snapshot.dbMetrics.judgeQueueDepth,
      threshold: 50,
      message: `Judge queue depth (${snapshot.dbMetrics.judgeQueueDepth}) exceeds 50 queued jobs`,
    });
  }

  return alerts;
}

/**
 * Persists alert firing/resolution state transitions into `alert_events` and emits
 * matching structured `slo.alert.firing` / `slo.alert.resolved` log lines.
 */
export function recordSloAlertTransitions(
  db: DatabaseSync | null,
  activeAlerts: SloAlert[],
  traceId?: string | null,
): AlertEventRecord[] {
  if (!db) return [];
  const emitted: AlertEventRecord[] = [];

  try {
    const latestRows = db
      .prepare(
        `SELECT ae.alert_id, ae.status, ae.severity, ae.threshold_value
         FROM alert_events ae
         INNER JOIN (
           SELECT alert_id, MAX(id) AS max_id
           FROM alert_events
           GROUP BY alert_id
         ) latest ON latest.max_id = ae.id`,
      )
      .all() as Array<{
      alert_id: SloAlertId;
      status: 'firing' | 'resolved';
      severity: 'warning' | 'critical';
      threshold_value: number;
    }>;

    const latestById = new Map(latestRows.map((r) => [r.alert_id, r]));
    const activeById = new Map(activeAlerts.map((a) => [a.id, a]));

    const insertStmt = db.prepare(
      `INSERT INTO alert_events
         (alert_id, slo_name, severity, status, observed_value, threshold_value, detail, trace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id, alert_id, slo_name, severity, status, observed_value, threshold_value, detail, trace_id, fired_at`,
    );

    for (const alert of activeAlerts) {
      const prev = latestById.get(alert.id);
      if (prev?.status === 'firing') continue;

      const sloName = SLO_NAME_BY_ID.get(alert.id) ?? alert.id;
      const inserted = insertStmt.get(
        alert.id,
        sloName,
        alert.severity,
        'firing',
        alert.value,
        alert.threshold,
        alert.message,
        traceId ?? null,
      ) as {
        id: number;
        alert_id: SloAlertId;
        slo_name: string;
        severity: 'warning' | 'critical';
        status: 'firing' | 'resolved';
        observed_value: number;
        threshold_value: number;
        detail: string;
        trace_id: string | null;
        fired_at: string;
      };

      const record: AlertEventRecord = {
        id: Number(inserted.id),
        alertId: inserted.alert_id,
        sloName: inserted.slo_name,
        severity: inserted.severity,
        status: inserted.status,
        observedValue: Number(inserted.observed_value),
        thresholdValue: Number(inserted.threshold_value),
        detail: inserted.detail,
        traceId: inserted.trace_id,
        firedAt: inserted.fired_at,
      };
      emitted.push(record);

      writeStructuredLog(db, {
        level: 'warn',
        service: 'ops',
        traceId: traceId ?? null,
        event: 'slo.alert.firing',
        meta: {
          alertId: alert.id,
          sloName,
          severity: alert.severity,
          metric: alert.metric,
          value: alert.value,
          threshold: alert.threshold,
          message: alert.message,
        },
      });
    }

    for (const [alertId, prev] of latestById.entries()) {
      if (prev.status !== 'firing' || activeById.has(alertId)) continue;

      const sloName = SLO_NAME_BY_ID.get(alertId) ?? alertId;
      const detail = `${sloName} returned within SLO threshold`;
      const inserted = insertStmt.get(
        alertId,
        sloName,
        prev.severity,
        'resolved',
        0,
        prev.threshold_value,
        detail,
        traceId ?? null,
      ) as {
        id: number;
        alert_id: SloAlertId;
        slo_name: string;
        severity: 'warning' | 'critical';
        status: 'firing' | 'resolved';
        observed_value: number;
        threshold_value: number;
        detail: string;
        trace_id: string | null;
        fired_at: string;
      };

      const record: AlertEventRecord = {
        id: Number(inserted.id),
        alertId: inserted.alert_id,
        sloName: inserted.slo_name,
        severity: inserted.severity,
        status: inserted.status,
        observedValue: Number(inserted.observed_value),
        thresholdValue: Number(inserted.threshold_value),
        detail: inserted.detail,
        traceId: inserted.trace_id,
        firedAt: inserted.fired_at,
      };
      emitted.push(record);

      writeStructuredLog(db, {
        level: 'info',
        service: 'ops',
        traceId: traceId ?? null,
        event: 'slo.alert.resolved',
        meta: { alertId, sloName, message: detail },
      });
    }
  } catch {
    // Ignore DB errors when handle is closing/closed.
  }

  return emitted;
}

/** Returns recent persisted SLO alert state transitions ordered newest-first. */
export function listAlertHistory(db: DatabaseSync | null, limit = 50): AlertEventRecord[] {
  if (!db) return [];
  try {
    const rows = db
      .prepare(
        `SELECT id, alert_id, slo_name, severity, status, observed_value, threshold_value, detail, trace_id, fired_at
         FROM alert_events
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{
      id: number;
      alert_id: SloAlertId;
      slo_name: string;
      severity: 'warning' | 'critical';
      status: 'firing' | 'resolved';
      observed_value: number;
      threshold_value: number;
      detail: string;
      trace_id: string | null;
      fired_at: string;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      alertId: r.alert_id,
      sloName: r.slo_name,
      severity: r.severity,
      status: r.status,
      observedValue: Number(r.observed_value),
      thresholdValue: Number(r.threshold_value),
      detail: r.detail,
      traceId: r.trace_id,
      firedAt: r.fired_at,
    }));
  } catch {
    return [];
  }
}
