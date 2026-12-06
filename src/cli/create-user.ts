// CLI utility for creating user accounts with salted scrypt password hashes.
// Usage:
//   npm run create-user -- --name alice --email alice@hcmus.edu.vn --role student --password <secret> [--class-id 1]
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { hashPassword, parsePositiveInt } from '../auth.js';
import { config } from '../config.js';
import { migrate, open } from '../db.js';
import type { UserRole } from '../types.js';

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    email: { type: 'string' },
    role: { type: 'string' },
    password: { type: 'string' },
    'class-id': { type: 'string' },
  },
});

const name = (values.name ?? '').trim();
const email = (values.email ?? '').trim() || null;
const role = values.role as UserRole | undefined;
const password = values.password ?? process.env.LEETKOB_USER_PASSWORD ?? '';
const classIdRaw = values['class-id'];
const classId = classIdRaw !== undefined ? parsePositiveInt(classIdRaw) : null;

if (!name) {
  console.error('Error: --name is required');
  process.exit(1);
}
if (role !== 'admin' && role !== 'ta' && role !== 'student') {
  console.error('Error: --role must be admin, ta, or student');
  process.exit(1);
}
if (password.length < 8) {
  console.error('Error: password must be at least 8 characters');
  process.exit(1);
}
if (classIdRaw !== undefined && !classId) {
  console.error('Error: --class-id must be a positive integer');
  process.exit(1);
}

const db = open(config.databaseUrl, { migrateOnOpen: false, seed: false });
try {
  migrate(db);
  const existing = db.prepare('SELECT id FROM users WHERE LOWER(name) = LOWER(?)').get(name) as
    { id: number } | undefined;
  if (existing) {
    console.error(`Error: user "${name}" already exists (id=${existing.id})`);
    process.exit(1);
  }

  const placeholderToken = `usr_${randomBytes(16).toString('hex')}`;
  const inserted = db
    .prepare(
      'INSERT INTO users (name, role, token, email, password_hash) VALUES (?, ?, ?, ?, ?) RETURNING id',
    )
    .get(name, role, placeholderToken, email, hashPassword(password)) as { id: number };

  if (classId) {
    const cls = db.prepare('SELECT id FROM classes WHERE id = ?').get(classId);
    if (!cls) {
      console.error(`Warning: class ${classId} not found; skipping membership assignment`);
    } else if (role === 'ta') {
      db.prepare('INSERT OR IGNORE INTO class_staff (class_id, user_id) VALUES (?, ?)').run(
        classId,
        inserted.id,
      );
    } else if (role === 'student') {
      db.prepare('INSERT OR IGNORE INTO enrollments (class_id, user_id) VALUES (?, ?)').run(
        classId,
        inserted.id,
      );
    }
  }

  console.log(`Created ${role} user "${name}" (id=${inserted.id}) in ${config.databaseUrl}`);
} finally {
  db.close();
}
