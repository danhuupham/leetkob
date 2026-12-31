// TA review queue listing and individual submission/verdict review decisions.
import type { DatabaseSync } from 'node:sqlite';
import { send, problem, readJson, tagResponseSubmissionId, type RouteEntry } from '../http.js';
import { parsePositiveInt } from '../auth.js';
import { needsReview } from '../grades.js';
import type { AuthContext, EvidenceLine } from '../types.js';

function parseEvidenceJson(raw: string | null | undefined): EvidenceLine[] {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as EvidenceLine[]) : [];
  } catch {
    return [];
  }
}

interface SubRow {
  id: number;
  student: string;
  judge_status: string;
  job_status: string | null;
  test_verdict: string;
  manual_mark: number | null;
  submitted_at: string;
}

interface VerdictRow {
  id: number;
  submission_id: number;
  constraint_code: string;
  rule_text: string;
  deduction: number;
  verdict: string;
  source: string;
  unsure_reason: string | null;
  evidence_json: string;
  model_rationale: string | null;
  queued_for_review?: number;
  ta_decision: string | null;
}

function buildSubmissionsWithVerdicts(subRows: SubRow[], verdictRows: VerdictRow[]) {
  const verdictsBySub = new Map<number, Array<Record<string, unknown>>>();
  for (const v of verdictRows) {
    const list = verdictsBySub.get(v.submission_id) ?? [];
    list.push({
      verdictId: v.id,
      constraintCode: v.constraint_code,
      ruleText: v.rule_text,
      deduction: v.deduction,
      verdict: v.verdict,
      source: v.source,
      unsureReason: v.unsure_reason,
      evidence: parseEvidenceJson(v.evidence_json),
      rationale: v.model_rationale,
      queuedForReview: Boolean(v.queued_for_review),
      taDecision: v.ta_decision,
    });
    verdictsBySub.set(v.submission_id, list);
  }

  return subRows.map((s) => ({
    id: s.id,
    student: s.student,
    judgeStatus: s.judge_status,
    jobStatus: s.job_status ?? null,
    testVerdict: s.test_verdict,
    manualMark: s.manual_mark ?? null,
    submittedAt: s.submitted_at,
    verdicts: verdictsBySub.get(s.id) ?? [],
  }));
}

export function createQueueRoutes(db: DatabaseSync, auth: AuthContext): RouteEntry[] {
  const q = {
    lab: db.prepare('SELECT id, class_id, published_at, cost_spent_usd FROM labs WHERE id = ?'),
    byLab: db.prepare(
      `SELECT s.id, u.name AS student, s.verdict, s.decision, s.code
       FROM submissions s
       JOIN users u ON u.id = s.student_id
       WHERE s.lab_id = ?
       ORDER BY s.id`,
    ),
    submission: db.prepare(
      `SELECT s.id, l.class_id FROM submissions s
       JOIN labs l ON l.id = s.lab_id WHERE s.id = ?`,
    ),
    rejudgeTarget: db.prepare(
      `SELECT s.id, l.class_id, l.published_at, j.status AS job_status
       FROM submissions s
       JOIN labs l ON l.id = s.lab_id
       LEFT JOIN judge_jobs j ON j.submission_id = s.id
       WHERE s.id = ?`,
    ),
    requeueJob: db.prepare(
      `UPDATE judge_jobs
       SET status = 'queued', attempts = 0, locked_at = NULL, lease_token = NULL,
           started_at = NULL, finished_at = NULL, enqueued_at = datetime('now')
       WHERE submission_id = ? AND status = 'failed'`,
    ),
    resetSubmission: db.prepare(
      `UPDATE submissions
       SET judge_status = 'queued', test_verdict = 'PENDING', test_results_json = '[]'
       WHERE id = ?`,
    ),
    review: db.prepare('UPDATE submissions SET decision = ? WHERE id = ?'),
    pa3Queue: db.prepare(
      `SELECT cv.id, cv.submission_id, u.name AS student,
              cv.constraint_code, lc.rule_text, lc.deduction,
              cv.verdict, cv.source, cv.unsure_reason,
              cv.evidence_json, cv.model_rationale, cv.queued_for_review, cv.ta_decision
       FROM constraint_verdicts cv
       JOIN submissions s ON s.id = cv.submission_id
       JOIN users u ON u.id = s.student_id
       JOIN labs l ON l.id = s.lab_id
       JOIN lab_constraints lc
         ON lc.lab_id = s.lab_id AND lc.constraint_code = cv.constraint_code
       WHERE s.lab_id = ?
         AND s.test_verdict = 'AC'
         AND s.id = (
           SELECT MAX(s2.id)
           FROM submissions s2
           WHERE s2.lab_id = s.lab_id
             AND s2.student_id = s.student_id
             AND s2.submitted_at <= l.deadline_at
         )
         AND (cv.verdict IN ('violation', 'unsure') OR cv.queued_for_review = 1)
       ORDER BY cv.id`,
    ),
    countedSubmissions: db.prepare(
      `SELECT s.id, u.name AS student, s.judge_status, j.status AS job_status,
              s.test_verdict, s.manual_mark, s.submitted_at
       FROM submissions s
       JOIN users u ON u.id = s.student_id
       JOIN labs l ON l.id = s.lab_id
       LEFT JOIN judge_jobs j ON j.submission_id = s.id
       WHERE s.lab_id = ?
         AND s.code != ''
         AND s.id = (
           SELECT MAX(s2.id)
           FROM submissions s2
           WHERE s2.lab_id = s.lab_id
             AND s2.student_id = s.student_id
             AND s2.submitted_at <= l.deadline_at
         )
       ORDER BY s.id`,
    ),
    countedVerdicts: db.prepare(
      `SELECT cv.id, cv.submission_id, cv.constraint_code, lc.rule_text, lc.deduction,
              cv.verdict, cv.source, cv.unsure_reason, cv.evidence_json,
              cv.model_rationale, cv.queued_for_review, cv.ta_decision
       FROM constraint_verdicts cv
       JOIN submissions s ON s.id = cv.submission_id
       JOIN labs l ON l.id = s.lab_id
       JOIN lab_constraints lc
         ON lc.lab_id = s.lab_id AND lc.constraint_code = cv.constraint_code
       WHERE s.lab_id = ?
         AND s.id = (
           SELECT MAX(s2.id)
           FROM submissions s2
           WHERE s2.lab_id = s.lab_id
             AND s2.student_id = s.student_id
             AND s2.submitted_at <= l.deadline_at
         )
       ORDER BY cv.submission_id, cv.id`,
    ),
    supersededSubmissions: db.prepare(
      `SELECT s.id, u.name AS student, s.judge_status, j.status AS job_status,
              s.test_verdict, s.manual_mark, s.submitted_at
       FROM submissions s
       JOIN users u ON u.id = s.student_id
       JOIN labs l ON l.id = s.lab_id
       LEFT JOIN judge_jobs j ON j.submission_id = s.id
       WHERE s.lab_id = ?
         AND s.code != ''
         AND s.submitted_at <= l.deadline_at
         AND s.id < (
           SELECT MAX(s2.id)
           FROM submissions s2
           WHERE s2.lab_id = s.lab_id
             AND s2.student_id = s.student_id
             AND s2.submitted_at <= l.deadline_at
         )
       ORDER BY s.id`,
    ),
    supersededVerdicts: db.prepare(
      `SELECT cv.id, cv.submission_id, cv.constraint_code, lc.rule_text, lc.deduction,
              cv.verdict, cv.source, cv.unsure_reason, cv.evidence_json,
              cv.model_rationale, cv.ta_decision
       FROM constraint_verdicts cv
       JOIN submissions s ON s.id = cv.submission_id
       JOIN labs l ON l.id = s.lab_id
       JOIN lab_constraints lc
         ON lc.lab_id = s.lab_id AND lc.constraint_code = cv.constraint_code
       WHERE s.lab_id = ?
         AND s.code != ''
         AND s.submitted_at <= l.deadline_at
         AND s.id < (
           SELECT MAX(s2.id)
           FROM submissions s2
           WHERE s2.lab_id = s.lab_id
             AND s2.student_id = s.student_id
             AND s2.submitted_at <= l.deadline_at
         )
       ORDER BY cv.submission_id, cv.id`,
    ),
    verdict: db.prepare(
      `SELECT cv.id, cv.submission_id, cv.verdict, cv.ta_decision, s.code, l.class_id, l.published_at
       FROM constraint_verdicts cv
       JOIN submissions s ON s.id = cv.submission_id
       JOIN labs l ON l.id = s.lab_id
       WHERE cv.id = ?`,
    ),
    verdictReview: db.prepare(
      `UPDATE constraint_verdicts
       SET ta_decision = ?, reviewed_by = ?, reviewed_at = datetime('now'),
           evidence_json = ?
       WHERE id = ?`,
    ),
    insertAuditLog: db.prepare(
      `INSERT INTO verdict_audit_logs (verdict_id, actor_id, old_verdict, new_verdict, reason)
       VALUES (?, ?, ?, ?, ?)`,
    ),
  };

  return [
    [
      'GET',
      '/api/labs/:labId/queue',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const labId = parsePositiveInt(params.labId);
        const lab =
          labId !== null
            ? (q.lab.get(labId) as
                | {
                    id: number;
                    class_id: number;
                    published_at: string | null;
                    cost_spent_usd: number;
                  }
                | undefined)
            : undefined;
        if (!lab || !auth.isStaff(me, lab.class_id)) {
          return problem(res, 404, 'not-found', 'No such lab', {
            detail: 'Requested lab was not found',
          });
        }

        const legacyItems = (
          q.byLab.all(lab.id) as Array<{
            id: number;
            student: string;
            verdict: string;
            decision: string | null;
            code: string;
          }>
        )
          .filter((s) => s.code === '' && needsReview(s.verdict))
          .map((s) => ({
            id: s.id,
            student: s.student,
            verdict: s.verdict,
            decision: s.decision,
          }));

        const pa3Items = (q.pa3Queue.all(lab.id) as unknown as VerdictRow[]).map((v) => ({
          id: v.submission_id,
          verdictId: v.id,
          student: (v as VerdictRow & { student: string }).student,
          constraintCode: v.constraint_code,
          ruleText: v.rule_text,
          deduction: v.deduction,
          verdict: v.verdict,
          source: v.source,
          unsureReason: v.unsure_reason,
          evidence: parseEvidenceJson(v.evidence_json),
          rationale: v.model_rationale,
          queuedForReview: Boolean(v.queued_for_review),
          taDecision: v.ta_decision,
          decision: v.ta_decision,
        }));

        const submissions = buildSubmissionsWithVerdicts(
          q.countedSubmissions.all(lab.id) as unknown as SubRow[],
          q.countedVerdicts.all(lab.id) as unknown as VerdictRow[],
        );

        const supersededSubmissions = buildSubmissionsWithVerdicts(
          q.supersededSubmissions.all(lab.id) as unknown as SubRow[],
          q.supersededVerdicts.all(lab.id) as unknown as VerdictRow[],
        );

        return send(res, 200, {
          lab: lab.id,
          publishedAt: lab.published_at,
          costSpentUsd: lab.cost_spent_usd,
          items: [...legacyItems, ...pa3Items],
          submissions,
          supersededSubmissions,
        });
      },
    ],
    [
      'POST',
      '/api/submissions/:id/review',
      async (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const subId = parsePositiveInt(params.id);
        const s =
          subId !== null
            ? (q.submission.get(subId) as { id: number; class_id: number } | undefined)
            : undefined;
        if (!s || !auth.isStaff(me, s.class_id)) {
          return problem(res, 404, 'not-found', 'No such lab', {
            detail: 'Requested submission was not found',
          });
        }

        const body = await readJson(req);
        if (
          !body ||
          body.__nonObjectJson ||
          body.__payloadTooLarge ||
          !['confirm', 'overturn'].includes(body.decision as string)
        ) {
          return problem(res, 400, 'validation', 'Invalid request', {
            detail: 'decision field must be either confirm or overturn',
            errors: [{ pointer: '/decision', detail: 'must be confirm or overturn' }],
          });
        }

        q.review.run(body.decision, s.id);
        return send(res, 200, { id: s.id, decision: body.decision });
      },
    ],
    [
      'POST',
      '/api/submissions/:id/rejudge',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const subId = parsePositiveInt(params.id);
        const target =
          subId !== null
            ? (q.rejudgeTarget.get(subId) as
                | {
                    id: number;
                    class_id: number;
                    published_at: string | null;
                    job_status: string | null;
                  }
                | undefined)
            : undefined;
        if (!target) {
          return problem(res, 404, 'not-found', 'No such submission');
        }
        tagResponseSubmissionId(res, target.id);

        if (!auth.isStaff(me, target.class_id)) {
          if (auth.isEnrolled(me, target.class_id)) {
            return problem(res, 403, 'forbidden', 'TA role required');
          }
          return problem(res, 404, 'not-found', 'No such submission');
        }
        if (target.published_at !== null) {
          return problem(res, 409, 'already-published', 'Lab grades are already published');
        }
        if (target.job_status !== 'failed') {
          return problem(res, 409, 'job-not-failed', 'Judge job has not failed', {
            detail: 'Only a submission whose judge job failed can be judged again',
          });
        }

        db.exec('BEGIN IMMEDIATE');
        try {
          const fresh = q.rejudgeTarget.get(target.id) as
            { published_at: string | null; job_status: string | null } | undefined;
          if (fresh?.published_at !== null) {
            db.exec('ROLLBACK');
            return problem(res, 409, 'already-published', 'Lab grades are already published');
          }
          const requeued = q.requeueJob.run(target.id);
          if (Number(requeued.changes) === 0) {
            db.exec('ROLLBACK');
            return problem(res, 409, 'job-not-failed', 'Judge job has not failed', {
              detail: 'Only a submission whose judge job failed can be judged again',
            });
          }
          q.resetSubmission.run(target.id);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return send(res, 202, { id: target.id, status: 'queued' });
      },
    ],
    [
      'POST',
      '/api/verdicts/:verdictId/review',
      async (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const verdictId = parsePositiveInt(params.verdictId);
        const verdict =
          verdictId !== null
            ? (q.verdict.get(verdictId) as
                | {
                    id: number;
                    submission_id: number;
                    verdict: string;
                    ta_decision: string | null;
                    code: string;
                    class_id: number;
                    published_at: string | null;
                  }
                | undefined)
            : undefined;
        if (!verdict || !auth.isStaff(me, verdict.class_id)) {
          return problem(res, 404, 'not-found', 'No such verdict');
        }
        if (verdict.published_at !== null) {
          return problem(res, 409, 'already-published', 'Lab grades are already published');
        }

        const body = await readJson(req);
        if (
          !body ||
          body.__nonObjectJson ||
          body.__payloadTooLarge ||
          !['pass', 'violation'].includes(body.taDecision as string)
        ) {
          return problem(res, 400, 'validation', 'Invalid request', {
            detail: 'taDecision must be pass or violation',
          });
        }

        let evidence: EvidenceLine[] = [];

        if (body.taDecision === 'violation') {
          const rawEv = body.evidence;
          if (
            !Array.isArray(rawEv) ||
            rawEv.length === 0 ||
            rawEv.some(
              (e: Record<string, unknown>) =>
                !e ||
                !Number.isInteger(e.line) ||
                (e.line as number) < 1 ||
                typeof e.text !== 'string' ||
                e.text.trim().length === 0,
            )
          ) {
            return problem(res, 400, 'validation', 'Invalid evidence', {
              detail: 'Violation decisions require non-empty valid evidence',
            });
          }

          const typedEv = rawEv as Array<{ line: number; text: string }>;
          const rawCode = String(verdict.code || '');
          if (rawCode.length > 0) {
            const codeLines = rawCode.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
            const invalidLineOrText = typedEv.some((e) => {
              if (e.line > codeLines.length) return true;
              const actual = codeLines[e.line - 1];
              if (actual.trim().length === 0) return true;
              const normActual = actual.trim().replace(/\s+/g, ' ');
              const normProvided = e.text.trim().replace(/\s+/g, ' ');
              return normProvided !== normActual;
            });
            if (invalidLineOrText) {
              return problem(res, 400, 'validation', 'Invalid evidence', {
                detail:
                  'Evidence line and code text must match a non-empty line in the submission source',
              });
            }
            evidence = typedEv.map((e) => ({ line: e.line, text: codeLines[e.line - 1] }));
          } else {
            evidence = typedEv.map((e) => ({ line: e.line, text: e.text.trim() }));
          }
        }

        const reason =
          typeof body.reason === 'string' && body.reason.trim().length > 0
            ? body.reason.trim()
            : null;
        const oldVerdict = verdict.ta_decision ?? verdict.verdict;

        db.exec('BEGIN IMMEDIATE');
        try {
          q.verdictReview.run(body.taDecision, me.id, JSON.stringify(evidence), verdict.id);
          q.insertAuditLog.run(verdict.id, me.id, oldVerdict, body.taDecision, reason);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return send(res, 200, {
          id: verdict.id,
          taDecision: body.taDecision,
          evidence,
        });
      },
    ],
  ];
}
