// Model output guardrails (`G1` Schema, `G2` Evidence Mapping, `G3` Timeout, `G4` Cost Cap, `G5` No Model Deduction).
// Modularized so each guardrail can be tested and extended independently across PA#3 and PA#4.

const VALID_VERDICTS = new Set(['pass', 'violation', 'unsure']);
const ALLOWED_RESULT_KEYS = new Set([
  'constraintCode',
  'verdict',
  'source',
  'unsureReason',
  'evidence',
  'rationale',
]);

/**
 * @typedef {'model-unsure' | 'schema-invalid' | 'evidence-mismatch' | 'model-timeout' | 'cost-cap-exceeded' | 'model-off'} UnsureReason
 *
 * @typedef {{
 *   constraintCode: string,
 *   verdict: 'pass' | 'violation' | 'unsure',
 *   source: 'hard_rule' | 'model',
 *   unsureReason: UnsureReason | null,
 *   evidence: Array<{ line: number, text: string }>,
 *   rationale?: string
 * }} CheckedConstraintResult
 *
 * @typedef {{
 *   verdict: 'pass' | 'violation' | 'unsure',
 *   unsureReason: 'model-unsure' | 'schema-invalid' | null,
 *   rawEvidence: Array<{ line: number, text: string }>,
 *   rawFields: Record<string, unknown>,
 *   rationale?: string
 * }} ParsedConstraintEntry
 */

/**
 * Normalizes horizontal whitespace for single-line C++ evidence comparison.
 *
 * @param {string} line
 * @returns {string}
 */
function normalizeCodeLine(line) {
  return line.trim().replace(/\s+/g, ' ');
}

/**
 * `G5`: Strips any `deduction`, `points`, `mark`, or prompt-injected grading fields from a model item,
 * retaining strictly the verified `CheckedConstraintResult` fields.
 *
 * @param {Record<string, unknown>} rawFields
 * @param {CheckedConstraintResult} baseResult
 * @returns {CheckedConstraintResult}
 */
export function stripModelDeductions(rawFields, baseResult) {
  /** @type {Record<string, unknown>} */
  const merged = { ...rawFields, ...baseResult };
  for (const key of Object.keys(merged)) {
    if (!ALLOWED_RESULT_KEYS.has(key)) {
      delete merged[key];
    }
  }
  return /** @type {CheckedConstraintResult} */ (merged);
}

/**
 * Builds a clean schema-invalid map across all `expectedConstraintIds`.
 *
 * @param {string[]} expectedConstraintIds
 * @returns {{ batchValid: boolean, byConstraint: Map<string, ParsedConstraintEntry> }}
 */
function buildInvalidConstraintMap(expectedConstraintIds) {
  /** @type {Map<string, ParsedConstraintEntry>} */
  const byConstraint = new Map();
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

/**
 * Validates one `results` array against `expectedConstraintIds` (`G1` + `G5`).
 *
 * @param {unknown} rawResults
 * @param {string[]} expectedConstraintIds
 * @returns {{ batchValid: boolean, byConstraint: Map<string, ParsedConstraintEntry> }}
 */
function validateConstraintResultsArray(rawResults, expectedConstraintIds) {
  if (!Array.isArray(rawResults)) {
    return buildInvalidConstraintMap(expectedConstraintIds);
  }

  const expectedSet = new Set(expectedConstraintIds);
  /** @type {Map<string, ParsedConstraintEntry>} */
  const byConstraint = new Map();
  /** @type {Set<string>} */
  const seenIds = new Set();
  /** @type {Set<string>} */
  const invalidIds = new Set();
  let batchValid = true;

  for (const item of rawResults) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      return buildInvalidConstraintMap(expectedConstraintIds);
    }
    const clean = /** @type {Record<string, unknown>} */ (item);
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

    /** @type {Array<{ line: number, text: string }>} */
    const rawEvidence = [];
    let evidenceShapeOk = true;
    for (const ev of clean.evidence) {
      if (ev === null || typeof ev !== 'object' || Array.isArray(ev)) {
        evidenceShapeOk = false;
        break;
      }
      const evRec = /** @type {Record<string, unknown>} */ (ev);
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

    const verdict = /** @type {'pass' | 'violation' | 'unsure'} */ (clean.verdict);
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

/**
 * Parses a strict raw JSON object string (no fences or prose wrappers).
 *
 * @param {string} rawText
 * @returns {Record<string, unknown> | null}
 */
function parseStrictJsonObject(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (trimmed.length === 0 || !trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return /** @type {Record<string, unknown>} */ (parsed);
  } catch {
    return null;
  }
}

/**
 * `G1` + `G5`: Strictly parses and validates raw LLM JSON output against the expected schema.
 * Rejects markdown code fences (` ```json `), prose wrappers, malformed JSON, unknown verdicts,
 * invalid evidence shapes, and missing or duplicate constraint IDs.
 *
 * @param {string} rawText
 * @param {string[]} expectedConstraintIds
 * @returns {{ batchValid: boolean, byConstraint: Map<string, ParsedConstraintEntry> }}
 */
export function parseAndValidateModelResponse(rawText, expectedConstraintIds) {
  const root = parseStrictJsonObject(rawText);
  if (!root) {
    return buildInvalidConstraintMap(expectedConstraintIds);
  }
  return validateConstraintResultsArray(root.results, expectedConstraintIds);
}

/**
 * Validates a batched multi-submission JSON response (`{"submissions":[{"id":"...","results":[...]}]}`)
 * against the expected submission IDs and constraint IDs using `G1` + `G5`.
 *
 * @param {string} rawText
 * @param {Array<{ id: string, expectedConstraintIds: string[] }>} expectedSubmissions
 * @returns {{
 *   batchValid: boolean,
 *   bySubmission: Map<string, { batchValid: boolean, byConstraint: Map<string, ParsedConstraintEntry> }>
 * }}
 */
export function parseAndValidateBatchModelResponse(rawText, expectedSubmissions) {
  const expectedById = new Map(expectedSubmissions.map((s) => [s.id, s.expectedConstraintIds]));
  /** @type {Map<string, { batchValid: boolean, byConstraint: Map<string, ParsedConstraintEntry> }>} */
  const bySubmission = new Map();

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

  /** @type {Set<string>} */
  const seenSubs = new Set();
  let batchValid = true;

  for (const subItem of root.submissions) {
    if (subItem === null || typeof subItem !== 'object' || Array.isArray(subItem)) {
      return failBatch();
    }
    const cleanSub = /** @type {Record<string, unknown>} */ (subItem);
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
 *
 * @param {'pass' | 'violation' | 'unsure'} verdict
 * @param {Array<{ line: number, text: string }>} rawEvidence
 * @param {import('./sanitize.js').SanitizedSource} sanitized
 * @returns {{
 *   verdict: 'pass' | 'violation' | 'unsure',
 *   unsureReason: 'model-unsure' | 'evidence-mismatch' | null,
 *   evidence: Array<{ line: number, text: string }>
 * }}
 */
export function validateAndMapEvidence(verdict, rawEvidence, sanitized) {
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

  /** @type {Set<number>} */
  const validLines = new Set();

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

    // Line must contain real code after comment stripping (rejects comment-only & blank lines)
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

/**
 * `G3`: Identifies AbortError / TimeoutError thrown when an LLM request exceeds `modelTimeoutMs`.
 *
 * @param {unknown} err
 * @param {Set<object>} [seen]
 * @returns {boolean}
 */
export function isTimeoutError(err, seen = new Set()) {
  if (!err || typeof err !== 'object' || seen.has(err)) return false;
  seen.add(err);
  const e = /** @type {{ name?: unknown, code?: unknown, cause?: unknown }} */ (err);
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
 *
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} fn
 * @param {number} timeoutMs
 * @returns {Promise<T>}
 */
export async function withModelTimeout(fn, timeoutMs) {
  const parsedTimeout = Number(timeoutMs);
  const effectiveTimeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.max(1, Math.trunc(parsedTimeout))
      : 10000;
  const controller = new AbortController();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;

  const timeoutPromise = new Promise((_, reject) => {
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
    return /** @type {T} */ (await Promise.race([fn(controller.signal), timeoutPromise]));
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * `G4`: Returns true when a lab has reached or exceeded its per-lab USD spending cap
 * (or when the configured cap is non-positive / invalid, failing closed).
 *
 * @param {number} labCostSpentUsd
 * @param {number} maxCostUsd
 * @returns {boolean}
 */
export function isLabCostCapExceeded(labCostSpentUsd, maxCostUsd) {
  return (
    !Number.isFinite(labCostSpentUsd) ||
    !Number.isFinite(maxCostUsd) ||
    maxCostUsd <= 0 ||
    labCostSpentUsd >= maxCostUsd
  );
}

/**
 * `G4`: Builds the `unsure` verdict returned when the per-lab model cost cap is exceeded (`FAQ-09`).
 *
 * @param {string} constraintCode
 * @returns {CheckedConstraintResult}
 */
export function createCostCapExceededVerdict(constraintCode) {
  return {
    constraintCode,
    verdict: 'unsure',
    source: 'model',
    unsureReason: 'cost-cap-exceeded',
    evidence: [],
  };
}
