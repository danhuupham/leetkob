import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyTestAndCiIntegrity } from '../../dist/cli/verify-gates.js';

const VALID_CI = [
  'name: CI',
  'on: [pull_request]',
  'jobs:',
  '  gates:',
  '    runs-on: ubuntu-latest',
  '  e2e:',
  '    runs-on: ubuntu-latest',
  '  sandbox:',
  '    runs-on: ubuntu-latest',
  '  eval-gate:',
  '    runs-on: ubuntu-latest',
].join('\n');

function makeTempRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'leetkob-gates-'));
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  mkdirSync(join(dir, 'test/unit'), { recursive: true });
  mkdirSync(join(dir, 'e2e'), { recursive: true });
  writeFileSync(join(dir, '.github/workflows/ci.yml'), VALID_CI, 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    writeFileSync(join(dir, rel), content, 'utf8');
  }
  return dir;
}

test('verifyTestAndCiIntegrity passes on the live LeeTKOB repository', () => {
  const summary = verifyTestAndCiIntegrity();
  assert.ok(summary.testFilesScanned >= 20);
  assert.equal(summary.ciWorkflowChecked, true);
});

test('verifyTestAndCiIntegrity rejects skipped or focused tests and CI bypasses', () => {
  const badSkip = 'test' + '.skip("silenced", () => {});\n';
  const badOnly = 'it' + '.only("focused", () => {});\n';
  const badOpt = 'test("opt", {' + ' skip: true }, () => {});\n';
  const badContinue = VALID_CI + '\n    continue-' + 'on-error: true\n';
  const badOrTrue = VALID_CI + '\n    run: npm test |' + '| true\n';
  const badTrigger = VALID_CI.replace('pull_request', 'pull_request_' + 'target');

  for (const [label, files, expectedRe] of [
    ['test skip', { 'test/unit/bad.test.ts': badSkip }, /skipped\/focused test call/],
    ['e2e only', { 'e2e/bad.spec.ts': badOnly }, /skipped\/focused test call/],
    ['skip option', { 'test/unit/opt.test.ts': badOpt }, /skip\/only override/],
    ['continue-on-error', { '.github/workflows/ci.yml': badContinue }, /continue-on-error: true/],
    ['shell || true', { '.github/workflows/ci.yml': badOrTrue }, /shell \|\| true bypass/],
    ['pull_request_target', { '.github/workflows/ci.yml': badTrigger }, /pull_request_target/],
  ] as Array<[string, Record<string, string>, RegExp]>) {
    const dir = makeTempRepo(files);
    try {
      assert.throws(
        () => verifyTestAndCiIntegrity(dir),
        expectedRe,
        `Expected failure for ${label}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
