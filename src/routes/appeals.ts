// Post-publish grade appeals and TA manual mark adjustment routes.
import type { DatabaseSync } from 'node:sqlite';
import { parsePositiveInt } from '../auth.js';
import { computePublishedGrade } from '../grades.js';
import {
  problem,
  readJsonObject,
  send,
  tagResponseSubmissionId,
  type RouteEntry,
} from '../http.js';
import type { AuthContext } from '../types.js';

const APPEAL_WINDOW_DAYS = 7;
const MAX_REASON_CHARS = 2000;

function parseUtcMs(ts: string): number {
  const iso = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`;
  return Date.parse(iso);
}

export function createAppealRoutes(db: DatabaseSync, auth: AuthContext): RouteEntry[] {
  const q = {
    findSubmission: db.prepare(`
      SELECT s.id, s.lab_id, s.student_id, s.test_verdict, s.manual_mark, s.manual_reason,
             l.class_id, l.deadline_at, l.published_at
      FROM submissions s
      JOIN labs l ON l.id = s.lab_id
      WHERE s.id = ?
    `),
    findLab: db.prepare('SELECT id, class_id, published_at FROM labs WHERE id = ?'),
    findAppealBySub: db.prepare('SELECT id FROM appeals WHERE submission_id = ?'),
    countedId: db.prepare(`
      SELECT MAX(id) AS counted_id
      FROM submissions
      WHERE lab_id = ? AND student_id = ? AND submitted_at <= ?
    `),
    findSubmissionMark: db.prepare(
      'SELECT test_verdict, manual_mark FROM submissions WHERE id = ?',
    ),
    insertAppeal: db.prepare(`
      INSERT INTO appeals (submission_id, lab_id, student_id, reason, status)
      VALUES (?, ?, ?, ?, 'open')
      RETURNING id, submission_id, lab_id, student_id, reason, status, created_at
    `),
    listLabAppeals: db.prepare(`
      SELECT a.id, a.submission_id, a.lab_id, a.student_id, u.name AS student_name,
             a.reason, a.status, a.decision_reason, a.decided_by, a.decided_at, a.created_at,
             d.name AS decided_by_name, s.test_verdict, s.manual_mark, s.manual_reason
      FROM appeals a
      JOIN users u ON u.id = a.student_id
      JOIN submissions s ON s.id = a.submission_id
      LEFT JOIN users d ON d.id = a.decided_by
      WHERE a.lab_id = ?
      ORDER BY CASE WHEN a.status = 'open' THEN 0 ELSE 1 END, a.id DESC
    `),
    findAppealById: db.prepare(`
      SELECT a.id, a.submission_id, a.lab_id, a.student_id, a.reason, a.status,
             l.class_id, l.published_at, s.test_verdict, s.manual_mark
      FROM appeals a
      JOIN labs l ON l.id = a.lab_id
      JOIN submissions s ON s.id = a.submission_id
      WHERE a.id = ?
    `),
    confirmedViolations: db.prepare(`
      SELECT cv.constraint_code, lc.rule_text, lc.deduction
      FROM constraint_verdicts cv
      JOIN lab_constraints lc
        ON lc.lab_id = ? AND lc.constraint_code = cv.constraint_code
      WHERE cv.submission_id = ?
        AND cv.ta_decision = 'violation'
      ORDER BY cv.constraint_code
    `),
    removeDeduction: db.prepare(`
      UPDATE constraint_verdicts
      SET ta_decision = 'pass', reviewed_by = ?, reviewed_at = datetime('now')
      WHERE submission_id = ? AND constraint_code = ? AND ta_decision = 'violation'
      RETURNING id
    `),
    insertVerdictAudit: db.prepare(`
      INSERT INTO verdict_audit_logs (verdict_id, actor_id, old_verdict, new_verdict, reason)
      VALUES (?, ?, 'violation', 'pass', ?)
    `),
    decideAppeal: db.prepare(`
      UPDATE appeals
      SET status = ?,
          decision_reason = ?,
          decided_by = ?,
          decided_at = datetime('now')
      WHERE id = ? AND status = 'open'
      RETURNING decided_at
    `),
    updateManualMark: db.prepare(`
      UPDATE submissions
      SET manual_mark = ?, manual_reason = ?
      WHERE id = ?
    `),
    insertAdjustment: db.prepare(`
      INSERT INTO grade_adjustments (submission_id, appeal_id, actor_id, old_mark, new_mark, reason)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
  };

  function publishedGradeFor(sub: {
    id: number;
    lab_id: number;
    test_verdict: string;
    manual_mark: number | null;
  }) {
    const violations = (
      q.confirmedViolations.all(sub.lab_id, sub.id) as Array<{
        constraint_code: string;
        rule_text: string;
        deduction: number;
      }>
    ).map((v) => ({
      constraintCode: v.constraint_code,
      text: v.rule_text,
      deduction: v.deduction,
      evidence: [],
    }));
    return computePublishedGrade({
      manualMark: sub.manual_mark,
      testVerdict: sub.test_verdict,
      confirmedViolations: violations,
    });
  }

  return [
    [
      'POST',
      '/api/submissions/:id/appeals',
      async (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const submissionId = parsePositiveInt(params.id);
        if (submissionId === null) {
          return problem(res, 404, 'not-found', 'No such submission');
        }
        tagResponseSubmissionId(res, submissionId);

        const sub = q.findSubmission.get(submissionId) as
          | {
              id: number;
              lab_id: number;
              student_id: number;
              class_id: number;
              deadline_at: string;
              published_at: string | null;
            }
          | undefined;
        if (!sub) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const classId = Number(sub.class_id);
        const isOwner = me.role === 'student' && me.id === Number(sub.student_id);
        if (!isOwner) {
          if (me.role !== 'student' && auth.isStaff(me, classId)) {
            return problem(res, 403, 'forbidden', 'Student owner required', {
              detail: 'Only the student who submitted this solution may file an appeal',
            });
          }
          return problem(res, 404, 'not-found', 'No such submission');
        }

        if (!sub.published_at) {
          return problem(res, 409, 'not-published', 'Grades have not been published yet', {
            detail: 'Appeals can only be submitted after the lab grades are published',
          });
        }

        const countedRow = q.countedId.get(sub.lab_id, me.id, sub.deadline_at) as
          { counted_id: number | null } | undefined;
        if (Number(countedRow?.counted_id) !== submissionId) {
          return problem(res, 409, 'not-counted', 'Only the counted submission may be appealed', {
            detail: 'Superseded or late submissions are not graded and cannot be appealed',
          });
        }

        const pubMs = parseUtcMs(sub.published_at);
        if (Number.isFinite(pubMs) && Date.now() - pubMs > APPEAL_WINDOW_DAYS * 86_400_000) {
          return problem(res, 409, 'appeal-window-closed', 'Appeal window has closed', {
            detail: `Appeals must be filed within ${APPEAL_WINDOW_DAYS} days of grade publication`,
          });
        }

        const body = await readJsonObject(req, res);
        if (!body) return;
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (!reason || reason.length > MAX_REASON_CHARS) {
          return problem(res, 400, 'validation', 'Invalid appeal reason', {
            detail: `Appeal reason must be 1 to ${MAX_REASON_CHARS} characters`,
          });
        }

        if (q.findAppealBySub.get(submissionId)) {
          return problem(res, 409, 'appeal-already-exists', 'Appeal already exists', {
            detail: 'Only one appeal may be filed per submission',
          });
        }

        let created: {
          id: number;
          submission_id: number;
          lab_id: number;
          student_id: number;
          reason: string;
          status: string;
          created_at: string;
        };
        try {
          created = q.insertAppeal.get(submissionId, sub.lab_id, me.id, reason) as {
            id: number;
            submission_id: number;
            lab_id: number;
            student_id: number;
            reason: string;
            status: string;
            created_at: string;
          };
        } catch (err) {
          if (err instanceof Error && /UNIQUE/i.test(err.message)) {
            return problem(res, 409, 'appeal-already-exists', 'Appeal already exists', {
              detail: 'Only one appeal may be filed per submission',
            });
          }
          throw err;
        }

        return send(res, 201, {
          id: Number(created.id),
          submissionId: Number(created.submission_id),
          labId: Number(created.lab_id),
          studentId: Number(created.student_id),
          reason: created.reason,
          status: created.status,
          createdAt: created.created_at,
        });
      },
    ],
    [
      'GET',
      '/api/labs/:labId/appeals',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const labId = parsePositiveInt(params.labId);
        const lab =
          labId === null
            ? undefined
            : (q.findLab.get(labId) as { id: number; class_id: number } | undefined);
        if (!lab) {
          return problem(res, 404, 'not-found', 'No such lab');
        }

        const classId = Number(lab.class_id);
        if (!auth.isStaff(me, classId)) {
          if (auth.isEnrolled(me, classId)) {
            return problem(res, 403, 'forbidden', 'TA role required', {
              detail: 'Only course staff may list lab appeals',
            });
          }
          return problem(res, 404, 'not-found', 'No such lab');
        }

        const rows = q.listLabAppeals.all(labId) as Array<{
          id: number;
          submission_id: number;
          lab_id: number;
          student_id: number;
          student_name: string;
          reason: string;
          status: string;
          decision_reason: string | null;
          decided_by: number | null;
          decided_by_name: string | null;
          decided_at: string | null;
          created_at: string;
          test_verdict: string;
          manual_mark: number | null;
          manual_reason: string | null;
        }>;

        const appeals = rows.map((r) => {
          const grade = publishedGradeFor({
            id: Number(r.submission_id),
            lab_id: Number(r.lab_id),
            test_verdict: r.test_verdict,
            manual_mark: r.manual_mark,
          });
          return {
            id: Number(r.id),
            submissionId: Number(r.submission_id),
            labId: Number(r.lab_id),
            studentId: Number(r.student_id),
            student: r.student_name,
            reason: r.reason,
            status: r.status,
            decisionReason: r.decision_reason,
            decidedBy: r.decided_by_name,
            decidedAt: r.decided_at,
            createdAt: r.created_at,
            currentMark: grade.mark,
            hasManualMark: r.manual_mark !== null,
            deductions: grade.deductions.map(({ constraintCode, text, deduction }) => ({
              constraintCode,
              text,
              deduction,
            })),
            manualReason: r.manual_reason,
          };
        });

        return send(res, 200, { labId, appeals });
      },
    ],
    [
      'POST',
      '/api/appeals/:appealId/decision',
      async (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const appealId = parsePositiveInt(params.appealId);
        if (appealId === null) {
          return problem(res, 404, 'not-found', 'No such appeal');
        }

        const appeal = q.findAppealById.get(appealId) as
          | {
              id: number;
              submission_id: number;
              lab_id: number;
              student_id: number;
              reason: string;
              status: string;
              class_id: number;
              published_at: string | null;
              test_verdict: string;
              manual_mark: number | null;
            }
          | undefined;
        if (!appeal) {
          return problem(res, 404, 'not-found', 'No such appeal');
        }
        tagResponseSubmissionId(res, Number(appeal.submission_id));

        const classId = Number(appeal.class_id);
        if (!auth.isStaff(me, classId)) {
          if (auth.isEnrolled(me, classId)) {
            return problem(res, 403, 'forbidden', 'TA role required');
          }
          return problem(res, 404, 'not-found', 'No such appeal');
        }

        if (appeal.status !== 'open') {
          return problem(res, 409, 'appeal-already-decided', 'Appeal already decided', {
            detail: `Appeal #${appealId} has already been ${appeal.status}`,
          });
        }

        const body = await readJsonObject(req, res);
        if (!body) return;

        const decision =
          body.decision === 'uphold' ? 'upheld' : body.decision === 'dismiss' ? 'dismissed' : null;
        if (!decision) {
          return problem(res, 400, 'validation', 'Invalid appeal decision', {
            detail: 'decision must be "uphold" or "dismiss"',
          });
        }

        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (!reason || reason.length > MAX_REASON_CHARS) {
          return problem(res, 400, 'validation', 'Decision reason required', {
            detail: `reason must be 1 to ${MAX_REASON_CHARS} characters`,
          });
        }

        let newMark: number | null = null;
        if (body.newMark !== undefined && body.newMark !== null) {
          const parsedMark = Number(body.newMark);
          if (!Number.isFinite(parsedMark) || parsedMark < 0 || parsedMark > 10) {
            return problem(res, 400, 'validation', 'Invalid newMark', {
              detail: 'newMark must be a number between 0 and 10',
            });
          }
          if (decision === 'dismissed') {
            return problem(res, 400, 'validation', 'Cannot adjust mark when dismissing appeal');
          }
          newMark = Math.round(parsedMark * 100) / 100;
        }

        const rawRemove: unknown = body.removeConstraints ?? [];
        if (!Array.isArray(rawRemove) || rawRemove.some((code) => typeof code !== 'string')) {
          return problem(res, 400, 'validation', 'Invalid removeConstraints', {
            detail: 'removeConstraints must be an array of constraint codes',
          });
        }
        const removeCodes = [...new Set(rawRemove as string[])];

        // No await from here to COMMIT, so nothing can change the grade between check and write.
        const freshMark = q.findSubmissionMark.get(appeal.submission_id) as
          { test_verdict: string; manual_mark: number | null } | undefined;
        const gradeInput = {
          id: Number(appeal.submission_id),
          lab_id: Number(appeal.lab_id),
          test_verdict: freshMark?.test_verdict ?? appeal.test_verdict,
          manual_mark: freshMark ? freshMark.manual_mark : appeal.manual_mark,
        };
        const before = publishedGradeFor(gradeInput);
        const oldMark = before.mark;

        if (decision === 'dismissed' && removeCodes.length > 0) {
          return problem(res, 400, 'validation', 'Cannot remove deductions when dismissing appeal');
        }
        if (removeCodes.some((code) => !before.deductions.some((d) => d.constraintCode === code))) {
          return problem(res, 400, 'validation', 'Invalid removeConstraints', {
            detail: 'removeConstraints may only name confirmed deductions of this submission',
          });
        }
        if (decision === 'upheld' && newMark === null) {
          if (removeCodes.length === 0) {
            return problem(res, 400, 'validation', 'Updated grade required', {
              detail: 'Upholding an appeal requires removeConstraints, newMark, or both',
            });
          }
          if (gradeInput.manual_mark !== null) {
            return problem(res, 400, 'validation', 'newMark required', {
              detail: 'This mark was set manually, so upholding the appeal requires newMark',
            });
          }
        }

        let mark = oldMark;
        let decidedAt = '';
        db.exec('BEGIN IMMEDIATE;');
        try {
          const updated = q.decideAppeal.get(decision, reason, me.id, appealId) as
            { decided_at: string } | undefined;
          if (!updated) {
            db.exec('ROLLBACK;');
            return problem(res, 409, 'appeal-already-decided', 'Appeal already decided');
          }
          decidedAt = updated.decided_at;

          if (decision === 'upheld') {
            for (const code of removeCodes) {
              const removed = q.removeDeduction.get(me.id, appeal.submission_id, code) as {
                id: number;
              };
              q.insertVerdictAudit.run(removed.id, me.id, reason);
            }
            if (newMark !== null) {
              q.updateManualMark.run(newMark, reason, appeal.submission_id);
            }
            mark = newMark ?? publishedGradeFor(gradeInput).mark;
            q.insertAdjustment.run(appeal.submission_id, appealId, me.id, oldMark, mark, reason);
          }
          db.exec('COMMIT;');
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch {
            // Ignore secondary rollback failure.
          }
          throw err;
        }

        return send(res, 200, {
          id: appealId,
          submissionId: Number(appeal.submission_id),
          status: decision,
          decisionReason: reason,
          decidedBy: me.name,
          decidedAt,
          oldMark,
          mark,
        });
      },
    ],
    [
      'POST',
      '/api/submissions/:id/adjust-mark',
      async (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const submissionId = parsePositiveInt(params.id);
        if (submissionId === null) {
          return problem(res, 404, 'not-found', 'No such submission');
        }
        tagResponseSubmissionId(res, submissionId);

        const sub = q.findSubmission.get(submissionId) as
          | {
              id: number;
              lab_id: number;
              student_id: number;
              test_verdict: string;
              manual_mark: number | null;
              class_id: number;
              deadline_at: string;
              published_at: string | null;
            }
          | undefined;
        if (!sub) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const classId = Number(sub.class_id);
        if (!auth.isStaff(me, classId)) {
          if (auth.isEnrolled(me, classId)) {
            return problem(res, 403, 'forbidden', 'TA role required');
          }
          return problem(res, 404, 'not-found', 'No such submission');
        }

        if (!sub.published_at) {
          return problem(res, 409, 'not-published', 'Lab must be published before adjusting mark');
        }

        const countedRow = q.countedId.get(sub.lab_id, sub.student_id, sub.deadline_at) as
          { counted_id: number | null } | undefined;
        if (Number(countedRow?.counted_id) !== submissionId) {
          return problem(res, 409, 'not-counted', 'Only the counted submission may be adjusted', {
            detail: 'Superseded or late submissions are not graded and cannot be adjusted',
          });
        }

        const body = await readJsonObject(req, res);
        if (!body) return;

        const parsedMark = Number(body.mark);
        if (
          body.mark === undefined ||
          body.mark === null ||
          !Number.isFinite(parsedMark) ||
          parsedMark < 0 ||
          parsedMark > 10
        ) {
          return problem(res, 400, 'validation', 'Invalid mark', {
            detail: 'mark must be a number between 0 and 10',
          });
        }
        const newMark = Math.round(parsedMark * 100) / 100;
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (!reason || reason.length > MAX_REASON_CHARS) {
          return problem(res, 400, 'validation', 'Adjustment reason required', {
            detail: `reason must be 1 to ${MAX_REASON_CHARS} characters`,
          });
        }

        let oldMark = 0;
        db.exec('BEGIN IMMEDIATE;');
        try {
          const freshMark = q.findSubmissionMark.get(sub.id) as
            { test_verdict: string; manual_mark: number | null } | undefined;
          oldMark = publishedGradeFor({
            id: Number(sub.id),
            lab_id: Number(sub.lab_id),
            test_verdict: freshMark?.test_verdict ?? sub.test_verdict,
            manual_mark: freshMark ? freshMark.manual_mark : sub.manual_mark,
          }).mark;
          q.updateManualMark.run(newMark, reason, submissionId);
          q.insertAdjustment.run(submissionId, null, me.id, oldMark, newMark, reason);
          db.exec('COMMIT;');
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch {
            // Ignore secondary rollback error.
          }
          throw err;
        }

        return send(res, 200, {
          submissionId,
          oldMark,
          mark: newMark,
          reason,
        });
      },
    ],
  ];
}
