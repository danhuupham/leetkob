// A judge job that exhausts its attempts must end as `failed` and be recoverable by staff,
// so one broken job can never block a whole lab from being published.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { processNextJob, type WorkerOptions } from '../../dist/worker.js';
import { startApp } from '../helpers.ts';

const SUB_ID = 50;

function insertJudgeJob(db: DatabaseSync, status: string, attempts: number, lockedAgeSec = 0) {
  db.prepare(
    `INSERT INTO submissions
       (id, lab_id, student_id, verdict, code, judge_status, test_verdict, submitted_at)
     VALUES (?, 1, 7, 'unsure', 'int main() {}', ?, 'PENDING', '2026-10-31 23:59:59')`,
  ).run(SUB_ID, status === 'running' ? 'running' : 'queued');
  db.prepare(
    `INSERT INTO judge_jobs (submission_id, status, attempts, locked_at)
     VALUES (?, ?, ?, CASE WHEN ? = 'running' THEN datetime('now', '-' || ? || ' seconds') END)`,
  ).run(SUB_ID, status, attempts, status, lockedAgeSec);
}

function readJob(db: DatabaseSync) {
  return db
    .prepare(
      'SELECT status, attempts, locked_at, finished_at FROM judge_jobs WHERE submission_id = ?',
    )
    .get(SUB_ID) as {
    status: string;
    attempts: number;
    locked_at: string | null;
    finished_at: string | null;
  };
}

function workerFor(db: DatabaseSync): WorkerOptions {
  return {
    db,
    maxAttempts: 3,
    sandboxRunner: async () => ({
      testVerdict: 'AC',
      compileStderr: '',
      testResults: [{ ordinal: 1, verdict: 'AC' }],
      durationMs: 1,
    }),
    constraintChecker: async () => [],
  };
}

test('worker marks a stale running job as failed once its attempts are exhausted', async () => {
  const app = await startApp();
  try {
    insertJudgeJob(app.db, 'running', 3, 120);

    assert.equal(await processNextJob(workerFor(app.db)), false);

    const job = readJob(app.db);
    assert.equal(job.status, 'failed');
    assert.equal(job.locked_at, null);
    assert.ok(job.finished_at);
    const sub = app.db.prepare('SELECT judge_status FROM submissions WHERE id = ?').get(SUB_ID) as {
      judge_status: string;
    };
    assert.equal(sub.judge_status, 'queued');
  } finally {
    await app.close();
  }
});

test('worker leaves a final attempt that still holds a fresh lock untouched', async () => {
  const app = await startApp();
  try {
    insertJudgeJob(app.db, 'running', 3, 5);
    assert.equal(await processNextJob(workerFor(app.db)), false);
    assert.equal(readJob(app.db).status, 'running');
  } finally {
    await app.close();
  }
});

test('staff re-judges a failed job, which then unblocks publishing', async () => {
  const app = await startApp();
  try {
    insertJudgeJob(app.db, 'failed', 3);
    await app.as('ta_a').post('/api/submissions/1/review', { decision: 'confirm' });

    const blocked = await app.as('ta_a').post('/api/labs/1/publish');
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.type, /\/reviews-pending$/);

    const res = await app.as('ta_a').post(`/api/submissions/${SUB_ID}/rejudge`);
    assert.equal(res.status, 202);
    assert.deepEqual(res.body, { id: SUB_ID, status: 'queued' });
    const requeued = readJob(app.db);
    assert.equal(requeued.status, 'queued');
    assert.equal(requeued.attempts, 0);
    assert.equal(requeued.finished_at, null);

    assert.equal(await processNextJob(workerFor(app.db)), true);
    assert.equal(readJob(app.db).status, 'done');

    const published = await app.as('ta_a').post('/api/labs/1/publish');
    assert.equal(published.status, 200);
  } finally {
    await app.close();
  }
});

test('rejudge checks role and class ownership before changing the job', async () => {
  const app = await startApp();
  try {
    insertJudgeJob(app.db, 'failed', 3);
    const path = `/api/submissions/${SUB_ID}/rejudge`;
    for (const [user, status] of [
      [null, 401],
      ['stu4', 403],
      ['stu1', 403],
      ['stu3', 404],
      ['ta_b', 404],
    ] as const) {
      const res = await app.as(user).post(path);
      assert.equal(res.status, status, `${user}`);
      assert.match(res.type, /application\/problem\+json/);
    }
    assert.equal(readJob(app.db).status, 'failed');

    for (const bad of ['0', 'abc', '9999']) {
      const res = await app.as('ta_a').post(`/api/submissions/${bad}/rejudge`);
      assert.equal(res.status, 404);
    }
  } finally {
    await app.close();
  }
});

test('rejudge refuses jobs that have not failed and labs already published', async () => {
  const app = await startApp();
  try {
    insertJudgeJob(app.db, 'queued', 0);
    const path = `/api/submissions/${SUB_ID}/rejudge`;
    for (const status of ['queued', 'running', 'done']) {
      app.db.prepare('UPDATE judge_jobs SET status = ?').run(status);
      const res = await app.as('ta_a').post(path);
      assert.equal(res.status, 409);
      assert.match(res.body.type, /\/job-not-failed$/);
      assert.equal(readJob(app.db).status, status);
    }

    // Seeded submission 1 predates the judge queue and has no job at all.
    const noJob = await app.as('ta_a').post('/api/submissions/1/rejudge');
    assert.equal(noJob.status, 409);
    assert.match(noJob.body.type, /\/job-not-failed$/);

    app.db.prepare("UPDATE judge_jobs SET status = 'failed'").run();
    app.db.prepare("UPDATE labs SET published_at = datetime('now') WHERE id = 1").run();
    const published = await app.as('ta_a').post(path);
    assert.equal(published.status, 409);
    assert.match(published.body.type, /\/already-published$/);
    assert.equal(readJob(app.db).status, 'failed');
  } finally {
    await app.close();
  }
});
