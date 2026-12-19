import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './auth.js';
import type { SeedUser } from './types.js';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

// Default reference accounts for local development and automated tests:
//   class 1  TA: ta_a  students: stu1, stu2, stu4
//     lab 1 (deadline passed): submission 1 violation (unreviewed), submission 2 pass
//   class 2  TA: ta_b  students: stu3
//     lab 2 (deadline passed): submission 3 violation (confirmed)
//     lab 3 (deadline in future: 2099-12-31 23:59:59)
//   admin: every class
export const USERS: SeedUser[] = [
  { id: 1, name: 'admin', role: 'admin', token: 'tok-admin', email: 'admin@leetkob.local' },
  { id: 2, name: 'ta_a', role: 'ta', token: 'tok-ta-a', email: 'ta_a@leetkob.local' },
  { id: 3, name: 'ta_b', role: 'ta', token: 'tok-ta-b', email: 'ta_b@leetkob.local' },
  { id: 4, name: 'stu1', role: 'student', token: 'tok-stu1', email: 'stu1@leetkob.local' },
  { id: 5, name: 'stu2', role: 'student', token: 'tok-stu2', email: 'stu2@leetkob.local' },
  { id: 6, name: 'stu3', role: 'student', token: 'tok-stu3', email: 'stu3@leetkob.local' },
  { id: 7, name: 'stu4', role: 'student', token: 'tok-stu4', email: 'stu4@leetkob.local' },
];

/** Applies pending SQL migrations in alphabetical order. */
export function migrate(db: DatabaseSync): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const applied = new Set(
    (db.prepare('SELECT filename FROM schema_migrations').all() as Array<{ filename: string }>).map(
      (r) => r.filename,
    ),
  );
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const markApplied = db.prepare('INSERT INTO schema_migrations (filename) VALUES (?)');
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(sql);
      markApplied.run(file);
      db.exec('COMMIT;');
      newlyApplied.push(file);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
  return newlyApplied;
}

let cachedDemoPasswordHash: string | null = null;
function getDemoPasswordHash(): string {
  if (!cachedDemoPasswordHash) {
    cachedDemoPasswordHash = hashPassword('leetkob123');
  }
  return cachedDemoPasswordHash;
}

/** Idempotently seeds reference users, classes, labs, and submissions. */
export function seedDemoData(db: DatabaseSync): void {
  const passwordHash = getDemoPasswordHash();
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, name, role, token, email, password_hash) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const backfillUser = db.prepare(
    'UPDATE users SET email = COALESCE(email, ?), password_hash = COALESCE(password_hash, ?) WHERE id = ?',
  );
  for (const u of USERS) {
    insertUser.run(u.id, u.name, u.role, u.token, u.email, passwordHash);
    backfillUser.run(u.email, passwordHash, u.id);
  }

  db.exec(`
    INSERT OR IGNORE INTO class_staff VALUES (1, 2), (2, 3);
    INSERT OR IGNORE INTO enrollments VALUES (1, 4), (1, 5), (2, 6), (1, 7);
    INSERT OR IGNORE INTO labs (id, class_id, title, deadline_at) VALUES
      (1, 1, 'Merge sort', '2026-11-01 00:00:00'),
      (2, 2, 'Merge sort', '2026-11-01 00:00:00'),
      (3, 2, 'Binary search', '2099-12-31 23:59:59');
    INSERT OR IGNORE INTO submissions (id, lab_id, student_id, verdict, decision, submitted_at) VALUES
      (1, 1, 4, 'violation', NULL, '2026-10-31 23:59:59'),
      (2, 1, 5, 'pass', NULL, '2026-10-31 23:59:59'),
      (3, 2, 6, 'violation', 'confirm', '2026-10-31 23:59:59');
  `);
}

export interface OpenDbOptions {
  migrateOnOpen?: boolean;
  seed?: boolean;
}

/**
 * Opens a SQLite database connection. In-memory databases are migrated and seeded
 * automatically for test/dev ergonomics; file-backed databases enable WAL + busy_timeout
 * and rely on explicit `npm run migrate` (Session 8 container lifecycle rule).
 */
export function open(databaseUrl = ':memory:', options: OpenDbOptions = {}): DatabaseSync {
  const isMemory = databaseUrl === ':memory:';
  if (!isMemory) {
    mkdirSync(dirname(databaseUrl), { recursive: true });
  }
  const db = new DatabaseSync(databaseUrl);
  if (!isMemory) {
    // Set busy_timeout FIRST so concurrent worker writes cannot fail PRAGMA journal_mode = WAL.
    db.exec('PRAGMA busy_timeout = 10000;');
    const currentMode = db.prepare('PRAGMA journal_mode;').get() as
      { journal_mode?: string } | undefined;
    if (String(currentMode?.journal_mode ?? '').toLowerCase() !== 'wal') {
      db.exec('PRAGMA journal_mode = WAL;');
    }
  }
  db.exec('PRAGMA foreign_keys = ON;');
  if (options.migrateOnOpen ?? isMemory) {
    migrate(db);
  }
  if (options.seed ?? isMemory) {
    seedDemoData(db);
  }
  return db;
}
