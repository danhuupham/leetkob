// Admin class creation and class roster (TA + student) management routes.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { hashPassword, parsePositiveInt } from '../auth.js';
import { problem, readJsonObject, send, type RouteEntry } from '../http.js';
import type { AuthContext } from '../types.js';

interface ClassRow {
  id: number;
  code: string;
  title: string;
  invite_code: string;
  created_at: string;
  staff_count: number;
  student_count: number;
}

interface MemberRow {
  id: number;
  name: string;
  email: string | null;
  role: string;
}

export function createAdminRoutes(db: DatabaseSync, auth: AuthContext): RouteEntry[] {
  const q = {
    allClasses: db.prepare(`
      SELECT c.id, c.code, c.title, c.invite_code, c.created_at,
        (SELECT COUNT(*) FROM class_staff cs WHERE cs.class_id = c.id) AS staff_count,
        (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = c.id) AS student_count
      FROM classes c
      ORDER BY c.id ASC
    `),
    taClasses: db.prepare(`
      SELECT c.id, c.code, c.title, c.invite_code, c.created_at,
        (SELECT COUNT(*) FROM class_staff cs2 WHERE cs2.class_id = c.id) AS staff_count,
        (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = c.id) AS student_count
      FROM class_staff cs
      JOIN classes c ON c.id = cs.class_id
      WHERE cs.user_id = ?
      ORDER BY c.id ASC
    `),
    studentClasses: db.prepare(`
      SELECT c.id, c.code, c.title, '' AS invite_code, c.created_at,
        (SELECT COUNT(*) FROM class_staff cs WHERE cs.class_id = c.id) AS staff_count,
        (SELECT COUNT(*) FROM enrollments e2 WHERE e2.class_id = c.id) AS student_count
      FROM enrollments e
      JOIN classes c ON c.id = e.class_id
      WHERE e.user_id = ?
      ORDER BY c.id ASC
    `),
    findClassById: db.prepare(
      'SELECT id, code, title, invite_code, created_at FROM classes WHERE id = ?',
    ),
    findClassByCodeOrInvite: db.prepare(
      'SELECT id FROM classes WHERE LOWER(code) = LOWER(?) OR LOWER(invite_code) = LOWER(?)',
    ),
    insertClass: db.prepare(`
      INSERT INTO classes (code, title, invite_code)
      VALUES (?, ?, ?)
      RETURNING id, code, title, invite_code, created_at
    `),
    classStaffMembers: db.prepare(`
      SELECT u.id, u.name, u.email, u.role
      FROM class_staff cs
      JOIN users u ON u.id = cs.user_id
      WHERE cs.class_id = ?
      ORDER BY u.id ASC
    `),
    classStudents: db.prepare(`
      SELECT u.id, u.name, u.email, u.role
      FROM enrollments e
      JOIN users u ON u.id = e.user_id
      WHERE e.class_id = ?
      ORDER BY u.id ASC
    `),
    findUserByName: db.prepare(
      'SELECT id, name, email, role FROM users WHERE LOWER(name) = LOWER(?)',
    ),
    findUserByEmail: db.prepare(
      'SELECT id, name, email, role FROM users WHERE LOWER(email) = LOWER(?)',
    ),
    insertUser: db.prepare(`
      INSERT INTO users (name, role, token, email, password_hash)
      VALUES (?, ?, ?, ?, ?)
      RETURNING id, name, email, role
    `),
    addStaff: db.prepare('INSERT OR IGNORE INTO class_staff (class_id, user_id) VALUES (?, ?)'),
    addEnrollment: db.prepare(
      'INSERT OR IGNORE INTO enrollments (class_id, user_id) VALUES (?, ?)',
    ),
  };

  return [
    [
      'GET',
      '/api/classes',
      (req, res) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const rows = (me.role === 'admin'
          ? q.allClasses.all()
          : me.role === 'ta'
            ? q.taClasses.all(me.id)
            : q.studentClasses.all(me.id)) as unknown as ClassRow[];

        const classes = rows.map((r) => {
          const item: Record<string, unknown> = {
            id: Number(r.id),
            code: r.code,
            title: r.title,
            createdAt: r.created_at,
            staffCount: Number(r.staff_count),
            studentCount: Number(r.student_count),
          };
          if (me.role === 'admin' || me.role === 'ta') {
            item.inviteCode = r.invite_code;
          }
          return item;
        });

        return send(res, 200, { classes });
      },
    ],
    [
      'POST',
      '/api/classes',
      async (req, res) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;
        if (me.role !== 'admin') {
          return problem(res, 403, 'forbidden', 'Admin role required', {
            detail: 'Only administrators can create classes',
          });
        }

        const body = await readJsonObject(req, res);
        if (!body) return;

        const data = body as Record<string, unknown>;
        const code = typeof data.code === 'string' ? data.code.trim() : '';
        const title = typeof data.title === 'string' ? data.title.trim() : '';
        const rawInvite =
          typeof data.inviteCode === 'string' && data.inviteCode.trim()
            ? data.inviteCode.trim()
            : `INV-${randomBytes(4).toString('hex').toUpperCase()}`;

        if (code.length < 2 || code.length > 32) {
          return problem(res, 400, 'validation', 'Invalid class code', {
            detail: 'Class code must be 2 to 32 characters',
          });
        }
        if (title.length < 2 || title.length > 120) {
          return problem(res, 400, 'validation', 'Invalid class title', {
            detail: 'Class title must be 2 to 120 characters',
          });
        }

        if (q.findClassByCodeOrInvite.get(code, rawInvite)) {
          return problem(res, 409, 'conflict', 'Class code or invite code already exists');
        }

        let created: {
          id: number;
          code: string;
          title: string;
          invite_code: string;
          created_at: string;
        };
        try {
          created = q.insertClass.get(code, title, rawInvite) as {
            id: number;
            code: string;
            title: string;
            invite_code: string;
            created_at: string;
          };
        } catch (err) {
          if (err instanceof Error && /UNIQUE/i.test(err.message)) {
            return problem(res, 409, 'conflict', 'Class code or invite code already exists');
          }
          throw err;
        }

        return send(res, 201, {
          id: Number(created.id),
          code: created.code,
          title: created.title,
          inviteCode: created.invite_code,
          createdAt: created.created_at,
          staffCount: 0,
          studentCount: 0,
        });
      },
    ],
    [
      'GET',
      '/api/classes/:classId/members',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const classId = parsePositiveInt(params.classId);
        if (!classId) {
          return problem(res, 404, 'not-found', 'No such class');
        }

        const cls = q.findClassById.get(classId) as
          { id: number; code: string; title: string } | undefined;
        if (!cls) {
          return problem(res, 404, 'not-found', 'No such class');
        }

        if (!auth.isStaff(me, classId)) {
          if (auth.isEnrolled(me, classId)) {
            return problem(res, 403, 'forbidden', 'Staff role required', {
              detail: 'Students cannot list class rosters',
            });
          }
          return problem(res, 404, 'not-found', 'No such class');
        }

        const staff = (q.classStaffMembers.all(classId) as unknown as MemberRow[]).map((m) => ({
          id: Number(m.id),
          name: m.name,
          email: m.email ?? null,
          role: m.role,
        }));
        const students = (q.classStudents.all(classId) as unknown as MemberRow[]).map((m) => ({
          id: Number(m.id),
          name: m.name,
          email: m.email ?? null,
          role: m.role,
        }));

        return send(res, 200, {
          classId: Number(cls.id),
          code: cls.code,
          title: cls.title,
          staff,
          students,
        });
      },
    ],
    [
      'POST',
      '/api/classes/:classId/members',
      async (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;
        if (me.role !== 'admin') {
          return problem(res, 403, 'forbidden', 'Admin role required', {
            detail: 'Only administrators can assign TAs or enroll students',
          });
        }

        const classId = parsePositiveInt(params.classId);
        if (!classId || !q.findClassById.get(classId)) {
          return problem(res, 404, 'not-found', 'No such class');
        }

        const body = await readJsonObject(req, res);
        if (!body) return;

        const data = body as Record<string, unknown>;
        const targetRole = data.role === 'ta' || data.role === 'student' ? data.role : null;
        if (!targetRole) {
          return problem(res, 400, 'validation', 'Invalid member role', {
            detail: 'role must be "ta" or "student"',
          });
        }

        const rawUsername =
          typeof data.username === 'string'
            ? data.username.trim()
            : typeof data.name === 'string'
              ? data.name.trim()
              : '';
        const rawEmail = typeof data.email === 'string' ? data.email.trim() : '';
        const rawPassword = typeof data.password === 'string' ? data.password : '';

        if (!rawUsername && !rawEmail) {
          return problem(res, 400, 'validation', 'Missing user identifier', {
            detail: 'Provide username or email',
          });
        }

        let user =
          (rawUsername
            ? (q.findUserByName.get(rawUsername) as MemberRow | undefined)
            : undefined) ??
          (rawEmail ? (q.findUserByEmail.get(rawEmail) as MemberRow | undefined) : undefined);

        if (!user) {
          if (rawPassword.length < 8) {
            return problem(res, 400, 'validation', 'Password required for new user', {
              detail: 'New user accounts require a password of at least 8 characters',
            });
          }
          const finalName = rawUsername || rawEmail.split('@')[0];
          const finalEmail = rawEmail || `${finalName}@leetkob.local`;
          if (q.findUserByName.get(finalName) || q.findUserByEmail.get(finalEmail)) {
            return problem(res, 409, 'conflict', 'Username or email already exists');
          }
          const placeholderToken = `usr_${randomBytes(16).toString('hex')}`;
          try {
            user = q.insertUser.get(
              finalName,
              targetRole,
              placeholderToken,
              finalEmail,
              hashPassword(rawPassword),
            ) as unknown as MemberRow;
          } catch (err) {
            if (err instanceof Error && /UNIQUE/i.test(err.message)) {
              return problem(res, 409, 'conflict', 'Username or email already exists');
            }
            throw err;
          }
        } else if (targetRole === 'ta' && user.role === 'student') {
          return problem(res, 400, 'validation', 'Role mismatch', {
            detail: 'Cannot assign a student account as TA staff',
          });
        } else if (targetRole === 'student' && user.role !== 'student') {
          return problem(res, 400, 'validation', 'Role mismatch', {
            detail: 'Cannot enroll a staff account as a student',
          });
        }

        if (targetRole === 'ta') {
          q.addStaff.run(classId, user.id);
        } else {
          q.addEnrollment.run(classId, user.id);
        }

        return send(res, 201, {
          classId,
          memberRole: targetRole,
          user: {
            id: Number(user.id),
            name: user.name,
            email: user.email ?? null,
            role: user.role,
          },
        });
      },
    ],
  ];
}
