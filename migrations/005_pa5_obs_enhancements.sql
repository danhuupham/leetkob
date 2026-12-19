-- PA#5 observability enhancements: submission_id log/trace correlation and persisted SLO alert history.
ALTER TABLE request_logs ADD COLUMN submission_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_request_logs_submission_id ON request_logs(submission_id);

ALTER TABLE trace_spans ADD COLUMN submission_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_trace_spans_submission_id ON trace_spans(submission_id);

CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY,
  alert_id TEXT NOT NULL,
  slo_name TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('warning', 'critical')),
  status TEXT NOT NULL CHECK (status IN ('firing', 'resolved')),
  observed_value REAL NOT NULL,
  threshold_value REAL NOT NULL,
  detail TEXT NOT NULL,
  trace_id TEXT,
  fired_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_alert_events_fired_at ON alert_events(fired_at);
CREATE INDEX IF NOT EXISTS idx_alert_events_alert_id ON alert_events(alert_id, id);
