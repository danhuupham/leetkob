import type { DatabaseSync } from 'node:sqlite';
import { send, problem, readJson, tagResponseSubmissionId, type RouteEntry } from '../http.js';
import { parsePositiveInt } from '../auth.js';
import { computeLineDiff } from '../diff.js';
import { computePublishedGrade } from '../grades.js';
import type { AuthContext } from '../types.js';

const MAX_CODE_BYTES = 65_536;

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function createSubmissionRoutes(db: DatabaseSync, auth: AuthContext): RouteEntry[] {
  const q = {
    findLab: db.prepare(`
      SELECT id, class_id, deadline_at, published_at
      FROM labs
      WHERE id = ?
    `),
    findSubmission: db.prepare(`
      SELECT s.id, s.lab_id, s.student_id, l.class_id, l.deadline_at, l.published_at,
             j.status AS job_status
      FROM submissions s
      JOIN labs l ON l.id = s.lab_id
      LEFT JOIN judge_jobs j ON j.submission_id = s.id
      WHERE s.id = ?
    `),
    countedId: db.prepare(`
      SELECT MAX(id) AS counted_id
      FROM submissions
      WHERE lab_id = ? AND student_id = ? AND submitted_at <= ?
    `),
    details: db.prepare(`
      SELECT code, judge_status, test_verdict, test_results_json,
             manual_mark, manual_reason, submitted_at, verdict, decision
      FROM submissions
      WHERE id = ?
    `),
    staffVerdicts: db.prepare(`
      SELECT cv.id AS verdict_id, cv.constraint_code, cv.verdict, cv.source,
             cv.unsure_reason, cv.evidence_json, cv.model_rationale, cv.ta_decision,
             lc.rule_text, lc.deduction
      FROM constraint_verdicts cv
      LEFT JOIN lab_constraints lc
        ON lc.lab_id = ? AND lc.constraint_code = cv.constraint_code
      WHERE cv.submission_id = ?
      ORDER BY cv.constraint_code
    `),
    confirmedViolations: db.prepare(`
      SELECT cv.constraint_code, lc.rule_text, lc.deduction, cv.evidence_json
      FROM constraint_verdicts cv
      JOIN lab_constraints lc
        ON lc.lab_id = ? AND lc.constraint_code = cv.constraint_code
      WHERE cv.submission_id = ?
        AND cv.ta_decision = 'violation'
      ORDER BY cv.constraint_code
    `),
    insertSubmission: db.prepare(`
      INSERT INTO submissions (
        lab_id, student_id, verdict, decision, code,
        judge_status, test_verdict, submitted_at, trace_id
      )
      VALUES (?, ?, 'unsure', NULL, ?, 'queued', 'PENDING', ?, ?)
    `),
    insertJob: db.prepare(`
      INSERT INTO judge_jobs (submission_id, status, trace_id)
      VALUES (?, 'queued', ?)
    `),
    labSubmissionsForStudent: db.prepare(`
      SELECT s.id, s.lab_id, s.student_id, u.name AS student_name, s.code,
             s.judge_status, j.status AS job_status, s.test_verdict,
             s.test_results_json, s.manual_mark, s.manual_reason, s.submitted_at
      FROM submissions s
      JOIN users u ON u.id = s.student_id
      LEFT JOIN judge_jobs j ON j.submission_id = s.id
      WHERE s.lab_id = ? AND s.student_id = ?
      ORDER BY s.id DESC
    `),
    labSubmissionsForStaff: db.prepare(`
      SELECT s.id, s.lab_id, s.student_id, u.name AS student_name, s.code,
             s.judge_status, j.status AS job_status, s.test_verdict,
             s.test_results_json, s.manual_mark, s.manual_reason, s.submitted_at
      FROM submissions s
      JOIN users u ON u.id = s.student_id
      LEFT JOIN judge_jobs j ON j.submission_id = s.id
      WHERE s.lab_id = ?
      ORDER BY s.id DESC
    `),
    findAppeal: db.prepare(`
      SELECT a.id, a.reason, a.status, a.decision_reason, a.decided_at, a.created_at,
             d.name AS decided_by_name
      FROM appeals a
      LEFT JOIN users d ON d.id = a.decided_by
      WHERE a.submission_id = ?
    `),
    findAdjustments: db.prepare(`
      SELECT ga.id, ga.appeal_id, ga.old_mark, ga.new_mark, ga.reason, ga.created_at,
             u.name AS actor_name
      FROM grade_adjustments ga
      JOIN users u ON u.id = ga.actor_id
      WHERE ga.submission_id = ?
      ORDER BY ga.id DESC
    `),
    findIdemSubmission: db.prepare(`
      SELECT status, response_json
      FROM submission_idem_keys
      WHERE key = ? AND lab_id = ? AND student_id = ?
    `),
    saveIdemSubmission: db.prepare(`
      INSERT INTO submission_idem_keys (key, lab_id, student_id, status, response_json)
      VALUES (?, ?, ?, ?, ?)
    `),
    findPreviousSubmission: db.prepare(`
      SELECT id, code
      FROM submissions
      WHERE lab_id = ? AND student_id = ? AND id < ?
      ORDER BY id DESC
      LIMIT 1
    `),
  };

  function getSubmissionAppeal(submissionId: number) {
    const row = q.findAppeal.get(submissionId) as
      | {
          id: number;
          reason: string;
          status: string;
          decision_reason: string | null;
          decided_at: string | null;
          created_at: string;
          decided_by_name: string | null;
        }
      | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      reason: row.reason,
      status: row.status,
      decisionReason: row.decision_reason,
      decidedBy: row.decided_by_name,
      decidedAt: row.decided_at,
      createdAt: row.created_at,
    };
  }

  function getSubmissionAdjustments(submissionId: number) {
    const rows = q.findAdjustments.all(submissionId) as Array<{
      id: number;
      appeal_id: number | null;
      old_mark: number | null;
      new_mark: number;
      reason: string;
      created_at: string;
      actor_name: string;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      appealId: r.appeal_id !== null ? Number(r.appeal_id) : null,
      actor: r.actor_name,
      oldMark: r.old_mark !== null ? Number(r.old_mark) : null,
      newMark: Number(r.new_mark),
      reason: r.reason,
      createdAt: r.created_at,
    }));
  }

  function loadPublishedFields(
    labId: number,
    submissionId: number,
    details: { manual_mark: number | null; manual_reason: string | null; test_verdict: string },
  ) {
    const confirmed = (
      q.confirmedViolations.all(labId, submissionId) as Array<{
        constraint_code: string;
        rule_text: string;
        deduction: number;
        evidence_json: string;
      }>
    ).map((v) => ({
      constraintCode: v.constraint_code,
      text: v.rule_text,
      deduction: Number(v.deduction),
      evidence: safeJsonParse<unknown[]>(v.evidence_json, []),
    }));

    const { mark, deductions } = computePublishedGrade({
      manualMark: details.manual_mark,
      testVerdict: details.test_verdict,
      confirmedViolations: confirmed,
    });

    return {
      mark,
      deductions,
      ...(details.manual_reason ? { manualReason: details.manual_reason } : {}),
    };
  }

  return [
    [
      'GET',
      '/api/labs/:labId/submissions',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const labId = parsePositiveInt(params.labId);
        const lab =
          labId !== null
            ? (q.findLab.get(labId) as
                | { id: number; class_id: number; deadline_at: string; published_at: string | null }
                | undefined)
            : undefined;
        if (!lab) {
          return problem(res, 404, 'not-found', 'No such lab');
        }

        const classId = Number(lab.class_id);
        const isStudent = me.role === 'student' && auth.isEnrolled(me, classId);
        const isStaff = me.role !== 'student' && auth.isStaff(me, classId);
        if (!isStudent && !isStaff) {
          return problem(res, 404, 'not-found', 'No such lab');
        }

        const rows = (
          isStudent
            ? q.labSubmissionsForStudent.all(lab.id, me.id)
            : q.labSubmissionsForStaff.all(lab.id)
        ) as Array<{
          id: number;
          lab_id: number;
          student_id: number;
          student_name: string;
          code: string;
          judge_status: string;
          job_status: string | null;
          test_verdict: string;
          test_results_json: string;
          manual_mark: number | null;
          manual_reason: string | null;
          submitted_at: string;
        }>;

        const countedByStudent = new Map<number, number | null>();
        const published = lab.published_at !== null;

        const submissions = rows.map((row) => {
          const sid = Number(row.student_id);
          if (!countedByStudent.has(sid)) {
            const cRow = q.countedId.get(lab.id, sid, lab.deadline_at) as
              { counted_id: number | null } | undefined;
            countedByStudent.set(sid, cRow?.counted_id ?? null);
          }

          const counted = Number(countedByStudent.get(sid)) === Number(row.id);

          const item: Record<string, unknown> = {
            id: Number(row.id),
            labId: Number(row.lab_id),
            judgeStatus: row.judge_status,
            status: row.judge_status,
            jobStatus: row.job_status ?? null,
            counted,
            testVerdict: row.test_verdict,
            testResults: safeJsonParse<unknown[]>(row.test_results_json, []),
            submittedAt: row.submitted_at,
          };

          if (isStudent) {
            item.code = row.code;
          } else {
            item.student = row.student_name;
            item.studentId = sid;
          }

          if (published && counted) {
            const pub = loadPublishedFields(lab.id, Number(row.id), row);
            item.mark = pub.mark;
            item.deductions = pub.deductions;
            if (pub.manualReason) item.manualReason = pub.manualReason;
            item.appeal = getSubmissionAppeal(Number(row.id));
            item.adjustments = getSubmissionAdjustments(Number(row.id));
          }

          return item;
        });

        return send(res, 200, {
          labId: Number(lab.id),
          publishedAt: lab.published_at,
          submissions,
        });
      },
    ],
    [
      'GET',
      '/api/submissions/:id',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const submissionId = parsePositiveInt(params.id);
        if (submissionId === null) {
          return problem(res, 404, 'not-found', 'No such submission');
        }
        tagResponseSubmissionId(res, submissionId);

        const submission = q.findSubmission.get(submissionId) as
          | {
              id: number;
              lab_id: number;
              student_id: number;
              class_id: number;
              deadline_at: string;
              published_at: string | null;
              job_status: string | null;
            }
          | undefined;
        if (!submission) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const classId = Number(submission.class_id);
        const studentId = Number(submission.student_id);
        const isOwner = me.role === 'student' && me.id === studentId;
        const isClassStaff = me.role !== 'student' && auth.isStaff(me, classId);

        if (!isOwner && !isClassStaff) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const details = q.details.get(submissionId) as
          | {
              code: string;
              judge_status: string;
              test_verdict: string;
              test_results_json: string;
              manual_mark: number | null;
              manual_reason: string | null;
              submitted_at: string;
              verdict: string;
              decision: string | null;
            }
          | undefined;
        if (!details) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const countedRow = q.countedId.get(submission.lab_id, studentId, submission.deadline_at) as
          { counted_id: number | null } | undefined;
        const testResults = safeJsonParse<unknown[]>(details.test_results_json, []);

        const base: Record<string, any> = {
          id: Number(submission.id),
          labId: Number(submission.lab_id),
          judgeStatus: details.judge_status,
          status: details.judge_status,
          jobStatus: submission.job_status ?? null,
          counted: Number(countedRow?.counted_id) === submissionId,
          testVerdict: details.test_verdict,
          testResults,
          submittedAt: details.submitted_at,
        };

        const published = submission.published_at !== null;

        if (isClassStaff) {
          base.code = details.code;
          base.constraintVerdicts = (
            q.staffVerdicts.all(submission.lab_id, submissionId) as Array<{
              verdict_id: number;
              constraint_code: string;
              verdict: string;
              source: string;
              unsure_reason: string | null;
              evidence_json: string;
              model_rationale: string | null;
              ta_decision: string | null;
              rule_text: string | null;
              deduction: number | null;
            }>
          ).map((v) => ({
            verdictId: v.verdict_id,
            constraintCode: v.constraint_code,
            text: v.rule_text,
            deduction: v.deduction,
            verdict: v.verdict,
            source: v.source,
            unsureReason: v.unsure_reason,
            evidence: safeJsonParse<unknown[]>(v.evidence_json, []),
            rationale: v.model_rationale,
            taDecision: v.ta_decision,
          }));
          if (!published) {
            return send(res, 200, base);
          }
        } else if (!published) {
          // FAQ-08 & PA3 Syllabus Rule: before Publish, student sees ZERO verdicts, deductions, or mark.
          return send(res, 200, base);
        }

        const { mark, deductions, manualReason } = loadPublishedFields(
          submission.lab_id,
          submissionId,
          details,
        );

        const appeal = getSubmissionAppeal(submissionId);
        const adjustments = getSubmissionAdjustments(submissionId);
        if (isClassStaff) {
          base.mark = mark;
          base.appeal = appeal;
          base.adjustments = adjustments;
          if (manualReason) base.manualReason = manualReason;
          return send(res, 200, base);
        }

        return send(res, 200, {
          ...base,
          mark,
          deductions,
          appeal,
          adjustments,
          ...(manualReason ? { manualReason } : {}),
        });
      },
    ],
    [
      'POST',
      '/api/labs/:labId/submissions',
      async (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const labId = parsePositiveInt(params.labId);
        const lab =
          labId === null
            ? undefined
            : (q.findLab.get(labId) as
                | { id: number; class_id: number; deadline_at: string; published_at: string | null }
                | undefined);
        if (!lab) {
          return problem(res, 404, 'not-found', 'No such lab');
        }

        const classId = Number(lab.class_id);
        if (me.role !== 'student') {
          if (auth.isStaff(me, classId)) {
            return problem(res, 403, 'forbidden', 'Only students may submit code');
          }
          return problem(res, 404, 'not-found', 'No such lab');
        }

        if (!auth.isEnrolled(me, classId)) {
          return problem(res, 404, 'not-found', 'No such lab');
        }

        const rawIdemHeader = req.headers['idempotency-key'];
        let idemKey: string | null = null;
        if (rawIdemHeader !== undefined) {
          if (
            typeof rawIdemHeader !== 'string' ||
            rawIdemHeader.trim().length === 0 ||
            rawIdemHeader.length > 128
          ) {
            return problem(res, 400, 'validation', 'Invalid Idempotency-Key', {
              detail: 'Idempotency-Key header must be 1 to 128 non-whitespace characters',
            });
          }
          idemKey = rawIdemHeader;
          const existingIdem = q.findIdemSubmission.get(idemKey, labId, me.id) as
            { status: number; response_json: string } | undefined;
          if (existingIdem) {
            const parsedIdem = JSON.parse(existingIdem.response_json) as { id?: number };
            if (typeof parsedIdem.id === 'number') {
              tagResponseSubmissionId(res, parsedIdem.id);
            }
            return send(res, existingIdem.status, parsedIdem);
          }
        }

        const body = await readJson(req);
        if (body === null) {
          return problem(res, 400, 'invalid-json', 'Invalid JSON');
        }
        if (body.__payloadTooLarge) {
          return problem(res, 400, 'code-too-large', 'Code exceeds 65536 bytes');
        }
        if (
          body.__nonObjectJson ||
          typeof body.code !== 'string' ||
          body.code.trim().length === 0
        ) {
          return problem(res, 400, 'validation', 'Invalid code', {
            detail: 'A non-empty C++ source string is required',
          });
        }

        const codeBytes = Buffer.byteLength(body.code, 'utf8');
        if (codeBytes > MAX_CODE_BYTES) {
          return problem(res, 400, 'code-too-large', 'Code exceeds 65536 bytes');
        }

        const submittedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const deadline = Date.parse(String(lab.deadline_at).replace(' ', 'T') + 'Z');
        if (
          !Number.isFinite(deadline) ||
          submittedAt > String(lab.deadline_at) ||
          lab.published_at !== null
        ) {
          return problem(res, 409, 'deadline-passed', 'Submission deadline has passed');
        }

        const rawTrace = req.headers['x-trace-id'];
        const reqTraceId = typeof rawTrace === 'string' && rawTrace.trim() ? rawTrace.trim() : null;

        db.exec('BEGIN IMMEDIATE');
        try {
          if (idemKey !== null) {
            const rechecked = q.findIdemSubmission.get(idemKey, labId, me.id) as
              { status: number; response_json: string } | undefined;
            if (rechecked) {
              db.exec('COMMIT');
              const parsedRechecked = JSON.parse(rechecked.response_json) as { id?: number };
              if (typeof parsedRechecked.id === 'number') {
                tagResponseSubmissionId(res, parsedRechecked.id);
              }
              return send(res, rechecked.status, parsedRechecked);
            }
          }

          const result = q.insertSubmission.run(labId, me.id, body.code, submittedAt, reqTraceId);
          const submissionId = Number(result.lastInsertRowid);
          q.insertJob.run(submissionId, reqTraceId);
          tagResponseSubmissionId(res, submissionId);

          const responsePayload = { id: submissionId, status: 'queued' };
          if (idemKey !== null) {
            q.saveIdemSubmission.run(idemKey, labId, me.id, 202, JSON.stringify(responsePayload));
          }
          db.exec('COMMIT');

          return send(res, 202, responsePayload);
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    ],
    [
      'GET',
      '/api/submissions/:id/diff',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const submissionId = parsePositiveInt(params.id);
        if (submissionId === null) {
          return problem(res, 404, 'not-found', 'No such submission');
        }
        tagResponseSubmissionId(res, submissionId);

        const submission = q.findSubmission.get(submissionId) as
          | {
              id: number;
              lab_id: number;
              student_id: number;
              class_id: number;
            }
          | undefined;
        if (!submission) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const classId = Number(submission.class_id);
        const studentId = Number(submission.student_id);
        const isOwner = me.role === 'student' && me.id === studentId;
        const isClassStaff = me.role !== 'student' && auth.isStaff(me, classId);
        if (!isOwner && !isClassStaff) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const current = q.details.get(submissionId) as { code: string } | undefined;
        if (!current) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const previous = q.findPreviousSubmission.get(
          submission.lab_id,
          studentId,
          submissionId,
        ) as { id: number; code: string } | undefined;

        const diff = computeLineDiff(previous?.code ?? '', current.code);
        return send(res, 200, {
          submissionId,
          previousSubmissionId: previous ? Number(previous.id) : null,
          hasPrevious: Boolean(previous),
          summary: diff.summary,
          lines: diff.lines,
        });
      },
    ],
  ];
}
