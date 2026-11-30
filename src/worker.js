import { config } from './config.js';
import { selectPassSample, shuffleIds } from './grades.js';

/**
 * Reconciles `queued_for_review` across all counted AC verdicts of a lab so every
 * `violation`, every `unsure`, and a server-drawn random 10% (ceil) of `pass` verdicts
 * sit in the TA review queue (`FAQ-10`, `PA#4` Criterion 4).
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} labId
 * @param {() => number} [rng]
 */
function reconcileLabReviewQueue(db, labId, rng) {
  // Clear unreviewed queue flags on superseded or non-counted submissions (FAQ-02)
  db.prepare(
    `
    UPDATE constraint_verdicts
    SET queued_for_review = 0
    WHERE ta_decision IS NULL
      AND submission_id IN (
        SELECT s.id
        FROM submissions s
        JOIN labs l ON l.id = s.lab_id
        WHERE s.lab_id = ?
          AND s.id != COALESCE((
            SELECT MAX(s2.id)
            FROM submissions s2
            WHERE s2.lab_id = s.lab_id
              AND s2.student_id = s.student_id
              AND s2.submitted_at <= l.deadline_at
          ), -1)
      )
  `,
  ).run(labId);

  // Ensure every counted AC violation and unsure verdict is queued
  db.prepare(
    `
    UPDATE constraint_verdicts
    SET queued_for_review = 1
    WHERE verdict IN ('violation', 'unsure')
      AND submission_id IN (
        SELECT s.id
        FROM submissions s
        JOIN labs l ON l.id = s.lab_id
        WHERE s.lab_id = ?
          AND s.test_verdict = 'AC'
          AND s.id = (
            SELECT MAX(s2.id)
            FROM submissions s2
            WHERE s2.lab_id = s.lab_id
              AND s2.student_id = s.student_id
              AND s2.submitted_at <= l.deadline_at
          )
      )
  `,
  ).run(labId);

  const passRows =
    /** @type {Array<{ id: number, queued_for_review: number, ta_decision: string | null }>} */ (
      db
        .prepare(
          `
      SELECT cv.id, cv.queued_for_review, cv.ta_decision
      FROM constraint_verdicts cv
      JOIN submissions s ON s.id = cv.submission_id
      JOIN labs l ON l.id = s.lab_id
      WHERE s.lab_id = ?
        AND s.test_verdict = 'AC'
        AND s.id = (
          SELECT MAX(s2.id)
          FROM submissions s2
          WHERE s2.lab_id = s.lab_id
            AND s2.student_id = s.student_id
            AND s2.submitted_at <= l.deadline_at
        )
        AND cv.verdict = 'pass'
      ORDER BY cv.id ASC
    `,
        )
        .all(labId)
    );

  if (passRows.length === 0) return;

  const targetK = Math.ceil(passRows.length * 0.1);
  const reviewedCount = passRows.filter((r) => r.ta_decision !== null).length;
  const lockedCount = passRows.filter(
    (r) => r.ta_decision !== null && r.queued_for_review === 1,
  ).length;
  const unreviewedIds = passRows.filter((r) => r.ta_decision === null).map((r) => r.id);

  if (unreviewedIds.length === 0) return;

  // Reset unreviewed pass sample flags before drawing across all counted lab passes
  const clearStmt = db.prepare('UPDATE constraint_verdicts SET queued_for_review = 0 WHERE id = ?');
  for (const id of unreviewedIds) {
    clearStmt.run(id);
  }

  const pickedIds =
    reviewedCount === 0
      ? selectPassSample(unreviewedIds, rng)
      : shuffleIds(unreviewedIds, rng).slice(0, Math.max(0, targetK - lockedCount));

  const markStmt = db.prepare('UPDATE constraint_verdicts SET queued_for_review = 1 WHERE id = ?');
  for (const id of pickedIds) {
    markStmt.run(id);
  }
}

/**
 * Atomically claims the oldest available job within the attempt limit.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} [maxAttempts]
 */
export function claimNextJob(db, maxAttempts = 3) {
  return db
    .prepare(
      `
    UPDATE judge_jobs
    SET status = 'running',
        locked_at = datetime('now'),
        started_at = COALESCE(started_at, datetime('now')),
        attempts = attempts + 1
    WHERE id = (
      SELECT id
      FROM judge_jobs
      WHERE (
        status = 'queued'
        OR (
          status = 'running'
          AND locked_at <= datetime('now', '-60 seconds')
        )
      )
      AND attempts < ?
      ORDER BY id ASC
      LIMIT 1
    )
    RETURNING id, submission_id, attempts, trace_id
  `,
    )
    .get(maxAttempts);
}

/**
 * @typedef {{
 *   testVerdict: 'AC'|'WA'|'TLE'|'MLE'|'RE'|'CE',
 *   compileStderr: string,
 *   testResults: Array<{ordinal:number, verdict:string}>,
 *   durationMs: number
 * }} SandboxResult
 *
 * @typedef {{
 *   constraintCode: string,
 *   verdict: 'pass'|'violation'|'unsure',
 *   source: 'hard_rule'|'model',
 *   unsureReason?: 'model-unsure'|'schema-invalid'|
 *     'evidence-mismatch'|'model-timeout'|'cost-cap-exceeded'|'model-off'|null,
 *   evidence: Array<{line:number,text:string}>,
 *   rationale?: string
 * }} ConstraintResult
 *
 * @typedef {{
 *   db: import('node:sqlite').DatabaseSync,
 *   sandboxRunner: (args: {
 *     jobId: number,
 *     code: string,
 *     tests: Array<{
 *       ordinal:number,
 *       inputText:string,
 *       expectedOutput:string
 *     }>,
 *     cpuLimitSec:number,
 *     memoryLimitMb:number,
 *     sandboxConfig: typeof config.sandbox
 *   }) => Promise<SandboxResult>,
 *   constraintChecker: (args: {
 *     jobId:number,
 *     submissionId:number,
 *     labId:number,
 *     code:string,
 *     constraints:Array<{id:string,text:string}>
 *   }) => Promise<ConstraintResult[]>,
 *   maxAttempts?: number,
 *   heartbeatIntervalMs?: number,
 *   rng?: () => number
 * }} WorkerOptions
 */

/**
 * Processes one job, or returns false if none exists.
 * @param {WorkerOptions} options
 */
export async function processNextJob({
  db,
  sandboxRunner,
  constraintChecker,
  maxAttempts = 3,
  heartbeatIntervalMs = 20_000,
  rng,
}) {
  const job = /** @type {{
    id:number,
    submission_id:number,
    attempts:number,
    trace_id:string|null
  }|undefined} */ (claimNextJob(db, maxAttempts));

  if (!job) return false;

  const renewStmt = db.prepare(
    `UPDATE judge_jobs SET locked_at = datetime('now') WHERE id = ? AND status = 'running' AND attempts = ?`,
  );
  const heartbeat =
    heartbeatIntervalMs > 0
      ? setInterval(() => {
          try {
            renewStmt.run(job.id, job.attempts);
          } catch {
            // Ignore if DB handle closed during shutdown.
          }
        }, heartbeatIntervalMs)
      : null;
  heartbeat?.unref();

  try {
    const submission = /** @type {{
      id:number,
      lab_id:number,
      code:string,
      cpu_limit_sec:number,
      memory_limit_mb:number
    }|undefined} */ (
      db
        .prepare(
          `
        SELECT s.id, s.lab_id, s.code,
               l.cpu_limit_sec, l.memory_limit_mb
        FROM submissions s
        JOIN labs l ON l.id = s.lab_id
        WHERE s.id = ?
      `,
        )
        .get(job.submission_id)
    );

    if (!submission) {
      throw new Error('Job submission not found');
    }

    db.prepare(
      `
      UPDATE submissions
      SET judge_status = 'running'
      WHERE id = ?
    `,
    ).run(submission.id);

    const tests = /** @type {Array<{
      ordinal:number,
      input_text:string,
      expected_output:string
    }>} */ (
      db
        .prepare(
          `
        SELECT ordinal, input_text, expected_output
        FROM lab_tests
        WHERE lab_id = ?
        ORDER BY ordinal ASC
      `,
        )
        .all(submission.lab_id)
    ).map((r) => ({
      ordinal: r.ordinal,
      inputText: r.input_text,
      expectedOutput: r.expected_output,
    }));

    const result = await sandboxRunner({
      jobId: job.id,
      code: submission.code,
      tests,
      cpuLimitSec: submission.cpu_limit_sec,
      memoryLimitMb: submission.memory_limit_mb,
      sandboxConfig: config.sandbox,
    });

    const constraints = /** @type {Array<{
      constraint_code:string,
      rule_text:string
    }>} */ (
      db
        .prepare(
          `
        SELECT constraint_code, rule_text
        FROM lab_constraints
        WHERE lab_id = ?
        ORDER BY id ASC
      `,
        )
        .all(submission.lab_id)
    ).map((r) => ({
      id: r.constraint_code,
      text: r.rule_text,
    }));

    /** @type {ConstraintResult[]} */
    let verdicts = [];

    if (result.testVerdict === 'AC' && constraints.length > 0) {
      verdicts = await constraintChecker({
        jobId: job.id,
        submissionId: submission.id,
        labId: submission.lab_id,
        code: submission.code,
        constraints,
      });
    }

    db.exec('BEGIN IMMEDIATE');

    try {
      // Fence on (id, status='running', attempts) so a stale worker cannot overwrite a newer claim.
      const completeRes = db
        .prepare(
          `
        UPDATE judge_jobs
        SET status = 'done',
            locked_at = NULL,
            finished_at = datetime('now')
        WHERE id = ? AND status = 'running' AND attempts = ?
      `,
        )
        .run(job.id, job.attempts);

      if (Number(completeRes.changes) === 0) {
        db.exec('COMMIT');
        return true;
      }

      if (result.testVerdict === 'AC') {
        const upsert = db.prepare(`
          INSERT INTO constraint_verdicts (
            submission_id,
            constraint_code,
            verdict,
            source,
            unsure_reason,
            evidence_json,
            model_rationale
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(submission_id, constraint_code)
          DO UPDATE SET
            verdict = excluded.verdict,
            source = excluded.source,
            unsure_reason = excluded.unsure_reason,
            evidence_json = excluded.evidence_json,
            model_rationale = excluded.model_rationale
        `);

        for (const v of verdicts) {
          if (!constraints.some((c) => c.id === v.constraintCode)) {
            throw new Error('Unknown constraint code');
          }

          upsert.run(
            submission.id,
            v.constraintCode,
            v.verdict,
            v.source,
            v.unsureReason ?? null,
            JSON.stringify(v.evidence),
            v.rationale ?? null,
          );
        }
      } else {
        db.prepare(
          `
          DELETE FROM constraint_verdicts
          WHERE submission_id = ?
        `,
        ).run(submission.id);
      }

      db.prepare(
        `
        UPDATE submissions
        SET judge_status = 'done',
            test_verdict = ?,
            test_results_json = ?
        WHERE id = ?
      `,
      ).run(result.testVerdict, JSON.stringify(result.testResults), submission.id);

      reconcileLabReviewQueue(db, submission.lab_id, rng);

      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    return true;
  } catch (error) {
    try {
      const shouldRetry = job.attempts < maxAttempts;
      db.exec('BEGIN IMMEDIATE');
      try {
        const failRes = db
          .prepare(
            `
          UPDATE judge_jobs
          SET status = ?,
              locked_at = NULL,
              finished_at = CASE WHEN ? THEN datetime('now') ELSE finished_at END
          WHERE id = ? AND status = 'running' AND attempts = ?
        `,
          )
          .run(shouldRetry ? 'queued' : 'failed', shouldRetry ? 0 : 1, job.id, job.attempts);

        if (Number(failRes.changes) === 1) {
          db.prepare(
            `
            UPDATE submissions
            SET judge_status = 'queued'
            WHERE id = ?
          `,
          ).run(job.submission_id);
        }

        db.exec('COMMIT');
      } catch {
        db.exec('ROLLBACK');
      }
    } catch {
      // Preserve original error if database handle was closed.
    }

    throw error;
  } finally {
    if (heartbeat !== null) {
      clearInterval(heartbeat);
    }
  }
}

/**
 * Polls until stopped with AbortController.
 * @param {WorkerOptions & {
 *   signal?:AbortSignal,
 *   pollIntervalMs?:number,
 *   onError?:(err:unknown)=>void
 * }} options
 */
export async function startWorkerLoop(options) {
  const {
    signal,
    pollIntervalMs = 1000,
    onError = (err) => console.error('Worker job error:', err),
  } = options;

  while (!signal?.aborted) {
    try {
      const processed = await processNextJob(options);
      if (processed) continue;
    } catch (err) {
      onError(err);
    }

    await new Promise((resolve) => {
      const timer = setTimeout(resolve, pollIntervalMs);

      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve(undefined);
        },
        { once: true },
      );
    });
  }
}
