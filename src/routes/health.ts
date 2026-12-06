// Container liveness, database readiness, and build version routes.
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { send, type RouteEntry } from '../http.js';

let cachedPkgVersion = '1.0.0';
try {
  const pkgJson = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { version?: string };
  if (typeof pkgJson.version === 'string' && pkgJson.version.trim()) {
    cachedPkgVersion = pkgJson.version.trim();
  }
} catch {
  // Keep fallback version if package.json cannot be read.
}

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
    [
      'GET',
      '/api/version',
      (_req, res) =>
        send(res, 200, {
          name: 'leetkob',
          version: cachedPkgVersion,
          commit: config.appCommit,
          nodeVersion: process.version,
        }),
    ],
  ];
}
