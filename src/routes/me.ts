import type { DatabaseSync } from 'node:sqlite';
import { send, type RouteEntry } from '../http.js';
import type { AuthContext } from '../types.js';

export function createMeRoutes(db: DatabaseSync, auth: AuthContext): RouteEntry[] {
  const q = {
    adminClassDetails: db.prepare('SELECT id, code, title FROM classes ORDER BY id'),
    taClassDetails: db.prepare(`
      SELECT c.id, c.code, c.title
      FROM class_staff cs
      JOIN classes c ON c.id = cs.class_id
      WHERE cs.user_id = ?
      ORDER BY c.id
    `),
    studentClassDetails: db.prepare(`
      SELECT c.id, c.code, c.title
      FROM enrollments e
      JOIN classes c ON c.id = e.class_id
      WHERE e.user_id = ?
      ORDER BY c.id
    `),
  };

  return [
    [
      'GET',
      '/api/me',
      (req, res) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const rawDetails = (
          me.role === 'admin'
            ? q.adminClassDetails.all()
            : me.role === 'ta'
              ? q.taClassDetails.all(me.id)
              : q.studentClassDetails.all(me.id)
        ) as Array<{ id: number; code: string; title: string }>;

        const classDetails = rawDetails.map((c) => ({
          id: Number(c.id),
          code: c.code,
          title: c.title,
        }));
        const classes = classDetails.map((c) => c.id);

        return send(res, 200, {
          id: me.id,
          name: me.name,
          email: me.email ?? null,
          role: me.role,
          classes,
          classDetails,
        });
      },
    ],
  ];
}
