import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ApiError,
  fetchOpsLogs,
  fetchOpsMetrics,
  fetchOpsSubmissionTrace,
  fetchOpsTrace,
} from '../api';
import type { OpsLogEntry, OpsMetricsResponse, OpsTraceResponse } from '../types';
import { copyToClipboard } from '../utils';
import {
  ActivityIcon,
  AlertCircleIcon,
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  RefreshIcon,
  SearchIcon,
} from './Icons';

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
  const [serviceFilter, setServiceFilter] = useState<string>('');
  const [logTextQuery, setLogTextQuery] = useState<string>('');
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [copiedLogId, setCopiedLogId] = useState<number | null>(null);
  const [lookupInput, setLookupInput] = useState<string>('');
  const [activeSubFilter, setActiveSubFilter] = useState<string>('');
  const [activeTraceFilter, setActiveTraceFilter] = useState<string>('');
  const [selectedTrace, setSelectedTrace] = useState<OpsTraceResponse | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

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
      setLastUpdated(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAutoRefresh(false);
      }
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

  const visibleLogs = useMemo(() => {
    const q = logTextQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (serviceFilter && entry.service !== serviceFilter) return false;
      if (!q) return true;
      return (
        entry.event.toLowerCase().includes(q) ||
        (entry.path?.toLowerCase().includes(q) ?? false) ||
        (entry.traceId?.toLowerCase().includes(q) ?? false) ||
        JSON.stringify(entry.meta).toLowerCase().includes(q)
      );
    });
  }, [logTextQuery, logs, serviceFilter]);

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

  async function handleCopyLogJson(entry: OpsLogEntry) {
    const ok = await copyToClipboard(JSON.stringify(entry, null, 2));
    if (ok) {
      setCopiedLogId(entry.id);
      setTimeout(() => setCopiedLogId(null), 1500);
    }
  }

  const maxSpanDuration = selectedTrace
    ? Math.max(1, ...selectedTrace.spans.map((s) => s.durationMs))
    : 1;

  const totalStatusCount = metrics
    ? Math.max(
        1,
        metrics.requestsByClass['2xx'] +
          metrics.requestsByClass['3xx'] +
          metrics.requestsByClass['4xx'] +
          metrics.requestsByClass['5xx'],
      )
    : 1;

  return (
    <div className="workspace-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <div className="toolbar-row" style={{ marginBottom: '0.25rem' }}>
              {metrics && (
                <span
                  className={
                    metrics.alerts.length === 0
                      ? 'pill pill-success inline-icon-text'
                      : 'pill pill-danger inline-icon-text'
                  }
                >
                  {metrics.alerts.length === 0 ? <CheckCircleIcon /> : <AlertCircleIcon />}
                  <span>
                    {metrics.alerts.length === 0
                      ? 'All SLOs Healthy'
                      : `${metrics.alerts.length} SLO Alert(s) Firing`}
                  </span>
                </span>
              )}
              {readOnlyMode && <span className="pill pill-accent">Read-Only Ops</span>}
              {lastUpdated && <span className="muted mono-nums">Updated {lastUpdated}</span>}
            </div>
            <h1 className="page-title inline-icon-text">
              <ActivityIcon />
              <span>Operations Telemetry, Traces &amp; SLO Monitor</span>
            </h1>
            <p className="muted">
              Request rate &amp; status mix, queue depth &amp; oldest job age, judge &amp; Gemini
              latencies, unsure verdict share, spend vs. cap, cross-queue traces, and SLO alert
              history.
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
            <button
              type="button"
              className="btn btn-sm inline-icon-text"
              onClick={() => void refresh()}
            >
              <RefreshIcon />
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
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
          <div className={`summary-tile ${metrics.errorRate5xx > 0.01 ? 'tile-danger' : ''}`}>
            <span className="summary-label">Request Rate &amp; Errors (5m)</span>
            <strong className="summary-value">{metrics.requestsPerMin} req/m</strong>
            <div className="stacked-bar" aria-label="HTTP status class distribution">
              <span
                className="seg-2xx"
                style={{ width: `${(metrics.requestsByClass['2xx'] / totalStatusCount) * 100}%` }}
                title={`2xx: ${metrics.requestsByClass['2xx']}`}
              />
              <span
                className="seg-3xx"
                style={{ width: `${(metrics.requestsByClass['3xx'] / totalStatusCount) * 100}%` }}
                title={`3xx: ${metrics.requestsByClass['3xx']}`}
              />
              <span
                className="seg-4xx"
                style={{ width: `${(metrics.requestsByClass['4xx'] / totalStatusCount) * 100}%` }}
                title={`4xx: ${metrics.requestsByClass['4xx']}`}
              />
              <span
                className="seg-5xx"
                style={{ width: `${(metrics.requestsByClass['5xx'] / totalStatusCount) * 100}%` }}
                title={`5xx: ${metrics.requestsByClass['5xx']}`}
              />
            </div>
            <span className="summary-sub mono-nums">
              total={metrics.totalRequests} · 4xx={metrics.requestsByClass['4xx']} · 5xx=
              {metrics.requestsByClass['5xx']} ({(metrics.errorRate5xx * 100).toFixed(2)}%)
            </span>
          </div>

          <div
            className={`summary-tile ${metrics.dbMetrics.failedJobs > 0 ? 'tile-danger' : metrics.dbMetrics.judgeQueueDepth > 5 ? 'tile-warn' : ''}`}
          >
            <span className="summary-label">Queue Depth &amp; Oldest Age</span>
            <strong className="summary-value">
              {metrics.dbMetrics.judgeQueueDepth} queued · {metrics.dbMetrics.oldestQueuedJobAgeSec}
              s
            </strong>
            <span className="summary-sub mono-nums">
              running={metrics.dbMetrics.runningJobs} · failed={metrics.dbMetrics.failedJobs}
            </span>
          </div>

          <div className="summary-tile">
            <span className="summary-label">Judge Completion (p50 / p95)</span>
            <strong className="summary-value">
              {formatMs(metrics.dbMetrics.judgeLatencyMs.p50)} /{' '}
              {formatMs(metrics.dbMetrics.judgeLatencyMs.p95)}
            </strong>
            <span className="summary-sub mono-nums">
              n={metrics.dbMetrics.judgeLatencyMs.sampleCount} · sandbox p95=
              {formatMs(metrics.dbMetrics.sandboxLatencyMs.p95)}
            </span>
          </div>

          <div className="summary-tile">
            <span className="summary-label">HTTP API Latency (p50 / p95)</span>
            <strong className="summary-value">
              {metrics.latencyMs.p50} / {metrics.latencyMs.p95} ms
            </strong>
            <span className="summary-sub mono-nums">p99: {metrics.latencyMs.p99} ms</span>
          </div>

          <div className="summary-tile">
            <span className="summary-label">Model Calls &amp; Latency</span>
            <strong className="summary-value">
              {metrics.dbMetrics.modelCallsTotal} calls (avg{' '}
              {formatMs(metrics.dbMetrics.modelLatencyMs.avg)})
            </strong>
            <span className="summary-sub mono-nums">
              ok={metrics.dbMetrics.modelCallsOk} · err={metrics.dbMetrics.modelCallsError} ·
              timeout={metrics.dbMetrics.modelCallsTimeout} · capped=
              {metrics.dbMetrics.modelCallsCostCapped}
            </span>
          </div>

          <div
            className={`summary-tile ${metrics.dbMetrics.unsureShare > 0.2 ? 'tile-warn' : 'tile-success'}`}
          >
            <span className="summary-label">Unsure Verdict Share</span>
            <strong className="summary-value">
              {(metrics.dbMetrics.unsureShare * 100).toFixed(1)}%
            </strong>
            <div className="meter-track">
              <div
                className={`meter-fill ${metrics.dbMetrics.unsureShare > 0.2 ? 'is-warn' : 'is-success'}`}
                style={{ width: `${Math.min(100, metrics.dbMetrics.unsureShare * 100)}%` }}
              />
            </div>
            <span className="summary-sub mono-nums">
              {metrics.dbMetrics.verdictsUnsure} / {metrics.dbMetrics.verdictsTotal} verdicts
              (target &le; 20%)
            </span>
          </div>

          <div className="summary-tile">
            <span className="summary-label">Model Spend vs. Lab Cap</span>
            <strong className="summary-value">${metrics.dbMetrics.modelCostUsd.toFixed(6)}</strong>
            <span className="summary-sub">
              Cap: ${metrics.dbMetrics.modelCostCapPerLabUsd.toFixed(2)}/lab · $5.00/mo provider cap
            </span>
          </div>

          <div
            className={`summary-tile ${metrics.alerts.length === 0 ? 'tile-success' : 'tile-danger'}`}
          >
            <span className="summary-label">SLO Status</span>
            <strong className="summary-value">
              {metrics.alerts.length === 0 ? 'ALL OK' : `${metrics.alerts.length} FIRING`}
            </strong>
            <span className="summary-sub">
              {metrics.alertHistory.length} historical transition(s) recorded
            </span>
          </div>
        </div>
      )}

      {/* Search Logs & Trace by Submission ID or Trace ID */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="section-heading">Find Logs &amp; End-to-End Trace by Submission ID</h2>
            <p className="muted">
              Enter a numeric submission ID (e.g. <code>42</code>) or hex trace ID to inspect every
              structured log line and its cross-queue waterfall trace.
            </p>
          </div>
        </div>
        <form className="toolbar-row" onSubmit={(e) => void handleLookupSubmit(e)}>
          <div className="search-input-wrap" style={{ maxWidth: '340px', flex: 1 }}>
            <SearchIcon className="search-input-icon" />
            <input
              aria-label="Submission ID or Trace ID"
              className="input search-input"
              type="text"
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              placeholder="Submission ID (e.g. 4) or Trace ID"
            />
          </div>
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
              <h2 className="section-heading">
                {selectedTrace.submissionId
                  ? `Submission #${selectedTrace.submissionId} Trace`
                  : `Trace ${selectedTrace.traceId}`}
              </h2>
              <p className="muted mono-nums">
                traceId={selectedTrace.traceId ?? 'n/a'}
                {selectedTrace.testVerdict ? ` · verdict=${selectedTrace.testVerdict}` : ''}
                {selectedTrace.judgeStatus ? ` · status=${selectedTrace.judgeStatus}` : ''}
              </p>
            </div>
            <div className="toolbar-row">
              <span className="trace-legend">
                <span className="legend-swatch is-api" /> api
                <span className="legend-swatch is-worker" /> worker
                <span className="legend-swatch is-danger" /> error
              </span>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedTrace(null)}>
                Close
              </button>
            </div>
          </div>

          {selectedTrace.spans.length === 0 ? (
            <p className="muted">No spans recorded for this trace yet.</p>
          ) : (
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Waterfall trace spans"
            >
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Span</th>
                    <th scope="col">Service</th>
                    <th scope="col">Status</th>
                    <th scope="col">Duration</th>
                    <th scope="col">Timeline</th>
                    <th scope="col">Details (Model / Tokens / Cost)</th>
                    <th scope="col">UTC Time</th>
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
                        <td>
                          <span className="pill">{s.service}</span>
                        </td>
                        <td>
                          <span
                            className={
                              s.status === 'error' ? 'pill pill-danger' : 'pill pill-success'
                            }
                          >
                            {s.status}
                          </span>
                        </td>
                        <td className="mono-nums">{formatMs(s.durationMs)}</td>
                        <td style={{ minWidth: '150px' }}>
                          <div className="trace-bar-track">
                            <div
                              className={`trace-bar-fill ${s.status === 'error' ? 'is-danger' : s.service === 'worker' ? 'is-worker' : ''}`}
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="muted mono-nums" style={{ fontSize: '0.8rem' }}>
                          {detailText || '—'}
                        </td>
                        <td className="mono-nums">{s.createdAt} UTC</td>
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
          <h2 className="section-heading">
            Per-Lab Model Spend vs. ${metrics.dbMetrics.modelCostCapPerLabUsd.toFixed(2)} Cap
          </h2>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Per-lab AI spend">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Lab</th>
                  <th scope="col">Spent (USD)</th>
                  <th scope="col">Cap (USD)</th>
                  <th scope="col">Utilization</th>
                </tr>
              </thead>
              <tbody>
                {metrics.dbMetrics.labSpend.map((lab) => (
                  <tr key={lab.labId}>
                    <td>
                      #{lab.labId} · {lab.title}
                    </td>
                    <td className="mono-nums">${lab.costSpentUsd.toFixed(6)}</td>
                    <td className="mono-nums">${lab.capUsd.toFixed(2)}</td>
                    <td style={{ minWidth: '170px' }}>
                      <div className="toolbar-row">
                        <div className="trace-bar-track" style={{ flex: 1 }}>
                          <div
                            className={`trace-bar-fill ${lab.pctOfCap >= 80 ? 'is-danger' : ''}`}
                            style={{ width: `${Math.min(100, Math.max(2, lab.pctOfCap))}%` }}
                          />
                        </div>
                        <span className="muted mono-nums">{lab.pctOfCap.toFixed(2)}%</span>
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
          <h2 className="section-heading">Service Level Objectives (SLOs) &amp; Alert History</h2>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="SLO definitions">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">SLO</th>
                  <th scope="col">Objective</th>
                  <th scope="col">Threshold</th>
                  <th scope="col">Current Status</th>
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

          <h3 className="section-heading" style={{ marginTop: '0.5rem' }}>
            Persisted Alert History ({metrics.alertHistory.length})
          </h3>
          {metrics.alertHistory.length === 0 ? (
            <p className="muted">No SLO alert transitions have fired yet.</p>
          ) : (
            <div className="table-wrap" tabIndex={0} role="region" aria-label="SLO alert history">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Time (UTC)</th>
                    <th scope="col">Alert</th>
                    <th scope="col">Status</th>
                    <th scope="col">Severity</th>
                    <th scope="col">Observed / Threshold</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.alertHistory.map((ev) => (
                    <tr key={ev.id}>
                      <td className="mono-nums">{ev.firedAt} UTC</td>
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
                      <td className="mono-nums">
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
          <div>
            <h2 className="section-heading">
              Structured Request &amp; Worker Logs ({visibleLogs.length})
              {activeSubFilter ? ` — Submission #${activeSubFilter}` : ''}
              {activeTraceFilter ? ` — Trace ${activeTraceFilter.slice(0, 12)}` : ''}
            </h2>
            <p className="muted">Click any log event row to inspect its structured JSON payload.</p>
          </div>
          <div className="toolbar-row">
            <div className="search-input-wrap" style={{ width: '185px' }}>
              <SearchIcon className="search-input-icon" />
              <input
                type="search"
                className="input search-input"
                aria-label="Filter logs by text"
                placeholder="Search event/path..."
                value={logTextQuery}
                onChange={(e) => setLogTextQuery(e.target.value)}
              />
            </div>
            <select
              className="select"
              aria-label="Filter service"
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
            >
              <option value="">All services</option>
              <option value="api">api</option>
              <option value="worker">worker</option>
            </select>
            <select
              className="select"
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
        {visibleLogs.length === 0 ? (
          <p className="muted">No structured logs matched the current filter.</p>
        ) : (
          <div
            className="table-wrap ops-logs-wrap"
            tabIndex={0}
            role="region"
            aria-label="Structured logs"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Time (UTC)</th>
                  <th scope="col">Level</th>
                  <th scope="col">Service</th>
                  <th scope="col">Sub ID</th>
                  <th scope="col">Event</th>
                  <th scope="col">Request / Detail</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Trace</th>
                </tr>
              </thead>
              <tbody>
                {visibleLogs.map((entry) => {
                  const isExpanded = expandedLogId === entry.id;
                  return (
                    <Fragment key={entry.id}>
                      <tr
                        className={`log-row ${isExpanded ? 'is-expanded' : ''}`}
                        onClick={() =>
                          setExpandedLogId((prev) => (prev === entry.id ? null : entry.id))
                        }
                      >
                        <td className="mono-nums">{entry.ts.replace('T', ' ').slice(0, 19)}</td>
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
                        <td onClick={(e) => e.stopPropagation()}>
                          {entry.submissionId ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void inspectSubmission(entry.submissionId!)}
                            >
                              #{entry.submissionId}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="link-btn log-toggle-btn"
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? 'Hide' : 'Inspect'} JSON payload for ${entry.event}`}
                            onClick={() =>
                              setExpandedLogId((prev) => (prev === entry.id ? null : entry.id))
                            }
                          >
                            <code>{entry.event}</code>
                          </button>
                        </td>
                        <td>
                          {entry.method
                            ? `${entry.method} ${entry.path ?? ''} (${entry.status ?? '-'})`
                            : summarizeSpanMeta(entry.meta) ||
                              (typeof entry.meta.message === 'string' ? entry.meta.message : '—')}
                        </td>
                        <td className="mono-nums">
                          {entry.durationMs !== null ? formatMs(entry.durationMs) : '—'}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {entry.traceId ? (
                            <button
                              type="button"
                              className="btn btn-sm mono-nums"
                              onClick={() => void inspectTrace(entry.traceId!)}
                            >
                              {entry.traceId.slice(0, 8)}…
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="log-detail-row">
                          <td colSpan={8}>
                            <div className="log-json-box">
                              <div className="builder-header">
                                <span className="sidebar-label">Structured JSON Payload</span>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => void handleCopyLogJson(entry)}
                                >
                                  {copiedLogId === entry.id ? <CheckIcon /> : <CopyIcon />}
                                  <span>{copiedLogId === entry.id ? 'Copied' : 'Copy JSON'}</span>
                                </button>
                              </div>
                              <pre className="log-json-pre">{JSON.stringify(entry, null, 2)}</pre>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
