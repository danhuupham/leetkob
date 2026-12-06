// Container liveness & database readiness route (Session 8 HEALTHCHECK).
import type { DatabaseSync } from 'node:sqlite';
import { send, type RouteEntry } from '../http.js';

export function createHealthRoutes(db: DatabaseSync): RouteEntry[] {
  const ping = db.prepare('SELECT 1 AS ok');

  return [
    [
      'GET',
      '/health',
      (_req, res) => {
        ping.get();
        return send(res, 200, { status: 'ok' });
      },
    ],
  ];
}
