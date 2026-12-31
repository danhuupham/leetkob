// Enforces that neither automated tests (test/, e2e/) nor CI workflows (.github/workflows/ci.yml)
// contain silenced tests (.skip/.only/fixme) or fail-open shell/workflow overrides.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const FORBIDDEN_TEST_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'skipped/focused test call',
    regex: /\b(?:test|it|describe)\s*\.\s*(?:skip|only|fixme)\s*\(/,
  },
  {
    label: 'test options skip/only override',
    regex: /\b(?:test|it|describe)\s*\([^)]*,\s*\{\s*(?:skip|only)\s*:\s*true\b/,
  },
];

const FORBIDDEN_CI_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'continue-on-error: true', regex: /\bcontinue-on-error\s*:\s*true\b/ },
  { label: 'shell || true bypass', regex: /\|\|\s*true\b/ },
  { label: 'unsafe pull_request_target trigger', regex: /\bpull_request_target\b/ },
];

const REQUIRED_CI_JOBS = ['gates', 'e2e', 'sandbox', 'eval-gate'];

function listCodeFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries.sort()) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      files.push(...listCodeFiles(full));
    } else if (/\.(?:ts|js|mjs|cjs)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

export interface GateIntegritySummary {
  testFilesScanned: number;
  ciWorkflowChecked: boolean;
}

export function verifyTestAndCiIntegrity(root = ROOT): GateIntegritySummary {
  const violations: string[] = [];

  const testFiles = [
    ...listCodeFiles(resolve(root, 'test')),
    ...listCodeFiles(resolve(root, 'e2e')),
  ];
  for (const absPath of testFiles) {
    const relPath = relative(root, absPath).replace(/\\/g, '/');
    const lines = readFileSync(absPath, 'utf8').split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      const trimmed = lines[idx].trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        continue;
      }
      for (const { label, regex } of FORBIDDEN_TEST_PATTERNS) {
        if (regex.test(lines[idx])) {
          violations.push(`${relPath}:${idx + 1}: forbidden ${label}`);
        }
      }
    }
  }

  const ciPath = resolve(root, '.github/workflows/ci.yml');
  const ciContent = readFileSync(ciPath, 'utf8');
  const ciLines = ciContent.split(/\r?\n/);
  for (let idx = 0; idx < ciLines.length; idx += 1) {
    const trimmed = ciLines[idx].trim();
    if (trimmed.startsWith('#')) continue;
    for (const { label, regex } of FORBIDDEN_CI_PATTERNS) {
      if (regex.test(ciLines[idx])) {
        violations.push(`.github/workflows/ci.yml:${idx + 1}: forbidden ${label}`);
      }
    }
  }

  for (const jobName of REQUIRED_CI_JOBS) {
    const jobRe = new RegExp(`^\\s{2}${jobName}:\\s*$`, 'm');
    if (!jobRe.test(ciContent)) {
      violations.push(`.github/workflows/ci.yml: missing required CI job "${jobName}"`);
    }
  }

  if (violations.length > 0) {
    throw new Error(`Gate integrity check failed:\n- ${violations.join('\n- ')}`);
  }

  return {
    testFilesScanned: testFiles.length,
    ciWorkflowChecked: true,
  };
}

const isMain =
  process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isMain) {
  const summary = verifyTestAndCiIntegrity();
  console.log(
    `Gate integrity verified (${summary.testFilesScanned} test/e2e files + ci.yml: 0 silenced tests or CI overrides)`,
  );
}
