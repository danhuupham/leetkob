import { useCallback, useEffect, useState } from 'react';
import { fetchOpsLogs, fetchOpsMetrics, fetchOpsTrace } from '../api';
import type { OpsLogEntry, OpsMetricsResponse, OpsTraceResponse } from '../types';
import { ActivityIcon, AlertCircleIcon } from './Icons';

interface OpsDashboardProps {
  token: string;
  onStatus: (message: string, tone: 'info' | 'success' | 'error') => void;
}

export function OpsDashboard({ token, onStatus }: OpsDashboardProps) {
  const [metrics, setMetrics] = useState<OpsMetricsResponse | null>(null);
  const [logs, setLogs] = useState<OpsLogEntry[]>([]);
  const [levelFilter, setLevelFilter] = useState<string>('');
  const [selectedTrace, setSelectedTrace] = useState<OpsTraceResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [mData, lData] = await Promise.all([
        fetchOpsMetrics(token),
        fetchOpsLogs(token, { limit: 100, level: levelFilter || undefined }),
      ]);
      setMetrics(mData);
      setLogs(lData.logs);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to load telemetry', 'error');
    } finally {
      setLoading(false);
    }
  }, [levelFilter, onStatus, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function inspectTrace(traceId: string) {
    try {
      const trace = await fetchOpsTrace(token, traceId);
      setSelectedTrace(trace);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to inspect trace', 'error');
    }
  }

  return (
    <div className="workspace-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title inline-icon-text">
              <ActivityIcon />
              <span>Operations Telemetry &amp; SLO Monitor</span>
            </h2>
            <p className="muted">
              5-minute HTTP percentiles, error budget, SQLite judge queue depth, and redacted
              request logs.
            </p>
          </div>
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
            <button type="button" className="btn btn-sm" onClick={() => void refresh()}>
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </div>
      </section>

      {metrics && metrics.alerts.length > 0 && (
        <div className="workspace-stack">
          {metrics.alerts.map((alert) => (
            <div key={alert.id} className="alert-banner" role="alert">
              <span className="inline-icon-text">
                <AlertCircleIcon />
                <strong>{alert.severity.toUpperCase()}:</strong>
                <span>{alert.message}</span>
              </span>
            </div>
          ))}
        </div>
      )}

      {metrics && (
        <div className="ops-grid">
          <div className="summary-tile">
            <span className="summary-label">HTTP Requests (5m)</span>
            <strong className="summary-value">{metrics.totalRequests}</strong>
            <span className="muted">5xx rate: {(metrics.errorRate5xx * 100).toFixed(2)}%</span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Latency p50 / p95</span>
            <strong className="summary-value">
              {metrics.latencyMs.p50} / {metrics.latencyMs.p95} ms
            </strong>
            <span className="muted">p99: {metrics.latencyMs.p99} ms</span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Judge Queue Depth</span>
            <strong className="summary-value">{metrics.dbMetrics.judgeQueueDepth}</strong>
            <span className="muted">
              running={metrics.dbMetrics.runningJobs} · failed={metrics.dbMetrics.failedJobs}
            </span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">AI Spend Total</span>
            <strong className="summary-value">${metrics.dbMetrics.modelCostUsd.toFixed(4)}</strong>
            <span className="muted">{metrics.dbMetrics.modelCallsTotal} model calls</span>
          </div>
        </div>
      )}

      {selectedTrace && (
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">Trace {selectedTrace.traceId}</h3>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedTrace(null)}>
              Close
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Span</th>
                  <th>Service</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {selectedTrace.spans.map((s) => (
                  <tr key={s.id}>
                    <td>{s.spanName}</td>
                    <td>{s.service}</td>
                    <td>
                      <span
                        className={s.status === 'error' ? 'pill pill-danger' : 'pill pill-success'}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td>{s.durationMs} ms</td>
                    <td>{s.createdAt} UTC</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <h3 className="card-title">Recent Request &amp; Worker Logs ({logs.length})</h3>
        {logs.length === 0 ? (
          <p className="muted">No structured logs recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Level</th>
                  <th>Event</th>
                  <th>Request</th>
                  <th>Status</th>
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
                    <td>{entry.event}</td>
                    <td>{entry.method ? `${entry.method} ${entry.path ?? ''}` : entry.service}</td>
                    <td>{entry.status ?? '-'}</td>
                    <td>{entry.durationMs !== null ? `${entry.durationMs} ms` : '-'}</td>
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
