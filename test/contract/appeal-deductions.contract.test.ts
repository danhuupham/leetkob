// FAQ-13: upholding an appeal removes the disputed deduction and updates the mark.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp, type StartAppHandle } from '../helpers.ts';

/** Publishes Lab 1 with stu1 losing 3 (C1) + 4 (C2) points, then files an appeal. */
async function startWithAppeal(): Promise<{ app: StartAppHandle; path: string }> {
  const app = await startApp();
  app.db.exec(`
    UPDATE submissions SET code = 'int main() {}', test_verdict = 'AC' WHERE id = 1;
    INSERT INTO lab_constraints (lab_id, constraint_code, rule_text, deduction) VALUES
      (1, 'C1', 'Do not use std::sort', 3), (1, 'C2', 'Implement merge sort', 4);
    INSERT INTO constraint_verdicts
      (submission_id, constraint_code, verdict, source, ta_decision) VALUES
      (1, 'C1', 'violation', 'hard_rule', 'violation'),
      (1, 'C2', 'violation', 'model', 'violation');
    UPDATE labs SET published_at = datetime('now') WHERE id = 1;
  `);
  const appeal = await app.as('stu1').post('/api/submissions/1/appeals', { reason: 'C1 is wrong' });
  assert.equal(appeal.status, 201);
  return { app, path: `/api/appeals/${appeal.body.id}/decision` };
}

const codes = (deductions: Array<{ constraintCode: string }>) =>
  deductions.map((d) => d.constraintCode);

test('upholding with removeConstraints drops the deduction, recomputes the mark, and audits it', async () => {
  const { app, path } = await startWithAppeal();
  try {
    const before = await app.as('ta_a').get('/api/labs/1/appeals');
    assert.equal(before.body.appeals[0].hasManualMark, false);
    assert.deepEqual(before.body.appeals[0].deductions, [
      { constraintCode: 'C1', text: 'Do not use std::sort', deduction: 3 },
      { constraintCode: 'C2', text: 'Implement merge sort', deduction: 4 },
    ]);

    const res = await app.as('ta_a').post(path, {
      decision: 'uphold',
      reason: 'Own sort function, not std::sort',
      removeConstraints: ['C1', 'C1'],
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.oldMark, 3);
    assert.equal(res.body.mark, 6);

    const seen = await app.as('stu1').get('/api/submissions/1');
    assert.equal(seen.body.mark, 6);
    assert.deepEqual(codes(seen.body.deductions), ['C2']);
    assert.equal(seen.body.adjustments.length, 1);
    assert.equal(seen.body.adjustments[0].oldMark, 3);
    assert.equal(seen.body.adjustments[0].newMark, 6);

    const audit = app.db
      .prepare('SELECT actor_id, old_verdict, new_verdict, reason FROM verdict_audit_logs')
      .all()
      .map((row) => ({ ...row }));
    assert.deepEqual(audit, [
      {
        actor_id: 2,
        old_verdict: 'violation',
        new_verdict: 'pass',
        reason: 'Own sort function, not std::sort',
      },
    ]);
  } finally {
    await app.close();
  }
});

test('an explicit newMark overrides the recomputed mark while still dropping the deduction', async () => {
  const { app, path } = await startWithAppeal();
  try {
    const res = await app.as('ta_a').post(path, {
      decision: 'uphold',
      reason: 'Partly right',
      removeConstraints: ['C1'],
      newMark: 5,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.mark, 5);
    const seen = await app.as('stu1').get('/api/submissions/1');
    assert.equal(seen.body.mark, 5);
    assert.deepEqual(codes(seen.body.deductions), ['C2']);
  } finally {
    await app.close();
  }
});

test('a decision that cannot change the mark correctly is refused and leaves the appeal open', async () => {
  const { app, path } = await startWithAppeal();
  try {
    const refused = [
      { decision: 'uphold' },
      { decision: 'uphold', removeConstraints: [] },
      { decision: 'uphold', removeConstraints: ['C9'] },
      { decision: 'uphold', removeConstraints: 'C1' },
      { decision: 'uphold', removeConstraints: [1] },
      { decision: 'dismiss', removeConstraints: ['C1'] },
    ];
    for (const body of refused) {
      const res = await app.as('ta_a').post(path, { ...body, reason: 'r' });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.match(res.body.type, /\/validation$/);
    }

    // A manual mark hides the formula, so removing a deduction needs an explicit new mark.
    await app.as('ta_a').post('/api/submissions/1/adjust-mark', { mark: 4, reason: 'manual' });
    const afterManual = await app.as('ta_a').get('/api/labs/1/appeals');
    assert.equal(afterManual.body.appeals[0].hasManualMark, true);
    const manual = { decision: 'uphold', reason: 'r', removeConstraints: ['C1'] };
    assert.equal((await app.as('ta_a').post(path, manual)).status, 400);

    const seen = await app.as('stu1').get('/api/submissions/1');
    assert.equal(seen.body.appeal.status, 'open');
    assert.equal(seen.body.mark, 4);
    assert.deepEqual(codes(seen.body.deductions), ['C1', 'C2']);

    const ok = await app.as('ta_a').post(path, { ...manual, newMark: 7 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.mark, 7);
  } finally {
    await app.close();
  }
});
