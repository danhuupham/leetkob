CREATE TABLE IF NOT EXISTS verdict_audit_logs (
  id INTEGER PRIMARY KEY,
  verdict_id INTEGER NOT NULL REFERENCES constraint_verdicts(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  old_verdict TEXT NOT NULL,
  new_verdict TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
