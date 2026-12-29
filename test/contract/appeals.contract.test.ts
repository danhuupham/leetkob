import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from '../helpers.ts';

test('Appeals workflow enforces publish gate, 7-day window, RBAC, uphold with newMark, and adjust-mark audit', async () => {
  const app = await startApp();
  try {
    // Before publishing Lab 1, appeal must be rejected with 409 not-published.
    const prePublish = await app.as('stu1').post('/api/submissions/1/appeals', {
      reason: 'Lab not published yet',
    });
    assert.equal(prePublish.status, 409);
    assert.match(prePublish.body.type, /\/not-published$/);

    // Approve pending review for submission 1 and publish Lab 1.
    const review = await app.as('ta_a').post('/api/submissions/1/review', { decision: 'confirm' });
    assert.equal(review.status, 200);
    const pub = await app.as('ta_a').post('/api/labs/1/publish');
    assert.equal(pub.status, 200);

    // Staff cannot file an appeal for a student submission (403); cross-class user gets 404.
    const staffAttempt = await app.as('ta_a').post('/api/submissions/1/appeals', {
      reason: 'Staff filing as student',
    });
    assert.equal(staffAttempt.status, 403);

    const crossAttempt = await app.as('stu3').post('/api/submissions/1/appeals', {
      reason: 'Cross-class snooping',
    });
    assert.equal(crossAttempt.status, 404);

    // Owner stu1 files an appeal (201).
    const created = await app.as('stu1').post('/api/submissions/1/appeals', {
      reason: 'Constraint C1 was satisfied via manual pointer iteration.',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.status, 'open');
    const appealId = created.body.id;

    // Duplicate appeal for same submission is rejected.
    const dup = await app.as('stu1').post('/api/submissions/1/appeals', {
      reason: 'Duplicate attempt',
    });
    assert.equal(dup.status, 409);
    assert.match(dup.body.type, /\/appeal-already-exists$/);

    // Enrolled student cannot list lab appeals (403); TA lists appeals (200).
    const stuList = await app.as('stu1').get('/api/labs/1/appeals');
    assert.equal(stuList.status, 403);

    const taList = await app.as('ta_a').get('/api/labs/1/appeals');
    assert.equal(taList.status, 200);
    assert.equal(taList.body.appeals.length, 1);
    assert.equal(taList.body.appeals[0].id, appealId);

    // Uphold appeal with newMark = 9.5.
    const upheld = await app.as('ta_a').post(`/api/appeals/${appealId}/decision`, {
      decision: 'uphold',
      reason: 'Verified manual pointer swap logic.',
      newMark: 9.5,
    });
    assert.equal(upheld.status, 200);
    assert.equal(upheld.body.status, 'upheld');
    assert.equal(upheld.body.mark, 9.5);

    // Re-deciding an already decided appeal fails with 409.
    const reDecide = await app.as('ta_a').post(`/api/appeals/${appealId}/decision`, {
      decision: 'dismiss',
      reason: 'Changed mind',
    });
    assert.equal(reDecide.status, 409);
    assert.match(reDecide.body.type, /\/appeal-already-decided$/);

    // Student sees updated mark, upheld appeal (who/when/why), and grade adjustment history on GET /api/submissions/1.
    const subAfter = await app.as('stu1').get('/api/submissions/1');
    assert.equal(subAfter.status, 200);
    assert.equal(subAfter.body.mark, 9.5);
    assert.equal(subAfter.body.appeal.status, 'upheld');
    assert.equal(subAfter.body.appeal.decidedBy, 'ta_a');
    assert.ok(
      typeof subAfter.body.appeal.decidedAt === 'string' &&
        subAfter.body.appeal.decidedAt.length > 0,
    );
    assert.equal(subAfter.body.appeal.decisionReason, 'Verified manual pointer swap logic.');
    assert.ok(Array.isArray(subAfter.body.adjustments) && subAfter.body.adjustments.length === 1);
    assert.equal(subAfter.body.adjustments[0].actor, 'ta_a');
    assert.equal(subAfter.body.adjustments[0].newMark, 9.5);
    assert.equal(subAfter.body.adjustments[0].reason, 'Verified manual pointer swap logic.');

    // Direct adjust-mark creates an audit row in grade_adjustments.
    const adj = await app.as('ta_a').post('/api/submissions/2/adjust-mark', {
      mark: 8,
      reason: 'Late manual style adjustment',
    });
    assert.equal(adj.status, 200);
    assert.equal(adj.body.mark, 8);

    const adjRows = app.db
      .prepare('SELECT COUNT(*) AS count FROM grade_adjustments WHERE submission_id IN (1, 2)')
      .get() as { count: number };
    assert.equal(adjRows.count, 2);

    // 7-day window check: move Lab 2 published_at 8 days into the past -> 409 appeal-window-closed.
    const pub2 = await app.as('ta_b').post('/api/labs/2/publish');
    assert.equal(pub2.status, 200);
    app.db.prepare("UPDATE labs SET published_at = datetime('now', '-8 days') WHERE id = 2").run();
    const expired = await app.as('stu3').post('/api/submissions/3/appeals', {
      reason: 'Too late appeal',
    });
    assert.equal(expired.status, 409);
    assert.match(expired.body.type, /\/appeal-window-closed$/);

    // Appealing a superseded/non-counted submission returns 409 not-counted.
    const stu4First = app.db
      .prepare(
        "INSERT INTO submissions (lab_id, student_id, verdict, decision, submitted_at) VALUES (1, 7, 'pass', NULL, '2026-10-30 12:00:00') RETURNING id",
      )
      .get() as { id: number };
    app.db
      .prepare(
        "INSERT INTO submissions (lab_id, student_id, verdict, decision, submitted_at) VALUES (1, 7, 'pass', NULL, '2026-10-30 12:05:00')",
      )
      .run();
    const nonCounted = await app.as('stu4').post(`/api/submissions/${stu4First.id}/appeals`, {
      reason: 'Appealing an older superseded submission',
    });
    assert.equal(nonCounted.status, 409);
    assert.match(nonCounted.body.type, /\/not-counted$/);

    // Adjusting mark on a superseded submission must be refused with 409 not-counted (FAQ-02).
    const supAdjust = await app.as('ta_a').post(`/api/submissions/${stu4First.id}/adjust-mark`, {
      mark: 9,
      reason: 'Should not adjust superseded attempt',
    });
    assert.equal(supAdjust.status, 409);
    assert.match(supAdjust.body.type, /\/not-counted$/);
  } finally {
    await app.close();
  }
});

test('GET /api/labs/:labId/queue returns updated manualMark on counted submissions after TA adjustment', async () => {
  const app = await startApp();
  try {
    app.db
      .prepare(
        "UPDATE submissions SET code = 'int main() { return 0; }', judge_status = 'done', test_verdict = 'AC' WHERE id = 2",
      )
      .run();
    const rev = await app.as('ta_a').post('/api/submissions/1/review', { decision: 'confirm' });
    assert.equal(rev.status, 200);
    const pub = await app.as('ta_a').post('/api/labs/1/publish');
    assert.equal(pub.status, 200);

    const adj = await app.as('ta_a').post('/api/submissions/2/adjust-mark', {
      mark: 8.5,
      reason: 'Appeal upheld — partial credit',
    });
    assert.equal(adj.status, 200);

    const q = await app.as('ta_a').get('/api/labs/1/queue');
    assert.equal(q.status, 200);
    const sub2 = (q.body.submissions as Array<{ id: number; manualMark: number | null }>).find(
      (s) => s.id === 2,
    );
    assert.ok(sub2, 'Expected submission #2 in queue counted submissions');
    assert.equal(sub2.manualMark, 8.5);
  } finally {
    await app.close();
  }
});
