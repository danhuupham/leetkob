// Service Level Objective (SLO) alert evaluation against live metrics snapshots.
import type { MetricsSnapshot } from './metrics.js';

export interface SloAlert {
  id: 'high-5xx-rate' | 'high-p95-latency' | 'queue-backlog';
  severity: 'warning' | 'critical';
  metric: string;
  value: number;
  threshold: number;
  message: string;
}

/** Evaluates active SLO breaches on rolling HTTP error rate, latency, and judge queue depth. */
export function evaluateSloAlerts(snapshot: MetricsSnapshot): SloAlert[] {
  const alerts: SloAlert[] = [];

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
