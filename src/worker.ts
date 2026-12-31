import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { config, type SandboxConfig } from './config.js';
import { selectPassSample, shuffleIds } from './grades.js';
import { DB_SLO_ALERT_IDS, evaluateSloAlerts, recordSloAlertTransitions } from './obs/alerts.js';
import { writeStructuredLog } from './obs/logger.js';
import { MetricsRegistry } from './obs/metrics.js';
import { newTraceId, recordSpan } from './obs/tracer.js';
import type { EvidenceLine } from './types.js';

function parseSqliteUtcMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const iso = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export interface SandboxResult {
  testVerdict: 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'CE';
  compileStderr: string;
  testResults: Array<{ ordinal: number; verdict: string }>;
  durationMs: number;
}

export interface ConstraintResult {
  constraintCode: string;
  verdict: 'pass' | 'violation' | 'unsure';
  source: 'hard_rule' | 'model';
  unsureReason?:
    | 'model-unsure'
    | 'schema-invalid'
    | 'evidence-mismatch'
    | 'model-timeout'
    | 'cost-cap-exceeded'
    | 'model-off'
    | null;
  evidence: EvidenceLine[];
  rationale?: string;
}

export interface WorkerOptions {
  db: DatabaseSync;
  sandboxRunner: (args: {
    jobId: number;
    code: string;
    tests: Array<{ ordinal: number; inputText: string; expectedOutput: string }>;
    cpuLimitSec: number;
    memoryLimitMb: number;
    sandboxConfig: SandboxConfig;
  }) => Promise<SandboxResult>;
  constraintChecker: (args: {
    jobId: number;
    submissionId: number;
    labId: number;
    code: string;
    constraints: Array<{ id: string; text: string }>;
    traceId?: string;
  }) => Promise<ConstraintResult[]>;
  maxAttempts?: number;
  heartbeatIntervalMs?: number;
  rng?: () => number;
}

/**
 * Reconciles `queued_for_review` across all counted AC verdicts of a lab so every
 * `violation`, every `unsure`, and a server-drawn random 10% (ceil) of `pass` verdicts
 * sit in the TA review queue (`FAQ-10`, `PA#4` Criterion 4).
 */
function reconcileLabReviewQueue(db: DatabaseSync, labId: number, rng?: () => number): void {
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

  const passRows = db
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
    .all(labId) as Array<{ id: number; queued_for_review: number; ta_decision: string | null }>;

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

export interface ClaimedJob {
  id: number;
  submission_id: number;
  attempts: number;
  lease_token: string;
  trace_id: string | null;
  enqueued_at?: string | null;
}

/** Atomically claims the oldest available job within the attempt limit using a fresh lease token. */
export function claimNextJob(db: DatabaseSync, maxAttempts = 3): ClaimedJob | undefined {
  const leaseToken = randomUUID();
  return db
    .prepare(
      `
    UPDATE judge_jobs
    SET status = 'running',
        locked_at = datetime('now'),
        started_at = COALESCE(started_at, datetime('now')),
        attempts = attempts + 1,
        lease_token = ?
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
    RETURNING id, submission_id, attempts, lease_token, trace_id, enqueued_at
  `,
    )
    .get(leaseToken, maxAttempts) as ClaimedJob | undefined;
}

/**
 * Marks jobs whose worker died during the final attempt as `failed`. `claimNextJob` never picks
 * them up again, so without this they would stay `running` and block Publish forever.
 */
function failExhaustedJobs(db: DatabaseSync, maxAttempts: number): void {
  let failed: Array<{
    id: number;
    submission_id: number;
    attempts: number;
    trace_id: string | null;
  }>;
  db.exec('BEGIN IMMEDIATE');
  try {
    failed = db
      .prepare(
        `
        UPDATE judge_jobs
        SET status = 'failed',
            locked_at = NULL,
            lease_token = NULL,
            finished_at = datetime('now')
        WHERE status = 'running'
          AND locked_at <= datetime('now', '-60 seconds')
          AND attempts >= ?
        RETURNING id, submission_id, attempts, trace_id
      `,
      )
      .all(maxAttempts) as unknown as Array<{
      id: number;
      submission_id: number;
      attempts: number;
      trace_id: string | null;
    }>;
    const resetSubmission = db.prepare(
      "UPDATE submissions SET judge_status = 'queued' WHERE id = ?",
    );
    for (const job of failed) resetSubmission.run(job.submission_id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  for (const job of failed) {
    writeStructuredLog(db, {
      level: 'error',
      service: 'worker',
      traceId: job.trace_id,
      submissionId: job.submission_id,
      event: 'judge.failed',
      meta: { jobId: job.id, attempts: job.attempts, error: 'Worker lost on final attempt' },
    });
  }
}

/** Processes one job, or returns false if none exists. */
export async function processNextJob({
  db,
  sandboxRunner,
  constraintChecker,
  maxAttempts = 3,
  heartbeatIntervalMs = 20_000,
  rng,
}: WorkerOptions): Promise<boolean> {
  const job = claimNextJob(db, maxAttempts);

  if (!job) {
    failExhaustedJobs(db, maxAttempts);
    return false;
  }

  const jobTraceId = job.trace_id || newTraceId();
  const jobStartNs = process.hrtime.bigint();
  const enqueuedMs = parseSqliteUtcMs(job.enqueued_at);
  const queueWaitMs = enqueuedMs !== null ? Math.max(0, Date.now() - enqueuedMs) : 0;

  recordSpan(db, {
    traceId: jobTraceId,
    submissionId: job.submission_id,
    spanName: 'queue.wait',
    service: 'worker',
    status: 'ok',
    durationMs: queueWaitMs,
    meta: { jobId: job.id, attempts: job.attempts },
  });
  writeStructuredLog(db, {
    level: 'info',
    service: 'worker',
    traceId: jobTraceId,
    submissionId: job.submission_id,
    durationMs: queueWaitMs,
    event: 'queue.claimed',
    meta: { jobId: job.id, submissionId: job.submission_id, attempts: job.attempts },
  });

  const renewStmt = db.prepare(
    `UPDATE judge_jobs SET locked_at = datetime('now') WHERE id = ? AND status = 'running' AND lease_token = ?`,
  );
  const heartbeat =
    heartbeatIntervalMs > 0
      ? setInterval(() => {
          try {
            const renewed = renewStmt.run(job.id, job.lease_token);
            if (Number(renewed.changes) === 0 && heartbeat !== null) {
              clearInterval(heartbeat);
            }
          } catch {
            // Ignore if DB handle closed during shutdown.
          }
        }, heartbeatIntervalMs)
      : null;
  heartbeat?.unref();

  try {
    const submission = db
      .prepare(
        `
        SELECT s.id, s.lab_id, s.code,
               l.cpu_limit_sec, l.memory_limit_mb
        FROM submissions s
        JOIN labs l ON l.id = s.lab_id
        WHERE s.id = ?
      `,
      )
      .get(job.submission_id) as
      | {
          id: number;
          lab_id: number;
          code: string;
          cpu_limit_sec: number;
          memory_limit_mb: number;
        }
      | undefined;

    if (!submission) {
      throw new Error('Job submission not found');
    }

    db.prepare(
      `
      UPDATE submissions
      SET judge_status = 'running'
      WHERE id = ?
        AND EXISTS (
          SELECT 1 FROM judge_jobs
          WHERE id = ? AND status = 'running' AND lease_token = ?
        )
    `,
    ).run(submission.id, job.id, job.lease_token);

    const tests = (
      db
        .prepare(
          `
        SELECT ordinal, input_text, expected_output
        FROM lab_tests
        WHERE lab_id = ?
        ORDER BY ordinal ASC
      `,
        )
        .all(submission.lab_id) as Array<{
        ordinal: number;
        input_text: string;
        expected_output: string;
      }>
    ).map((r) => ({
      ordinal: r.ordinal,
      inputText: r.input_text,
      expectedOutput: r.expected_output,
    }));

    const sandboxStartNs = process.hrtime.bigint();
    const result = await sandboxRunner({
      jobId: job.id,
      code: submission.code,
      tests,
      cpuLimitSec: submission.cpu_limit_sec,
      memoryLimitMb: submission.memory_limit_mb,
      sandboxConfig: config.sandbox,
    });
    const sandboxDurMs = Number(process.hrtime.bigint() - sandboxStartNs) / 1e6;

    recordSpan(db, {
      traceId: jobTraceId,
      submissionId: submission.id,
      spanName: 'sandbox.run',
      service: 'worker',
      status: 'ok',
      durationMs: sandboxDurMs,
      meta: {
        jobId: job.id,
        submissionId: submission.id,
        testVerdict: result.testVerdict,
        testCount: tests.length,
      },
    });
    writeStructuredLog(db, {
      level: 'info',
      service: 'worker',
      traceId: jobTraceId,
      submissionId: submission.id,
      durationMs: sandboxDurMs,
      event: 'sandbox.completed',
      meta: {
        jobId: job.id,
        submissionId: submission.id,
        testVerdict: result.testVerdict,
        testCount: tests.length,
      },
    });

    const constraints = (
      db
        .prepare(
          `
        SELECT constraint_code, rule_text
        FROM lab_constraints
        WHERE lab_id = ?
        ORDER BY id ASC
      `,
        )
        .all(submission.lab_id) as Array<{
        constraint_code: string;
        rule_text: string;
      }>
    ).map((r) => ({
      id: r.constraint_code,
      text: r.rule_text,
    }));

    let verdicts: ConstraintResult[] = [];

    if (result.testVerdict === 'AC' && constraints.length > 0) {
      verdicts = await constraintChecker({
        jobId: job.id,
        submissionId: submission.id,
        labId: submission.lab_id,
        code: submission.code,
        constraints,
        traceId: jobTraceId,
      });
    }

    const storeStartNs = process.hrtime.bigint();
    db.exec('BEGIN IMMEDIATE');

    try {
      // Fence on (id, status='running', lease_token) so a stale worker cannot overwrite a newer claim or re-judge.
      const completeRes = db
        .prepare(
          `
        UPDATE judge_jobs
        SET status = 'done',
            locked_at = NULL,
            lease_token = NULL,
            finished_at = datetime('now')
        WHERE id = ? AND status = 'running' AND lease_token = ?
      `,
        )
        .run(job.id, job.lease_token);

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

    const storeDurMs = Number(process.hrtime.bigint() - storeStartNs) / 1e6;
    recordSpan(db, {
      traceId: jobTraceId,
      submissionId: submission.id,
      spanName: 'db.store_verdicts',
      service: 'worker',
      status: 'ok',
      durationMs: storeDurMs,
      meta: {
        jobId: job.id,
        submissionId: submission.id,
        verdictCount: verdicts.length,
        testVerdict: result.testVerdict,
      },
    });

    const durMs = Number(process.hrtime.bigint() - jobStartNs) / 1e6;
    recordSpan(db, {
      traceId: jobTraceId,
      submissionId: submission.id,
      spanName: 'worker.judge',
      service: 'worker',
      status: 'ok',
      durationMs: durMs,
      meta: { jobId: job.id, submissionId: submission.id, verdict: result.testVerdict },
    });
    writeStructuredLog(db, {
      level: 'info',
      service: 'worker',
      traceId: jobTraceId,
      submissionId: submission.id,
      durationMs: durMs,
      event: 'judge.completed',
      meta: { jobId: job.id, submissionId: submission.id, verdict: result.testVerdict },
    });

    return true;
  } catch (error) {
    const durMs = Number(process.hrtime.bigint() - jobStartNs) / 1e6;
    recordSpan(db, {
      traceId: jobTraceId,
      submissionId: job.submission_id,
      spanName: 'worker.judge',
      service: 'worker',
      status: 'error',
      durationMs: durMs,
      meta: { jobId: job.id, submissionId: job.submission_id },
    });
    writeStructuredLog(db, {
      level: 'error',
      service: 'worker',
      traceId: jobTraceId,
      submissionId: job.submission_id,
      durationMs: durMs,
      event: 'judge.failed',
      meta: {
        jobId: job.id,
        submissionId: job.submission_id,
        error: error instanceof Error ? error.message : String(error),
      },
    });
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
              lease_token = NULL,
              finished_at = CASE WHEN ? THEN datetime('now') ELSE finished_at END
          WHERE id = ? AND status = 'running' AND lease_token = ?
        `,
          )
          .run(shouldRetry ? 'queued' : 'failed', shouldRetry ? 0 : 1, job.id, job.lease_token);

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

/** Polls with `concurrency` worker slots until stopped with AbortController. */
export async function startWorkerLoop(
  options: WorkerOptions & {
    signal?: AbortSignal;
    pollIntervalMs?: number;
    concurrency?: number;
    onError?: (err: unknown) => void;
  },
): Promise<void> {
  const {
    signal,
    pollIntervalMs = 250,
    concurrency = 1,
    onError = (err: unknown) => console.error('Worker job error:', err),
  } = options;

  const slotCount = Math.max(1, Math.min(16, Math.floor(concurrency)));
  const workerMetrics = new MetricsRegistry();
  let lastSloCheckAt = 0;

  function maybeEvaluateWorkerSlo(): void {
    const now = Date.now();
    if (now - lastSloCheckAt < 10_000) return;
    lastSloCheckAt = now;
    try {
      const snap = workerMetrics.snapshot(options.db, now);
      const alerts = evaluateSloAlerts(snap);
      recordSloAlertTransitions(options.db, alerts, null, DB_SLO_ALERT_IDS);
    } catch {
      // Ignore transient DB errors during shutdown.
    }
  }

  async function runSlot(slotIdx: number): Promise<void> {
    while (!signal?.aborted) {
      if (slotIdx === 0) maybeEvaluateWorkerSlo();
      try {
        const processed = await processNextJob(options);
        if (processed) {
          if (slotIdx === 0) maybeEvaluateWorkerSlo();
          continue;
        }
      } catch (err) {
        onError(err);
      }

      if (signal?.aborted) break;
      await new Promise<void>((resolve) => {
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, pollIntervalMs);

        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  await Promise.all(Array.from({ length: slotCount }, (_, idx) => runSlot(idx)));
}
