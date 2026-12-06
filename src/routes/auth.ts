// Password login and session logout routes.
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import {
  extractBearerToken,
  generateSessionToken,
  hashSessionToken,
  LoginAttemptLimiter,
  verifyPassword,
} from '../auth.js';
import { problem, readJsonObject, send, type RouteEntry } from '../http.js';
import type { UserRole } from '../types.js';

const SESSION_DAYS = 7;

function clientIp(req: IncomingMessage): string {
  if (process.env.TRUST_PROXY === '1') {
    const fwd = req.headers['x-forwarded-for'];
    const raw = Array.isArray(fwd) ? fwd[fwd.length - 1] : fwd;
    if (typeof raw === 'string' && raw.trim()) {
      const parts = raw
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

export function createAuthRoutes(db: DatabaseSync): RouteEntry[] {
  const limiter = new LoginAttemptLimiter(10, 60_000);

  const q = {
    findUserByIdentifier: db.prepare(`
      SELECT id, name, email, role, password_hash
      FROM users
      WHERE LOWER(name) = LOWER(?) OR LOWER(email) = LOWER(?)
      LIMIT 1
    `),
    insertSession: db.prepare(`
      INSERT INTO sessions (token_hash, user_id, expires_at)
      VALUES (?, ?, datetime('now', '+' || ? || ' days'))
      RETURNING expires_at
    `),
    pruneExpiredSessions: db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')"),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    adminClasses: db.prepare('SELECT id, code, title FROM classes ORDER BY id'),
    taClasses: db.prepare(`
      SELECT c.id, c.code, c.title
      FROM class_staff cs
      JOIN classes c ON c.id = cs.class_id
      WHERE cs.user_id = ?
      ORDER BY c.id
    `),
    studentClasses: db.prepare(`
      SELECT c.id, c.code, c.title
      FROM enrollments e
      JOIN classes c ON c.id = e.class_id
      WHERE e.user_id = ?
      ORDER BY c.id
    `),
  };

  function getUserClasses(userId: number, role: UserRole) {
    const rows = (
      role === 'admin'
        ? q.adminClasses.all()
        : role === 'ta'
          ? q.taClasses.all(userId)
          : q.studentClasses.all(userId)
    ) as Array<{ id: number; code: string; title: string }>;
    return {
      classes: rows.map((r) => Number(r.id)),
      classDetails: rows.map((r) => ({ id: Number(r.id), code: r.code, title: r.title })),
    };
  }

  return [
    [
      'POST',
      '/api/auth/login',
      async (req, res) => {
        const body = await readJsonObject(req, res);
        if (!body) return;

        const record = body as Record<string, unknown>;
        const rawIdentifier =
          typeof record.identifier === 'string'
            ? record.identifier
            : typeof record.email === 'string'
              ? record.email
              : typeof record.username === 'string'
                ? record.username
                : '';
        const identifier = rawIdentifier.trim();
        const password = typeof record.password === 'string' ? record.password : '';

        if (!identifier || !password) {
          return problem(res, 400, 'validation', 'Missing credentials', {
            detail: 'Both username/email and password are required',
          });
        }

        const ipKey = `ip:${clientIp(req)}`;
        const idKey = `id:${identifier.toLowerCase()}`;
        const ipCheck = limiter.check(ipKey);
        const idCheck = limiter.check(idKey);
        if (ipCheck.blocked || idCheck.blocked) {
          const retryAfter = Math.max(ipCheck.retryAfterSec, idCheck.retryAfterSec);
          return problem(
            res,
            429,
            'rate-limited',
            'Too many sign-in attempts',
            { detail: `Try again in ${retryAfter} seconds` },
            { 'retry-after': String(retryAfter) },
          );
        }

        const user = q.findUserByIdentifier.get(identifier, identifier) as
          | {
              id: number;
              name: string;
              email: string | null;
              role: UserRole;
              password_hash: string | null;
            }
          | undefined;

        const valid = verifyPassword(password, user?.password_hash);
        if (!user || !valid) {
          limiter.recordFailure(ipKey);
          limiter.recordFailure(idKey);
          return problem(res, 401, 'unauthenticated', 'Invalid credentials', {
            detail: 'Incorrect username/email or password',
          });
        }

        limiter.reset(idKey);
        q.pruneExpiredSessions.run();
        const rawToken = generateSessionToken();
        const session = q.insertSession.get(hashSessionToken(rawToken), user.id, SESSION_DAYS) as {
          expires_at: string;
        };

        const { classes, classDetails } = getUserClasses(user.id, user.role);

        return send(res, 200, {
          token: rawToken,
          expiresAt: session.expires_at,
          user: {
            id: Number(user.id),
            name: user.name,
            email: user.email ?? null,
            role: user.role,
            classes,
            classDetails,
          },
        });
      },
    ],
    [
      'POST',
      '/api/auth/logout',
      (req, res) => {
        const rawToken = extractBearerToken(req);
        if (!rawToken) {
          return problem(res, 401, 'unauthenticated', 'Sign in first', {
            detail: 'Valid Bearer token is required to sign out',
          });
        }
        q.deleteSession.run(hashSessionToken(rawToken));
        return send(res, 200, { ok: true });
      },
    ],
  ];
}
