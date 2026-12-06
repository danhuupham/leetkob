import { createServer, type Server } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { matchRoute, problem, serveStatic } from './http.js';
import { createAuth } from './auth.js';
import { createHealthRoutes } from './routes/health.js';
import { createAuthRoutes } from './routes/auth.js';
import { createAdminRoutes } from './routes/admin.js';
import { createEventRoutes } from './routes/events.js';
import { createAppealRoutes } from './routes/appeals.js';
import { createQueueRoutes } from './routes/queue.js';
import { createPublishRoutes } from './routes/publish.js';
import { createLabRoutes } from './routes/labs.js';
import { config } from './config.js';
import { createSubmissionRoutes } from './routes/submissions.js';
import { createMeRoutes } from './routes/me.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

/** Creates the LeeTKOB HTTP application server wired to the given SQLite connection. */
export function createApp(db: DatabaseSync): Server {
  void config;
  // Retain db reference on the closure and server instance so V8 GC never finalizes
  // prepared statements while the HTTP server is listening (Node 22.13+ lifecycle rule).
  const activeDb = db;
  const auth = createAuth(activeDb);
  const routes = [
    ...createHealthRoutes(activeDb),
    ...createAuthRoutes(activeDb),
    ...createAdminRoutes(activeDb, auth),
    ...createEventRoutes(activeDb, auth),
    ...createAppealRoutes(activeDb, auth),
    ...createQueueRoutes(activeDb, auth),
    ...createPublishRoutes(activeDb, auth),
    ...createLabRoutes(activeDb, auth),
    ...createSubmissionRoutes(activeDb, auth),
    ...createMeRoutes(activeDb, auth),
  ];

  async function handle(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
  ): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');

    const matched = matchRoute(req.method, url.pathname, routes);
    if (matched) {
      return matched.handler(req, res, matched.params);
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
      const headOnly = req.method === 'HEAD';
      if (serveStatic(PUBLIC_DIR, url.pathname, res, headOnly)) return;
      if (!url.pathname.startsWith('/assets/') && !/\.[a-z0-9]+$/i.test(url.pathname)) {
        if (serveStatic(PUBLIC_DIR, '/index.html', res, headOnly)) return;
      }
    }

    return problem(res, 404, 'not-found', 'No such lab', {
      detail: 'Requested endpoint was not found',
    });
  }

  const server = createServer((req, res) =>
    handle(req, res).catch((e: unknown) => {
      console.error(e);
      if (!res.headersSent) {
        problem(res, 500, 'internal', 'Something went wrong', {
          detail: 'Something went wrong',
        });
      }
    }),
  );

  Object.defineProperty(server, '__db', { value: activeDb, enumerable: false });
  return server;
}
