import { open, USERS } from './db.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { evaluateSloAlerts, recordSloAlertTransitions } from './obs/alerts.js';
import { MetricsRegistry } from './obs/metrics.js';

const db = open(config.databaseUrl);
const sloMonitorMetrics = new MetricsRegistry();
const sloTimer = setInterval(() => {
  try {
    const snap = sloMonitorMetrics.snapshot(db);
    const active = evaluateSloAlerts(snap);
    recordSloAlertTransitions(db, active);
  } catch {
    // Ignore if DB handle is closing.
  }
}, 10_000);
sloTimer.unref?.();

const server = createApp(db).listen(config.port, () => {
  console.log(`LeeTKOB listening on http://localhost:${config.port} (db: ${config.databaseUrl})`);
  if (config.nodeEnv !== 'production') {
    console.log('dev tokens: ' + USERS.map((u) => `${u.name}=${u.token}`).join('  '));
  }
});

let shuttingDown = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(sloTimer);
    server.close(() => {
      try {
        db.close();
      } catch {
        // Ignore if already closed.
      }
      process.exit(0);
    });
    server.closeIdleConnections?.();
  });
}
