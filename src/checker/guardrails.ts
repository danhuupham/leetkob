// Model output guardrails (`G1` Schema, `G2` Evidence Mapping, `G3` Timeout, `G4` Cost Cap, `G5` No Model Deduction).
// Modularized so each guardrail can be tested and extended independently across PA#3 and PA#4.
import type { EvidenceLine } from '../types.js';
import type { SanitizedSource } from './sanitize.js';

const VALID_VERDICTS = new Set(['pass', 'violation', 'unsure']);
const ALLOWED_RESULT_KEYS = new Set([
  'constraintCode',
  'verdict',
  'source',
  'unsureReason',
  'evidence',
  'rationale',
]);

export type UnsureReason =
  | 'model-unsure'
  | 'schema-invalid'
  | 'evidence-mismatch'
  | 'model-timeout'
  | 'cost-cap-exceeded'
  | 'model-off';

export interface CheckedConstraintResult {
  constraintCode: string;
  verdict: 'pass' | 'violation' | 'unsure';
  source: 'hard_rule' | 'model';
  unsureReason: UnsureReason | null;
  evidence: EvidenceLine[];
  rationale?: string;
}

export interface ParsedConstraintEntry {
  verdict: 'pass' | 'violation' | 'unsure';
  unsureReason: 'model-unsure' | 'schema-invalid' | null;
  rawEvidence: EvidenceLine[];
  rawFields: Record<string, unknown>;
  rationale?: string;
}

function normalizeCodeLine(line: string): string {
  return line.trim().replace(/\s+/g, ' ');
}

/**
 * `G5`: Strips any `deduction`, `points`, `mark`, or prompt-injected grading fields from a model item,
 * retaining strictly the verified `CheckedConstraintResult` fields.
 */
export function stripModelDeductions(
  rawFields: Record<string, unknown>,
  baseResult: CheckedConstraintResult,
): CheckedConstraintResult {
  const merged: Record<string, unknown> = { ...rawFields, ...baseResult };
  for (const key of Object.keys(merged)) {
    if (!ALLOWED_RESULT_KEYS.has(key)) {
      delete merged[key];
    }
  }
  return merged as unknown as CheckedConstraintResult;
}

function buildInvalidConstraintMap(expectedConstraintIds: string[]): {
  batchValid: boolean;
  byConstraint: Map<string, ParsedConstraintEntry>;
} {
  const byConstraint = new Map<string, ParsedConstraintEntry>();
  for (const id of expectedConstraintIds) {
    byConstraint.set(id, {
      verdict: 'unsure',
      unsureReason: 'schema-invalid',
      rawEvidence: [],
      rawFields: {},
    });
  }
  return { batchValid: false, byConstraint };
}

function validateConstraintResultsArray(
  rawResults: unknown,
  expectedConstraintIds: string[],
): { batchValid: boolean; byConstraint: Map<string, ParsedConstraintEntry> } {
  if (!Array.isArray(rawResults)) {
    return buildInvalidConstraintMap(expectedConstraintIds);
  }

  const expectedSet = new Set(expectedConstraintIds);
  const byConstraint = new Map<string, ParsedConstraintEntry>();
  const seenIds = new Set<string>();
  const invalidIds = new Set<string>();
  let batchValid = true;

  for (const item of rawResults) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      return buildInvalidConstraintMap(expectedConstraintIds);
    }
    const clean = item as Record<string, unknown>;
    if (typeof clean.constraint !== 'string' || !expectedSet.has(clean.constraint)) {
      return buildInvalidConstraintMap(expectedConstraintIds);
    }

    const cid = clean.constraint;
    if (seenIds.has(cid)) {
      invalidIds.add(cid);
      batchValid = false;
      continue;
    }
    seenIds.add(cid);

    if (typeof clean.verdict !== 'string' || !VALID_VERDICTS.has(clean.verdict)) {
      invalidIds.add(cid);
      batchValid = false;
      continue;
    }

    if (
      clean.rationale !== undefined &&
      clean.rationale !== null &&
      typeof clean.rationale !== 'string'
    ) {
      invalidIds.add(cid);
      batchValid = false;
      continue;
    }

    if (!Array.isArray(clean.evidence)) {
      invalidIds.add(cid);
      batchValid = false;
      continue;
    }

    const rawEvidence: EvidenceLine[] = [];
    let evidenceShapeOk = true;
    for (const ev of clean.evidence) {
      if (ev === null || typeof ev !== 'object' || Array.isArray(ev)) {
        evidenceShapeOk = false;
        break;
      }
      const evRec = ev as Record<string, unknown>;
      if (
        typeof evRec.line !== 'number' ||
        !Number.isInteger(evRec.line) ||
        evRec.line < 1 ||
        typeof evRec.text !== 'string' ||
        evRec.text.trim().length === 0
      ) {
        evidenceShapeOk = false;
        break;
      }
      rawEvidence.push({ line: evRec.line, text: evRec.text });
    }

    if (!evidenceShapeOk) {
      invalidIds.add(cid);
      batchValid = false;
      continue;
    }

    const verdict = clean.verdict as 'pass' | 'violation' | 'unsure';
    byConstraint.set(cid, {
      verdict,
      unsureReason: verdict === 'unsure' ? 'model-unsure' : null,
      rawEvidence,
      rawFields: clean,
      ...(typeof clean.rationale === 'string' && clean.rationale.trim().length > 0
        ? { rationale: clean.rationale.trim() }
        : {}),
    });
  }

  for (const id of expectedConstraintIds) {
    if (!byConstraint.has(id) || invalidIds.has(id)) {
      batchValid = false;
      byConstraint.set(id, {
        verdict: 'unsure',
        unsureReason: 'schema-invalid',
        rawEvidence: [],
        rawFields: {},
      });
    }
  }

  return { batchValid, byConstraint };
}

function parseStrictJsonObject(rawText: string): Record<string, unknown> | null {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (trimmed.length === 0 || !trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * `G1` + `G5`: Strictly parses and validates raw LLM JSON output against the expected schema.
 * Rejects markdown code fences (` ```json `), prose wrappers, malformed JSON, unknown verdicts,
 * invalid evidence shapes, and missing or duplicate constraint IDs.
 */
export function parseAndValidateModelResponse(
  rawText: string,
  expectedConstraintIds: string[],
): { batchValid: boolean; byConstraint: Map<string, ParsedConstraintEntry> } {
  const root = parseStrictJsonObject(rawText);
  if (!root) {
    return buildInvalidConstraintMap(expectedConstraintIds);
  }
  return validateConstraintResultsArray(root.results, expectedConstraintIds);
}

/**
 * Validates a batched multi-submission JSON response (`{"submissions":[{"id":"...","results":[...]}]}`)
 * against the expected submission IDs and constraint IDs using `G1` + `G5`.
 */
export function parseAndValidateBatchModelResponse(
  rawText: string,
  expectedSubmissions: Array<{ id: string; expectedConstraintIds: string[] }>,
): {
  batchValid: boolean;
  bySubmission: Map<
    string,
    { batchValid: boolean; byConstraint: Map<string, ParsedConstraintEntry> }
  >;
} {
  const expectedById = new Map(expectedSubmissions.map((s) => [s.id, s.expectedConstraintIds]));
  const bySubmission = new Map<
    string,
    { batchValid: boolean; byConstraint: Map<string, ParsedConstraintEntry> }
  >();

  const failBatch = () => {
    for (const s of expectedSubmissions) {
      bySubmission.set(s.id, buildInvalidConstraintMap(s.expectedConstraintIds));
    }
    return { batchValid: false, bySubmission };
  };

  const root = parseStrictJsonObject(rawText);
  if (!root || !Array.isArray(root.submissions)) {
    return failBatch();
  }

  const seenSubs = new Set<string>();
  let batchValid = true;

  for (const subItem of root.submissions) {
    if (subItem === null || typeof subItem !== 'object' || Array.isArray(subItem)) {
      return failBatch();
    }
    const cleanSub = subItem as Record<string, unknown>;
    if (typeof cleanSub.id !== 'string' || !expectedById.has(cleanSub.id)) {
      return failBatch();
    }
    if (seenSubs.has(cleanSub.id)) {
      return failBatch();
    }
    seenSubs.add(cleanSub.id);

    const validated = validateConstraintResultsArray(
      cleanSub.results,
      expectedById.get(cleanSub.id) ?? [],
    );
    if (!validated.batchValid) {
      batchValid = false;
    }
    bySubmission.set(cleanSub.id, validated);
  }

  for (const s of expectedSubmissions) {
    if (!bySubmission.has(s.id)) {
      batchValid = false;
      bySubmission.set(s.id, buildInvalidConstraintMap(s.expectedConstraintIds));
    }
  }

  return { batchValid, bySubmission };
}

/**
 * `G2`: Verifies that every evidence line cited for a pass or violation exists in the non-comment source code,
 * matches that line's normalized code, and maps `text` back to `sanitized.originalLines[line - 1]`.
 */
export function validateAndMapEvidence(
  verdict: 'pass' | 'violation' | 'unsure',
  rawEvidence: EvidenceLine[],
  sanitized: SanitizedSource,
): {
  verdict: 'pass' | 'violation' | 'unsure';
  unsureReason: 'model-unsure' | 'evidence-mismatch' | null;
  evidence: EvidenceLine[];
} {
  if (verdict === 'unsure') {
    return { verdict: 'unsure', unsureReason: 'model-unsure', evidence: [] };
  }

  if (
    !Array.isArray(rawEvidence) ||
    (verdict === 'violation' && rawEvidence.length === 0) ||
    !sanitized ||
    !Array.isArray(sanitized.originalLines) ||
    !Array.isArray(sanitized.strippedLines) ||
    sanitized.originalLines.length !== sanitized.strippedLines.length
  ) {
    return { verdict: 'unsure', unsureReason: 'evidence-mismatch', evidence: [] };
  }

  const validLines = new Set<number>();

  for (const item of rawEvidence) {
    if (!item || typeof item !== 'object') {
      return { verdict: 'unsure', unsureReason: 'evidence-mismatch', evidence: [] };
    }
    const { line, text } = item;
    if (
      !Number.isInteger(line) ||
      line < 1 ||
      line > sanitized.originalLines.length ||
      typeof text !== 'string'
    ) {
      return { verdict: 'unsure', unsureReason: 'evidence-mismatch', evidence: [] };
    }

    const strippedLine = sanitized.strippedLines[line - 1];
    const originalLine = sanitized.originalLines[line - 1];

    if (strippedLine.trim().length === 0) {
      return { verdict: 'unsure', unsureReason: 'evidence-mismatch', evidence: [] };
    }

    const withoutLinePrefix = text.replace(new RegExp(`^\\s*${line}\\s*:\\s*`), '');
    const normCited = normalizeCodeLine(withoutLinePrefix);
    const normStripped = normalizeCodeLine(strippedLine);
    const normOriginal = normalizeCodeLine(originalLine);

    if (normCited.length === 0 || (normCited !== normStripped && normCited !== normOriginal)) {
      return { verdict: 'unsure', unsureReason: 'evidence-mismatch', evidence: [] };
    }

    validLines.add(line);
  }

  if (verdict === 'pass') {
    return { verdict: 'pass', unsureReason: null, evidence: [] };
  }

  const evidence = Array.from(validLines)
    .sort((a, b) => a - b)
    .map((line) => ({
      line,
      text: sanitized.originalLines[line - 1],
    }));

  return { verdict: 'violation', unsureReason: null, evidence };
}

/** `G3`: Identifies AbortError / TimeoutError thrown when an LLM request exceeds `modelTimeoutMs`. */
export function isTimeoutError(err: unknown, seen = new Set<object>()): boolean {
  if (!err || typeof err !== 'object' || seen.has(err)) return false;
  seen.add(err);
  const e = err as { name?: unknown; code?: unknown; cause?: unknown };
  if (
    e.name === 'TimeoutError' ||
    e.name === 'AbortError' ||
    e.code === 'ABORT_ERR' ||
    e.code === 'ETIMEDOUT'
  ) {
    return true;
  }
  return e.cause ? isTimeoutError(e.cause, seen) : false;
}

/**
 * `G3`: Executes an async model call under a strict wall-clock timeout, aborting `signal`
 * and rejecting with `TimeoutError` even if the underlying transport ignores abort signals.
 */
export async function withModelTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const parsedTimeout = Number(timeoutMs);
  const effectiveTimeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.max(1, Math.trunc(parsedTimeout))
      : 10000;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = Object.assign(
        new Error(`Model request timed out after ${effectiveTimeoutMs}ms`),
        {
          name: 'TimeoutError',
          code: 'ETIMEDOUT',
        },
      );
      controller.abort(err);
      reject(err);
    }, effectiveTimeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * `G4`: Returns true when a lab has reached or exceeded its per-lab USD spending cap
 * (or when the configured cap is non-positive / invalid, failing closed).
 */
export function isLabCostCapExceeded(labCostSpentUsd: number, maxCostUsd: number): boolean {
  return (
    !Number.isFinite(labCostSpentUsd) ||
    !Number.isFinite(maxCostUsd) ||
    maxCostUsd <= 0 ||
    labCostSpentUsd >= maxCostUsd
  );
}

/** `G4`: Builds the `unsure` verdict returned when the per-lab model cost cap is exceeded (`FAQ-09`). */
export function createCostCapExceededVerdict(constraintCode: string): CheckedConstraintResult {
  return {
    constraintCode,
    verdict: 'unsure',
    source: 'model',
    unsureReason: 'cost-cap-exceeded',
    evidence: [],
  };
}
