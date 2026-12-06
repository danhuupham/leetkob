// Shared Bearer-token authentication, class-ownership checks, and ID parsing.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { problem } from './http.js';
import type { AuthContext, AuthUser } from './types.js';

export type { AuthContext, AuthUser };

/** Parses a positive base-10 integer path parameter (`/^[1-9]\d*$/`). */
export function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw || !/^[1-9]\d*$/u.test(raw)) return null;
  return Number(raw);
}

export function createAuth(db: DatabaseSync): AuthContext {
  const q = {
    userByToken: db.prepare('SELECT id, name, role FROM users WHERE token = ?'),
    staff: db.prepare('SELECT 1 FROM class_staff WHERE class_id = ? AND user_id = ?'),
    enrolled: db.prepare('SELECT 1 FROM enrollments WHERE class_id = ? AND user_id = ?'),
  };

  const whoIs = (req: IncomingMessage): AuthUser | undefined => {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    return m ? (q.userByToken.get(m[1]) as AuthUser | undefined) : undefined;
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
