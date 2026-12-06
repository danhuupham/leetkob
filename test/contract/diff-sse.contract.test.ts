import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from '../helpers.ts';

test('GET /api/submissions/:id/diff compares against previous student submission', async () => {
  const app = await startApp();
  try {
    const s1 = await app.as('stu3').post('/api/labs/3/submissions', {
      code: '#include <iostream>\nint main() {\n  return 1;\n}\n',
    });
    assert.equal(s1.status, 202);

    const s2 = await app.as('stu3').post('/api/labs/3/submissions', {
      code: '#include <iostream>\nint main() {\n  std::cout << 42;\n  return 0;\n}\n',
    });
    assert.equal(s2.status, 202);

    const diffFirst = await app.as('stu3').get(`/api/submissions/${s1.body.id}/diff`);
    assert.equal(diffFirst.status, 200);
    assert.equal(diffFirst.body.hasPrevious, false);
    assert.equal(diffFirst.body.previousSubmissionId, null);

    const diffSecond = await app.as('ta_b').get(`/api/submissions/${s2.body.id}/diff`);
    assert.equal(diffSecond.status, 200);
    assert.equal(diffSecond.body.hasPrevious, true);
    assert.equal(diffSecond.body.previousSubmissionId, s1.body.id);
    assert.equal(diffSecond.body.summary.added, 2);
    assert.equal(diffSecond.body.summary.removed, 1);

    // Cross-class user receives 404.
    const crossDiff = await app.as('ta_a').get(`/api/submissions/${s2.body.id}/diff`);
    assert.equal(crossDiff.status, 404);
  } finally {
    await app.close();
  }
});

test('GET /api/submissions/:id/events streams SSE status/done events with x-accel-buffering=no', async () => {
  const app = await startApp();
  try {
    const submitted = await app.as('stu3').post('/api/labs/3/submissions', {
      code: 'int main() { return 0; }',
    });
    assert.equal(submitted.status, 202);
    const subId = submitted.body.id;

    const controller = new AbortController();
    const res = await fetch(`${app.base}/api/submissions/${subId}/events`, {
      headers: { authorization: 'Bearer tok-stu3' },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    assert.equal(res.headers.get('x-accel-buffering'), 'no');
    assert.match(res.headers.get('cache-control') || '', /no-cache/);

    // Complete judging asynchronously so SSE emits status -> done and closes cleanly.
    const updater = setTimeout(() => {
      app.db
        .prepare("UPDATE submissions SET judge_status = 'done', test_verdict = 'AC' WHERE id = ?")
        .run(subId);
      app.db.prepare("UPDATE judge_jobs SET status = 'done' WHERE submission_id = ?").run(subId);
    }, 150);

    try {
      const body = await res.text();
      assert.match(body, /event: status\n/);
      assert.match(body, /event: done\n/);
      assert.match(body, /"testVerdict":"AC"/);
    } finally {
      clearTimeout(updater);
    }
  } finally {
    await app.close();
  }
});
