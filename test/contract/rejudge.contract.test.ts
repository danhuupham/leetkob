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

test('stale worker resumed after re-judge cannot heartbeat, overwrite, or fail the new claim', async () => {
  for (const staleOutcome of ['resolve', 'reject'] as const) {
    const app = await startApp();
    try {
      app.db.exec(`
        INSERT INTO lab_constraints (lab_id, constraint_code, rule_text, deduction)
        VALUES (1, 'C1', 'Do not use std::sort', 3);
      `);
      insertJudgeJob(app.db, 'queued', 0);

      let markWorker1Started!: () => void;
      const worker1Started = new Promise<void>((resolve) => {
        markWorker1Started = resolve;
      });
      let resumeWorker1!: () => void;
      const worker1Gate = new Promise<void>((resolve) => {
        resumeWorker1 = resolve;
      });

      const worker1Promise = processNextJob({
        db: app.db,
        maxAttempts: 1,
        heartbeatIntervalMs: 15,
        sandboxRunner: async () => {
          markWorker1Started();
          await worker1Gate;
          if (staleOutcome === 'reject') {
            throw new Error('Stale worker crashed after re-judge');
          }
          return {
            testVerdict: 'WA',
            compileStderr: '',
            testResults: [{ ordinal: 1, verdict: 'WA' }],
            durationMs: 1,
          };
        },
        constraintChecker: async () => [
          {
            constraintCode: 'C1',
            verdict: 'violation',
            source: 'hard_rule',
            evidence: [{ line: 1, text: 'int main() {}' }],
          },
        ],
      });

      await worker1Started;
      const firstClaim = app.db
        .prepare('SELECT attempts, lease_token FROM judge_jobs WHERE submission_id = ?')
        .get(SUB_ID) as { attempts: number; lease_token: string | null };
      assert.equal(firstClaim.attempts, 1);
      assert.ok(firstClaim.lease_token);

      // Expire worker 1's lock and mark the exhausted attempt as failed.
      app.db
        .prepare(
          `UPDATE judge_jobs SET locked_at = datetime('now', '-120 seconds') WHERE submission_id = ?`,
        )
        .run(SUB_ID);
      assert.equal(await processNextJob({ ...workerFor(app.db), maxAttempts: 1 }), false);
      assert.equal(readJob(app.db).status, 'failed');

      // Staff re-judges the submission, resetting attempts back to 0.
      const rejudgeRes = await app.as('ta_a').post(`/api/submissions/${SUB_ID}/rejudge`);
      assert.equal(rejudgeRes.status, 202);

      let markWorker2Started!: () => void;
      const worker2Started = new Promise<void>((resolve) => {
        markWorker2Started = resolve;
      });
      let resumeWorker2!: () => void;
      const worker2Gate = new Promise<void>((resolve) => {
        resumeWorker2 = resolve;
      });

      const worker2Promise = processNextJob({
        db: app.db,
        maxAttempts: 1,
        heartbeatIntervalMs: 0,
        sandboxRunner: async () => {
          markWorker2Started();
          await worker2Gate;
          return {
            testVerdict: 'AC',
            compileStderr: '',
            testResults: [{ ordinal: 1, verdict: 'AC' }],
            durationMs: 1,
          };
        },
        constraintChecker: async () => [
          {
            constraintCode: 'C1',
            verdict: 'pass',
            source: 'hard_rule',
            evidence: [],
          },
        ],
      });

      await worker2Started;
      const secondClaim = app.db
        .prepare('SELECT attempts, lease_token FROM judge_jobs WHERE submission_id = ?')
        .get(SUB_ID) as { attempts: number; lease_token: string | null };
      assert.equal(secondClaim.attempts, 1);
      assert.ok(secondClaim.lease_token);
      assert.notEqual(secondClaim.lease_token, firstClaim.lease_token);

      // Pin worker 2's locked_at in the past and wait for worker 1's 15ms heartbeat ticks.
      const sentinelLockedAt = '2026-10-31 00:00:00';
      app.db
        .prepare('UPDATE judge_jobs SET locked_at = ? WHERE submission_id = ?')
        .run(sentinelLockedAt, SUB_ID);
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(
        readJob(app.db).locked_at,
        sentinelLockedAt,
        'Stale worker heartbeat must not refresh the new claim lease',
      );

      // Resume stale worker 1 first: it must not complete, fail, or touch submission results.
      resumeWorker1();
      if (staleOutcome === 'reject') {
        await assert.rejects(() => worker1Promise, /Stale worker crashed after re-judge/);
      } else {
        await worker1Promise;
      }

      const jobDuringWorker2 = app.db
        .prepare('SELECT status, attempts, lease_token FROM judge_jobs WHERE submission_id = ?')
        .get(SUB_ID) as { status: string; attempts: number; lease_token: string | null };
      assert.equal(jobDuringWorker2.status, 'running');
      assert.equal(jobDuringWorker2.lease_token, secondClaim.lease_token);

      const subDuringWorker2 = app.db
        .prepare('SELECT judge_status, test_verdict FROM submissions WHERE id = ?')
        .get(SUB_ID) as { judge_status: string; test_verdict: string };
      assert.equal(subDuringWorker2.judge_status, 'running');
      assert.equal(subDuringWorker2.test_verdict, 'PENDING');

      // Now resume worker 2: only the active claim commits results.
      resumeWorker2();
      assert.equal(await worker2Promise, true);

      const finalJob = readJob(app.db);
      assert.equal(finalJob.status, 'done');
      const finalSub = app.db
        .prepare('SELECT judge_status, test_verdict FROM submissions WHERE id = ?')
        .get(SUB_ID) as { judge_status: string; test_verdict: string };
      assert.equal(finalSub.judge_status, 'done');
      assert.equal(finalSub.test_verdict, 'AC');
      const savedVerdict = app.db
        .prepare(
          'SELECT verdict FROM constraint_verdicts WHERE submission_id = ? AND constraint_code = ?',
        )
        .get(SUB_ID, 'C1') as { verdict: string };
      assert.equal(savedVerdict.verdict, 'pass');
    } finally {
      await app.close();
    }
  }
});
