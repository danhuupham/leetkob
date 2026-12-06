import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { startApp } from '../helpers.ts';

test('POST /api/auth/login authenticates by username or email, issues session tokens, and supports logout', async () => {
  const app = await startApp();
  try {
    const missing = await app.as(null).post('/api/auth/login', { username: 'ta_a' });
    assert.equal(missing.status, 400);

    const wrongPass = await app
      .as(null)
      .post('/api/auth/login', { username: 'ta_a', password: 'wrong-password' });
    assert.equal(wrongPass.status, 401);
    assert.match(wrongPass.type, /application\/problem\+json/);

    const loginByUsername = await app
      .as(null)
      .post('/api/auth/login', { username: 'ta_a', password: 'leetkob123' });
    assert.equal(loginByUsername.status, 200);
    assert.ok(loginByUsername.body.token.startsWith('ses_'));
    assert.equal(loginByUsername.body.user.name, 'ta_a');
    assert.equal(loginByUsername.body.user.email, 'ta_a@leetkob.local');

    const meRes = await app.withToken(loginByUsername.body.token).get('/api/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.name, 'ta_a');
    assert.equal(meRes.body.email, 'ta_a@leetkob.local');

    const loginByEmail = await app
      .as(null)
      .post('/api/auth/login', { email: 'stu1@leetkob.local', password: 'leetkob123' });
    assert.equal(loginByEmail.status, 200);
    assert.equal(loginByEmail.body.user.name, 'stu1');

    const logoutRes = await app.withToken(loginByUsername.body.token).post('/api/auth/logout');
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.ok, true);

    const afterLogout = await app.withToken(loginByUsername.body.token).get('/api/me');
    assert.equal(afterLogout.status, 401);
  } finally {
    await app.close();
  }
});

test('POST /api/auth/login enforces sliding-window rate limiting even with spoofed X-Forwarded-For', async () => {
  const app = await startApp();
  try {
    for (let i = 0; i < 10; i += 1) {
      const fail = await app
        .as(null)
        .post(
          '/api/auth/login',
          { username: `unknown_${i}`, password: 'bad-password' },
          { 'x-forwarded-for': `203.0.113.${i + 10}` },
        );
      assert.equal(fail.status, 401);
    }

    const blocked = await app
      .as(null)
      .post(
        '/api/auth/login',
        { username: 'stu1', password: 'leetkob123' },
        { 'x-forwarded-for': '203.0.113.250' },
      );
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.status, 429);
  } finally {
    await app.close();
  }
});

test('GET /api/version exposes app version and commit metadata without auth', async () => {
  const app = await startApp();
  try {
    const res = await app.as(null).get('/api/version');
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'leetkob');
    assert.ok(typeof res.body.version === 'string' && res.body.version.length > 0);
    assert.ok(typeof res.body.commit === 'string');
  } finally {
    await app.close();
  }
});

test('Admin class & roster management API enforces RBAC and lets new users sign in', async () => {
  const app = await startApp();
  try {
    const stuCreate = await app
      .as('stu1')
      .post('/api/classes', { code: 'CSC999', title: 'Blocked' });
    assert.equal(stuCreate.status, 403);

    const taCreate = await app
      .as('ta_a')
      .post('/api/classes', { code: 'CSC999', title: 'Blocked' });
    assert.equal(taCreate.status, 403);

    const created = await app
      .as('admin')
      .post('/api/classes', { code: 'CSC13114-03', title: 'Algorithms Lab' });
    assert.equal(created.status, 201);
    assert.equal(created.body.code, 'CSC13114-03');
    const classId = created.body.id;

    const enrolled = await app.as('admin').post(`/api/classes/${classId}/members`, {
      username: 'stu_new',
      email: 'stu_new@student.hcmus.edu.vn',
      role: 'student',
      password: 'fresh-password-1',
    });
    assert.equal(enrolled.status, 201);

    const newLogin = await app.as(null).post('/api/auth/login', {
      identifier: 'stu_new',
      password: 'fresh-password-1',
    });
    assert.equal(newLogin.status, 200);
    assert.deepEqual(newLogin.body.user.classes, [classId]);

    const stuListMembers = await app
      .withToken(newLogin.body.token)
      .get(`/api/classes/${classId}/members`);
    assert.equal(stuListMembers.status, 403);

    const crossTaMembers = await app.as('ta_a').get(`/api/classes/${classId}/members`);
    assert.equal(crossTaMembers.status, 404);

    const adminRoster = await app.as('admin').get(`/api/classes/${classId}/members`);
    assert.equal(adminRoster.status, 200);
    assert.equal(adminRoster.body.students.length, 1);
    assert.equal(adminRoster.body.students[0].name, 'stu_new');

    const stuClasses = await app.as('stu1').get('/api/classes');
    assert.equal(stuClasses.status, 200);
    assert.equal(Object.hasOwn(stuClasses.body.classes[0], 'inviteCode'), false);
  } finally {
    await app.close();
  }
});

test('Unknown /api routes stay 404 JSON while SPA paths serve index.html when built', async () => {
  const app = await startApp();
  try {
    const api404 = await app.as(null).get('/api/unknown-endpoint');
    assert.equal(api404.status, 404);
    assert.match(api404.type, /application\/problem\+json/);

    if (existsSync('public/index.html')) {
      const spaRes = await app.as(null).get('/admin');
      assert.equal(spaRes.status, 200);
      assert.match(spaRes.type, /text\/html/);
    }
  } finally {
    await app.close();
  }
});
