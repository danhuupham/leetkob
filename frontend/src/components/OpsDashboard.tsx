import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { fetchOpsLogs, fetchOpsMetrics, fetchOpsSubmissionTrace, fetchOpsTrace } from '../api';
import type { OpsLogEntry, OpsMetricsResponse, OpsTraceResponse } from '../types';
import { ActivityIcon, AlertCircleIcon } from './Icons';

interface OpsDashboardProps {
  token: string;
  readOnlyMode?: boolean;
  onExitReadOnly?: () => void;
  onStatus: (message: string, tone: 'info' | 'success' | 'error') => void;
}

function formatMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms * 10) / 10} ms`;
}

function summarizeSpanMeta(meta: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof meta.model === 'string') parts.push(`model=${meta.model}`);
  if (typeof meta.inputTokens === 'number' || typeof meta.outputTokens === 'number') {
    parts.push(`tokens=${meta.inputTokens ?? 0}in/${meta.outputTokens ?? 0}out`);
  }
  if (typeof meta.costUsd === 'number') parts.push(`cost=$${meta.costUsd.toFixed(6)}`);
  if (typeof meta.testVerdict === 'string') parts.push(`verdict=${meta.testVerdict}`);
  if (typeof meta.hardRuleDecided === 'number') {
    parts.push(`hard=${meta.hardRuleDecided}/${meta.totalConstraints ?? '?'}`);
  }
  if (typeof meta.verdictCount === 'number') parts.push(`verdicts=${meta.verdictCount}`);
  if (typeof meta.status === 'string' && meta.status !== 'ok') parts.push(`status=${meta.status}`);
  return parts.join(' · ');
}

export function OpsDashboard({
  token,
  readOnlyMode = false,
  onExitReadOnly,
  onStatus,
}: OpsDashboardProps) {
  const [metrics, setMetrics] = useState<OpsMetricsResponse | null>(null);
  const [logs, setLogs] = useState<OpsLogEntry[]>([]);
  const [levelFilter, setLevelFilter] = useState<string>('');
  const [lookupInput, setLookupInput] = useState<string>('');
  const [activeSubFilter, setActiveSubFilter] = useState<string>('');
  const [activeTraceFilter, setActiveTraceFilter] = useState<string>('');
  const [selectedTrace, setSelectedTrace] = useState<OpsTraceResponse | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [mData, lData] = await Promise.all([
        fetchOpsMetrics(token),
        fetchOpsLogs(token, {
          limit: 120,
          level: levelFilter || undefined,
          submissionId: activeSubFilter || undefined,
          traceId: activeTraceFilter || undefined,
        }),
      ]);
      setMetrics(mData);
      setLogs(lData.logs);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to load telemetry', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeSubFilter, activeTraceFilter, levelFilter, onStatus, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      void refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [autoRefresh, refresh]);

  async function inspectTrace(traceId: string) {
    try {
      const trace = await fetchOpsTrace(token, traceId);
      setSelectedTrace(trace);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to inspect trace', 'error');
    }
  }

  async function inspectSubmission(submissionId: number) {
    try {
      const trace = await fetchOpsSubmissionTrace(token, submissionId);
      setSelectedTrace(trace);
      setActiveSubFilter(String(submissionId));
      setActiveTraceFilter('');
    } catch (err) {
      onStatus(
        err instanceof Error ? err.message : `Submission #${submissionId} trace not found`,
        'error',
      );
    }
  }

  async function handleLookupSubmit(e: FormEvent) {
    e.preventDefault();
    const raw = lookupInput.trim();
    if (!raw) {
      setActiveSubFilter('');
      setActiveTraceFilter('');
      setSelectedTrace(null);
      return;
    }
    if (/^[1-9]\d*$/.test(raw)) {
      await inspectSubmission(Number(raw));
      return;
    }
    setActiveSubFilter('');
    setActiveTraceFilter(raw);
    await inspectTrace(raw);
  }

  function clearLookup() {
    setLookupInput('');
    setActiveSubFilter('');
    setActiveTraceFilter('');
    setSelectedTrace(null);
  }

  const maxSpanDuration = selectedTrace
    ? Math.max(1, ...selectedTrace.spans.map((s) => s.durationMs))
    : 1;

  return (
    <div className="workspace-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title inline-icon-text">
              <ActivityIcon />
              <span>Operations Telemetry, Traces &amp; SLO Monitor</span>
              {readOnlyMode && <span className="pill pill-accent">Read-Only Ops</span>}
            </h2>
            <p className="muted">
              Request rate &amp; errors, queue depth &amp; oldest job age, judge &amp; model
              latencies, unsure share, spend vs. cap, cross-queue traces, and SLO alert history.
            </p>
          </div>
          <div className="toolbar-row">
            <label className="inline-icon-text muted" style={{ fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              <span>Auto-refresh (5s)</span>
            </label>
            <button type="button" className="btn btn-sm" onClick={() => void refresh()}>
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
            {readOnlyMode && onExitReadOnly && (
              <button type="button" className="btn btn-sm" onClick={onExitReadOnly}>
                Exit Ops
              </button>
            )}
          </div>
        </div>
      </section>

      {metrics && metrics.alerts.length > 0 && (
        <div className="workspace-stack">
          {metrics.alerts.map((alert) => (
            <div key={alert.id} className="alert-banner" role="alert">
              <span className="inline-icon-text">
                <AlertCircleIcon />
                <strong>
                  FIRING ({alert.severity.toUpperCase()}) [{alert.id}]:
                </strong>
                <span>{alert.message}</span>
              </span>
            </div>
          ))}
        </div>
      )}

      {metrics && (
        <div className="ops-grid">
          <div className="summary-tile">
            <span className="summary-label">Request Rate &amp; Errors (5m)</span>
            <strong className="summary-value">{metrics.requestsPerMin} req/m</strong>
            <span className="muted">
              total={metrics.totalRequests} · 4xx={metrics.requestsByClass['4xx']} · 5xx=
              {metrics.requestsByClass['5xx']} ({(metrics.errorRate5xx * 100).toFixed(2)}%)
            </span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Queue Depth &amp; Oldest Age</span>
            <strong className="summary-value">
              {metrics.dbMetrics.judgeQueueDepth} queued · {metrics.dbMetrics.oldestQueuedJobAgeSec}
              s
            </strong>
            <span className="muted">
              running={metrics.dbMetrics.runningJobs} · failed={metrics.dbMetrics.failedJobs}
            </span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Judge Completion (p50 / p95)</span>
            <strong className="summary-value">
              {formatMs(metrics.dbMetrics.judgeLatencyMs.p50)} /{' '}
              {formatMs(metrics.dbMetrics.judgeLatencyMs.p95)}
            </strong>
            <span className="muted">
              n={metrics.dbMetrics.judgeLatencyMs.sampleCount} · sandbox p95=
              {formatMs(metrics.dbMetrics.sandboxLatencyMs.p95)}
            </span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">HTTP API Latency (p50 / p95)</span>
            <strong className="summary-value">
              {metrics.latencyMs.p50} / {metrics.latencyMs.p95} ms
            </strong>
            <span className="muted">p99: {metrics.latencyMs.p99} ms</span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Model Calls &amp; Latency</span>
            <strong className="summary-value">
              {metrics.dbMetrics.modelCallsTotal} calls (avg{' '}
              {formatMs(metrics.dbMetrics.modelLatencyMs.avg)})
            </strong>
            <span className="muted">
              ok={metrics.dbMetrics.modelCallsOk} · err={metrics.dbMetrics.modelCallsError} ·
              timeout={metrics.dbMetrics.modelCallsTimeout} · capped=
              {metrics.dbMetrics.modelCallsCostCapped}
            </span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Unsure Verdict Share</span>
            <strong className="summary-value">
              {(metrics.dbMetrics.unsureShare * 100).toFixed(1)}%
            </strong>
            <span className="muted">
              {metrics.dbMetrics.verdictsUnsure} / {metrics.dbMetrics.verdictsTotal} verdicts
              (target &lt;= 20%)
            </span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Model Spend vs. Lab Cap</span>
            <strong className="summary-value">${metrics.dbMetrics.modelCostUsd.toFixed(6)}</strong>
            <span className="muted">
              Cap: ${metrics.dbMetrics.modelCostCapPerLabUsd.toFixed(2)}/lab · $5.00/mo provider cap
            </span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">SLO Status</span>
            <strong className="summary-value">
              {metrics.alerts.length === 0 ? 'ALL OK' : `${metrics.alerts.length} FIRING`}
            </strong>
            <span className="muted">
              {metrics.alertHistory.length} historical transition(s) recorded
            </span>
          </div>
        </div>
      )}

      {/* Search Logs & Trace by Submission ID or Trace ID */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Find Logs &amp; End-to-End Trace by Submission ID</h3>
            <p className="muted">
              Enter a numeric submission ID (e.g. <code>42</code>) or hex trace ID to inspect every
              structured log line and its cross-queue waterfall trace.
            </p>
          </div>
        </div>
        <form className="toolbar-row" onSubmit={(e) => void handleLookupSubmit(e)}>
          <input
            aria-label="Submission ID or Trace ID"
            className="input"
            style={{ maxWidth: '320px' }}
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Submission ID (e.g. 4) or Trace ID"
          />
          <button type="submit" className="btn btn-primary btn-sm">
            Lookup trace &amp; logs
          </button>
          {(activeSubFilter || activeTraceFilter || selectedTrace) && (
            <button type="button" className="btn btn-sm" onClick={clearLookup}>
              Clear filter
            </button>
          )}
        </form>
      </section>

      {selectedTrace && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                {selectedTrace.submissionId
                  ? `Submission #${selectedTrace.submissionId} Trace`
                  : `Trace ${selectedTrace.traceId}`}
              </h3>
              <p className="muted">
                traceId={selectedTrace.traceId ?? 'n/a'}
                {selectedTrace.testVerdict ? ` · verdict=${selectedTrace.testVerdict}` : ''}
                {selectedTrace.judgeStatus ? ` · status=${selectedTrace.judgeStatus}` : ''}
              </p>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedTrace(null)}>
              Close
            </button>
          </div>

          {selectedTrace.spans.length === 0 ? (
            <p className="muted">No spans recorded for this trace yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Span</th>
                    <th>Service</th>
                    <th>Status</th>
                    <th>Duration</th>
                    <th>Timeline</th>
                    <th>Details (Model / Tokens / Cost)</th>
                    <th>UTC Time</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedTrace.spans.map((s) => {
                    const widthPct = Math.max(
                      4,
                      Math.min(100, Math.round((s.durationMs / maxSpanDuration) * 100)),
                    );
                    const detailText = summarizeSpanMeta(s.meta);
                    return (
                      <tr key={s.id}>
                        <td>
                          <code>{s.spanName}</code>
                        </td>
                        <td>{s.service}</td>
                        <td>
                          <span
                            className={
                              s.status === 'error' ? 'pill pill-danger' : 'pill pill-success'
                            }
                          >
                            {s.status}
                          </span>
                        </td>
                        <td>{formatMs(s.durationMs)}</td>
                        <td style={{ minWidth: '140px' }}>
                          <div className="trace-bar-track">
                            <div
                              className={`trace-bar-fill ${s.service === 'worker' ? 'is-worker' : ''}`}
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="muted" style={{ fontSize: '0.8rem' }}>
                          {detailText || '-'}
                        </td>
                        <td>{s.createdAt} UTC</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Per-Lab Model Spend vs Cap */}
      {metrics && metrics.dbMetrics.labSpend.length > 0 && (
        <section className="card">
          <h3 className="card-title">
            Per-Lab Model Spend vs. ${metrics.dbMetrics.modelCostCapPerLabUsd.toFixed(2)} Cap
          </h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Lab</th>
                  <th>Spent (USD)</th>
                  <th>Cap (USD)</th>
                  <th>Utilization</th>
                </tr>
              </thead>
              <tbody>
                {metrics.dbMetrics.labSpend.map((lab) => (
                  <tr key={lab.labId}>
                    <td>
                      #{lab.labId} · {lab.title}
                    </td>
                    <td>${lab.costSpentUsd.toFixed(6)}</td>
                    <td>${lab.capUsd.toFixed(2)}</td>
                    <td style={{ minWidth: '160px' }}>
                      <div className="toolbar-row">
                        <div className="trace-bar-track" style={{ flex: 1 }}>
                          <div
                            className={`trace-bar-fill ${lab.pctOfCap >= 80 ? 'is-danger' : ''}`}
                            style={{ width: `${Math.min(100, Math.max(2, lab.pctOfCap))}%` }}
                          />
                        </div>
                        <span className="muted">{lab.pctOfCap.toFixed(2)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SLO Definitions & Alert History */}
      {metrics && (
        <section className="card">
          <h3 className="card-title">Service Level Objectives (SLOs) &amp; Alert History</h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>SLO</th>
                  <th>Objective</th>
                  <th>Threshold</th>
                  <th>Current Status</th>
                </tr>
              </thead>
              <tbody>
                {metrics.sloDefinitions.map((slo) => {
                  const firing = metrics.alerts.find((a) => a.id === slo.id);
                  return (
                    <tr key={slo.id}>
                      <td>
                        <strong>{slo.name}</strong>
                      </td>
                      <td>{slo.objective}</td>
                      <td>
                        <code>{slo.thresholdLabel}</code>
                      </td>
                      <td>
                        <span className={firing ? 'pill pill-danger' : 'pill pill-success'}>
                          {firing ? 'FIRING' : 'OK'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <h4 className="section-heading" style={{ marginTop: '1rem' }}>
            Persisted Alert History ({metrics.alertHistory.length})
          </h4>
          {metrics.alertHistory.length === 0 ? (
            <p className="muted">No SLO alert transitions have fired yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Time (UTC)</th>
                    <th>Alert</th>
                    <th>Status</th>
                    <th>Severity</th>
                    <th>Observed / Threshold</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.alertHistory.map((ev) => (
                    <tr key={ev.id}>
                      <td>{ev.firedAt} UTC</td>
                      <td>
                        <code>{ev.alertId}</code>
                      </td>
                      <td>
                        <span
                          className={
                            ev.status === 'firing' ? 'pill pill-danger' : 'pill pill-success'
                          }
                        >
                          {ev.status}
                        </span>
                      </td>
                      <td>{ev.severity}</td>
                      <td>
                        {ev.observedValue} / {ev.thresholdValue}
                      </td>
                      <td>{ev.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Structured Logs Table */}
      <section className="card">
        <div className="card-header">
          <h3 className="card-title">
            Structured Request &amp; Worker Logs ({logs.length})
            {activeSubFilter ? ` — Submission #${activeSubFilter}` : ''}
            {activeTraceFilter ? ` — Trace ${activeTraceFilter.slice(0, 12)}` : ''}
          </h3>
          <div className="toolbar-row">
            <select
              aria-label="Filter log level"
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
            >
              <option value="">All levels</option>
              <option value="info">info</option>
              <option value="warn">warn</option>
              <option value="error">error</option>
            </select>
          </div>
        </div>
        {logs.length === 0 ? (
          <p className="muted">No structured logs matched the current filter.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time (UTC)</th>
                  <th>Level</th>
                  <th>Service</th>
                  <th>Sub ID</th>
                  <th>Event</th>
                  <th>Request / Detail</th>
                  <th>Duration</th>
                  <th>Trace</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.ts.replace('T', ' ').slice(0, 19)}</td>
                    <td>
                      <span
                        className={
                          entry.level === 'error'
                            ? 'pill pill-danger'
                            : entry.level === 'warn'
                              ? 'pill pill-warn'
                              : 'pill'
                        }
                      >
                        {entry.level}
                      </span>
                    </td>
                    <td>{entry.service}</td>
                    <td>
                      {entry.submissionId ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void inspectSubmission(entry.submissionId!)}
                        >
                          #{entry.submissionId}
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td>
                      <code>{entry.event}</code>
                    </td>
                    <td>
                      {entry.method
                        ? `${entry.method} ${entry.path ?? ''} (${entry.status ?? '-'})`
                        : summarizeSpanMeta(entry.meta) ||
                          (typeof entry.meta.message === 'string' ? entry.meta.message : '-')}
                    </td>
                    <td>{entry.durationMs !== null ? formatMs(entry.durationMs) : '-'}</td>
                    <td>
                      {entry.traceId ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void inspectTrace(entry.traceId!)}
                        >
                          {entry.traceId.slice(0, 8)}...
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
