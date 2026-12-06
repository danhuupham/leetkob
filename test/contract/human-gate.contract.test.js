import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open } from '../../dist/db.js';
import { createApp } from '../../dist/app.js';
import { processNextJob } from '../../dist/worker.js';

/**
 * Deterministic Mulberry32 PRNG in [0, 1) for reproducible server-side sampling tests.
 * @param {number} seed
 * @returns {() => number}
 */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function startHumanGateApp() {
  const db = open(':memory:', { migrateOnOpen: true, seed: true });
  const server = createApp(db).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  /**
   * @param {string | null} token
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   */
  async function call(token, method, path, body) {
    /** @type {Record<string, string>} */
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    /** @type {string | undefined} */
    let payload;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await fetch(baseUrl + path, { method, headers, body: payload });
    const text = await response.text();
    /** @type {any} */
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return {
      status: response.status,
      type: response.headers.get('content-type') || '',
      body: json,
    };
  }

  return {
    db,
    as: (/** @type {string | null} */ token) => ({
      get: (/** @type {string} */ path) => call(token, 'GET', path),
      post: (/** @type {string} */ path, /** @type {unknown} */ body) =>
        call(token, 'POST', path, body),
    }),
    close: () =>
      new Promise((resolve) => server.close(() => resolve(undefined))).finally(() => db.close()),
  };
}

/**
 * Seeds a class-2 lab with 2 constraints and enrolls extra students so N pass submissions can run.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} studentCount
 * @returns {{ labId: number, tokens: string[] }}
 */
function setupLabWithStudents(db, studentCount) {
  const labId = Number(
    db
      .prepare(
        `INSERT INTO labs (class_id, title, statement, deadline_at)
         VALUES (2, 'Human Gate Audit Lab', 'Implement merge sort.', '2099-12-31 23:59:59')`,
      )
      .run().lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO lab_tests (lab_id, ordinal, input_text, expected_output)
     VALUES (?, 1, '1', '1')`,
  ).run(labId);
  db.prepare(
    `INSERT INTO lab_constraints (lab_id, constraint_code, rule_text, deduction)
     VALUES (?, 'C1', 'Do not use std::sort', 3),
            (?, 'C2', 'Implement genuine merge sort', 4)`,
  ).run(labId, labId);

  /** @type {string[]} */
  const tokens = ['tok-stu3'];
  for (let i = 2; i <= studentCount; i += 1) {
    const token = `tok-hg-stu-${i}`;
    const uid = Number(
      db
        .prepare(`INSERT INTO users (name, role, token) VALUES (?, 'student', ?)`)
        .run(`hg_stu_${i}`, token).lastInsertRowid,
    );
    db.prepare(`INSERT INTO enrollments (class_id, user_id) VALUES (2, ?)`).run(uid);
    tokens.push(token);
  }
  return { labId, tokens };
}

test('AC1 & AC2 (H1/H2): server draws non-prefix random 10% pass sample and blocks Publish until all sampled passes are reviewed', async () => {
  const app = await startHumanGateApp();
  try {
    const { labId, tokens } = setupLabWithStudents(app.db, 10);
    /** @type {number[]} */
    const subIds = [];
    const code = 'int main() {\n  int x = 1;\n  return 0;\n}';

    for (const token of tokens) {
      const res = await app.as(token).post(`/api/labs/${labId}/submissions`, { code });
      assert.equal(res.status, 202);
      subIds.push(res.body.id);
    }

    const rng = mulberry32(42);
    for (let i = 0; i < subIds.length; i += 1) {
      const processed = await processNextJob({
        db: app.db,
        rng,
        sandboxRunner: async () => ({
          testVerdict: 'AC',
          compileStderr: '',
          testResults: [{ ordinal: 1, verdict: 'AC' }],
          durationMs: 5,
        }),
        constraintChecker: async () => [
          { constraintCode: 'C1', verdict: 'pass', source: 'hard_rule', evidence: [] },
          { constraintCode: 'C2', verdict: 'pass', source: 'model', evidence: [] },
        ],
      });
      assert.equal(processed, true);
    }

    // Move deadline into the past (keeping submissions prior to deadline per FAQ-02)
    app.db.prepare(`UPDATE labs SET deadline_at = '2025-01-01 00:00:00' WHERE id = ?`).run(labId);
    app.db
      .prepare(`UPDATE submissions SET submitted_at = '2024-12-31 23:59:59' WHERE lab_id = ?`)
      .run(labId);

    // 20 pass verdicts -> ceil(20 * 0.10) = 2 sampled pass items in the TA queue
    const queueRes = await app.as('tok-ta-b').get(`/api/labs/${labId}/queue`);
    assert.equal(queueRes.status, 200);
    assert.equal(queueRes.body.items.length, 2);
    for (const item of queueRes.body.items) {
      assert.equal(item.verdict, 'pass');
      assert.equal(item.queuedForReview, true);
      assert.equal(item.taDecision, null);
    }
    // Server Fisher-Yates draw with seed 42 does not blindly pick the first submission
    const sampledVerdictIds = queueRes.body.items.map(
      (/** @type {{ verdictId: number }} */ i) => i.verdictId,
    );
    const firstSubVerdictIds = app.db
      .prepare(`SELECT id FROM constraint_verdicts WHERE submission_id = ? ORDER BY id`)
      .all(subIds[0])
      .map((r) => r.id);
    assert.notDeepEqual(sampledVerdictIds, firstSubVerdictIds);

    // Publish must be refused by API (409 reviews-pending) even with 0 violations and 0 unsures
    const blocked1 = await app.as('tok-ta-b').post(`/api/labs/${labId}/publish`, {});
    assert.equal(blocked1.status, 409);
    assert.equal(blocked1.body.type, 'https://leetkob.example/problems/reviews-pending');
    assert.equal(blocked1.body.pending, 2);

    // Reviewing 1 of 2 sampled passes still blocks Publish with pending = 1
    const rev1 = await app
      .as('tok-ta-b')
      .post(`/api/verdicts/${sampledVerdictIds[0]}/review`, { taDecision: 'pass' });
    assert.equal(rev1.status, 200);

    const blocked2 = await app.as('tok-ta-b').post(`/api/labs/${labId}/publish`, {});
    assert.equal(blocked2.status, 409);
    assert.equal(blocked2.body.pending, 1);

    // Reviewing the 2nd sampled pass unblocks Publish
    const rev2 = await app
      .as('tok-ta-b')
      .post(`/api/verdicts/${sampledVerdictIds[1]}/review`, { taDecision: 'pass' });
    assert.equal(rev2.status, 200);

    const published = await app.as('tok-ta-b').post(`/api/labs/${labId}/publish`, {});
    assert.equal(published.status, 200);
    assert.ok(published.body.publishedAt);

    // Verify 1 single pass verdict still queues ceil(1 * 0.10) = 1 sampled item
    const singleLab = setupLabWithStudents(app.db, 1);
    const singleSub = await app
      .as('tok-stu3')
      .post(`/api/labs/${singleLab.labId}/submissions`, { code });
    assert.equal(singleSub.status, 202);
    await processNextJob({
      db: app.db,
      rng: mulberry32(42),
      sandboxRunner: async () => ({
        testVerdict: 'AC',
        compileStderr: '',
        testResults: [{ ordinal: 1, verdict: 'AC' }],
        durationMs: 5,
      }),
      constraintChecker: async () => [
        { constraintCode: 'C1', verdict: 'pass', source: 'hard_rule', evidence: [] },
      ],
    });
    const singleQueue = await app.as('tok-ta-b').get(`/api/labs/${singleLab.labId}/queue`);
    assert.equal(singleQueue.body.items.length, 1);
    assert.equal(singleQueue.body.items[0].queuedForReview, true);
  } finally {
    await app.close();
  }
});

test('AC3 (H3 & FAQ-08/FAQ-10): Publish refuses enrolled student (403) and cross-class TA (404), and students never see audit sample flags', async () => {
  const app = await startHumanGateApp();
  try {
    const { labId } = setupLabWithStudents(app.db, 1);
    const code = 'int main() {\n  return 0;\n}';
    const sub = await app.as('tok-stu3').post(`/api/labs/${labId}/submissions`, { code });
    assert.equal(sub.status, 202);
    const subId = sub.body.id;

    await processNextJob({
      db: app.db,
      rng: mulberry32(7),
      sandboxRunner: async () => ({
        testVerdict: 'AC',
        compileStderr: '',
        testResults: [{ ordinal: 1, verdict: 'AC' }],
        durationMs: 4,
      }),
      constraintChecker: async () => [
        { constraintCode: 'C1', verdict: 'pass', source: 'hard_rule', evidence: [] },
      ],
    });

    app.db.prepare(`UPDATE labs SET deadline_at = '2025-01-01 00:00:00' WHERE id = ?`).run(labId);
    app.db
      .prepare(`UPDATE submissions SET submitted_at = '2024-12-31 23:59:59' WHERE lab_id = ?`)
      .run(labId);

    // Direct API publish attempts by enrolled student, cross-class TA, and cross-class student must fail
    const asStudent = await app.as('tok-stu3').post(`/api/labs/${labId}/publish`, {});
    assert.equal(asStudent.status, 403);
    assert.equal(asStudent.body.type, 'https://leetkob.example/problems/forbidden');

    const asOtherTa = await app.as('tok-ta-a').post(`/api/labs/${labId}/publish`, {});
    assert.equal(asOtherTa.status, 404);
    assert.equal(asOtherTa.body.type, 'https://leetkob.example/problems/not-found');

    const asOtherStudent = await app.as('tok-stu1').post(`/api/labs/${labId}/publish`, {});
    assert.equal(asOtherStudent.status, 404);
    assert.equal(asOtherStudent.body.type, 'https://leetkob.example/problems/not-found');

    const labRow = /** @type {{ published_at: string | null }} */ (
      app.db.prepare(`SELECT published_at FROM labs WHERE id = ?`).get(labId)
    );
    assert.equal(labRow.published_at, null);

    // Before publish, student view exposes zero constraintVerdicts, mark, deductions, or sample flag
    const beforeSub = await app.as('tok-stu3').get(`/api/submissions/${subId}`);
    assert.equal(beforeSub.status, 200);
    assert.equal(Object.hasOwn(beforeSub.body, 'constraintVerdicts'), false);
    assert.equal(Object.hasOwn(beforeSub.body, 'queuedForReview'), false);
    assert.equal(Object.hasOwn(beforeSub.body, 'queued_for_review'), false);
    assert.equal(Object.hasOwn(beforeSub.body, 'mark'), false);

    // Review sampled pass & publish
    const queue = await app.as('tok-ta-b').get(`/api/labs/${labId}/queue`);
    assert.equal(queue.body.items.length, 1);
    await app
      .as('tok-ta-b')
      .post(`/api/verdicts/${queue.body.items[0].verdictId}/review`, { taDecision: 'pass' });

    const pub = await app.as('tok-ta-b').post(`/api/labs/${labId}/publish`, {});
    assert.equal(pub.status, 200);

    // After publish, student sees mark & deductions only — never whether their pass was sampled
    const afterSub = await app.as('tok-stu3').get(`/api/submissions/${subId}`);
    assert.equal(afterSub.status, 200);
    assert.equal(afterSub.body.mark, 10);
    assert.deepEqual(afterSub.body.deductions, []);
    assert.equal(Object.hasOwn(afterSub.body, 'constraintVerdicts'), false);
    assert.equal(Object.hasOwn(afterSub.body, 'queuedForReview'), false);
    assert.equal(Object.hasOwn(afterSub.body, 'queued_for_review'), false);

    const afterList = await app.as('tok-stu3').get(`/api/labs/${labId}/submissions`);
    assert.equal(afterList.status, 200);
    assert.equal(Object.hasOwn(afterList.body.submissions[0], 'queuedForReview'), false);
    assert.equal(Object.hasOwn(afterList.body.submissions[0], 'queued_for_review'), false);
  } finally {
    await app.close();
  }
});

test('AC4 (FAQ-10): TA overrides outside queue require evidence on violation and record verdict_audit_logs', async () => {
  const app = await startHumanGateApp();
  try {
    const { labId } = setupLabWithStudents(app.db, 1);
    const code = [
      '#include <iostream>',
      'int main() {',
      '  std::sort(a, a + n);',
      '  return 0;',
      '}',
    ].join('\n');
    const sub = await app.as('tok-stu3').post(`/api/labs/${labId}/submissions`, { code });
    assert.equal(sub.status, 202);
    const subId = sub.body.id;

    await processNextJob({
      db: app.db,
      rng: mulberry32(11),
      sandboxRunner: async () => ({
        testVerdict: 'AC',
        compileStderr: '',
        testResults: [{ ordinal: 1, verdict: 'AC' }],
        durationMs: 4,
      }),
      constraintChecker: async () => [
        { constraintCode: 'C1', verdict: 'pass', source: 'hard_rule', evidence: [] },
        {
          constraintCode: 'C2',
          verdict: 'violation',
          source: 'model',
          evidence: [{ line: 3, text: '  std::sort(a, a + n);' }],
        },
      ],
    });

    const verdicts =
      /** @type {Array<{ id: number, constraint_code: string, verdict: string }>} */ (
        app.db
          .prepare(
            `SELECT id, constraint_code, verdict FROM constraint_verdicts WHERE submission_id = ? ORDER BY id`,
          )
          .all(subId)
      );
    const c1 = verdicts.find((v) => v.constraint_code === 'C1');
    const c2 = verdicts.find((v) => v.constraint_code === 'C2');
    assert.ok(c1 && c2);

    // Overriding pass -> violation without evidence is rejected with 400
    const missingEvidence = await app.as('tok-ta-b').post(`/api/verdicts/${c1.id}/review`, {
      taDecision: 'violation',
      reason: 'Uses std::sort',
    });
    assert.equal(missingEvidence.status, 400);

    // Overriding pass -> violation with valid line evidence succeeds and logs audit entry
    const overrideViol = await app.as('tok-ta-b').post(`/api/verdicts/${c1.id}/review`, {
      taDecision: 'violation',
      evidence: [{ line: 3, text: 'std::sort(a, a + n);' }],
      reason: 'Confirmed std::sort call on line 3',
    });
    assert.equal(overrideViol.status, 200);

    // Overriding violation -> pass logs audit entry
    const overridePass = await app.as('tok-ta-b').post(`/api/verdicts/${c2.id}/review`, {
      taDecision: 'pass',
      reason: 'Accepted auxiliary logic',
    });
    assert.equal(overridePass.status, 200);

    const auditRows =
      /** @type {Array<{ verdict_id: number, actor_id: number, old_verdict: string, new_verdict: string, reason: string | null }>} */ (
        app.db
          .prepare(
            `SELECT verdict_id, actor_id, old_verdict, new_verdict, reason
           FROM verdict_audit_logs
           ORDER BY id ASC`,
          )
          .all()
      );
    assert.equal(auditRows.length, 2);
    assert.deepEqual(
      { ...auditRows[0] },
      {
        verdict_id: c1.id,
        actor_id: 3,
        old_verdict: 'pass',
        new_verdict: 'violation',
        reason: 'Confirmed std::sort call on line 3',
      },
    );
    assert.deepEqual(
      { ...auditRows[1] },
      {
        verdict_id: c2.id,
        actor_id: 3,
        old_verdict: 'violation',
        new_verdict: 'pass',
        reason: 'Accepted auxiliary logic',
      },
    );
  } finally {
    await app.close();
  }
});
