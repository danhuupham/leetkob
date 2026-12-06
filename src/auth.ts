// Shared authentication (scrypt passwords, hashed session tokens, legacy test tokens),
// login rate limiting, class-ownership checks, and ID parsing.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { problem } from './http.js';
import type { AuthContext, AuthUser } from './types.js';

export type { AuthContext, AuthUser };

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LEN = 64;
const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_KEY_HEX = scryptSync('dummy-timing-equalizer', DUMMY_SALT, SCRYPT_KEY_LEN, {
  N: SCRYPT_N,
  r: SCRYPT_R,
  p: SCRYPT_P,
}).toString('hex');

/** Parses a positive base-10 integer path parameter (`/^[1-9]\d*$/`). */
export function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw || !/^[1-9]\d*$/u.test(raw)) return null;
  return Number(raw);
}

/** Extracts the raw Bearer token from an Authorization header, or null if invalid/absent. */
export function extractBearerToken(req: IncomingMessage): string | null {
  const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  return m ? m[1] : null;
}

/** Hashes a plaintext password using salted scrypt (`scrypt$<saltHex>$<keyHex>`). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const key = scryptSync(password, salt, SCRYPT_KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  }).toString('hex');
  return `scrypt$${salt}$${key}`;
}

/** Verifies a password against a stored `scrypt$...` hash in constant time. */
export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || typeof storedHash !== 'string') {
    scryptSync(password, DUMMY_SALT, SCRYPT_KEY_LEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    scryptSync(password, DUMMY_SALT, SCRYPT_KEY_LEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  const actualBuf = scryptSync(password, salt, SCRYPT_KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    timingSafeEqual(actualBuf, Buffer.from(DUMMY_KEY_HEX, 'hex'));
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

/** Hashes a raw session token with SHA-256 hex for storage in `sessions`. */
export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

/** Generates a random cryptographically strong session bearer token. */
export function generateSessionToken(): string {
  return `ses_${randomBytes(32).toString('hex')}`;
}

const MAX_TRACKED_KEYS = 10_000;

/** Per-key sliding-window login failure rate limiter. */
export class LoginAttemptLimiter {
  readonly maxFailures: number;
  readonly windowMs: number;
  private readonly attempts = new Map<string, number[]>();

  constructor(maxFailures = 10, windowMs = 60_000) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
  }

  private prune(key: string, now: number): number[] {
    const cutoff = now - this.windowMs;
    const prev = this.attempts.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      this.attempts.delete(key);
    } else if (active.length !== prev.length) {
      this.attempts.set(key, active);
    }
    return active;
  }

  private sweepExpired(now: number): void {
    const cutoff = now - this.windowMs;
    for (const [k, timestamps] of this.attempts) {
      const latest = timestamps[timestamps.length - 1];
      if (latest === undefined || latest <= cutoff) {
        this.attempts.delete(k);
      }
    }
    while (this.attempts.size >= MAX_TRACKED_KEYS) {
      const oldestKey = this.attempts.keys().next().value;
      if (oldestKey === undefined) break;
      this.attempts.delete(oldestKey);
    }
  }

  check(key: string, now = Date.now()): { blocked: boolean; retryAfterSec: number } {
    const active = this.prune(key, now);
    if (active.length < this.maxFailures) {
      return { blocked: false, retryAfterSec: 0 };
    }
    const oldest = active[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
    return { blocked: true, retryAfterSec };
  }

  recordFailure(key: string, now = Date.now()): void {
    const active = this.prune(key, now);
    if (active.length === 0 && this.attempts.size >= 1000) {
      this.sweepExpired(now);
    }
    active.push(now);
    this.attempts.set(key, active);
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

export function createAuth(db: DatabaseSync): AuthContext {
  const q = {
    userBySessionHash: db.prepare(`
      SELECT u.id, u.name, u.role, u.email
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
        AND s.expires_at > datetime('now')
    `),
    userByToken: db.prepare('SELECT id, name, role, email FROM users WHERE token = ?'),
    staff: db.prepare('SELECT 1 FROM class_staff WHERE class_id = ? AND user_id = ?'),
    enrolled: db.prepare('SELECT 1 FROM enrollments WHERE class_id = ? AND user_id = ?'),
  };

  const whoIs = (req: IncomingMessage): AuthUser | undefined => {
    const raw = extractBearerToken(req);
    if (!raw) return undefined;
    const bySession = q.userBySessionHash.get(hashSessionToken(raw)) as AuthUser | undefined;
    if (bySession) return bySession;
    return q.userByToken.get(raw) as AuthUser | undefined;
  };

  const requireAuth = (req: IncomingMessage, res: ServerResponse): AuthUser | null => {
    const me = whoIs(req);
    if (!me) {
      problem(res, 401, 'unauthenticated', 'Sign in first', {
        detail: 'Valid Bearer token is required to call this endpoint',
      });
      return null;
    }
    return me;
  };

  const isStaff = (me: AuthUser, classId: number): boolean =>
    me.role === 'admin' || Boolean(q.staff.get(classId, me.id));

  const isEnrolled = (me: AuthUser, classId: number): boolean =>
    Boolean(q.enrolled.get(classId, me.id));

  return { whoIs, requireAuth, isStaff, isEnrolled };
}
