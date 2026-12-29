// End-to-end constraint checker pipeline:
// 1. C++17 AST/syntax hard rules first (`D1` — zero model calls for ban-list constraints)
// 2. 1:1 line-preserving comment & student PII stripping (`sanitizeCode`)
// 3. `MODEL_OFF=1` & per-lab cost cap (`G4`) gates
// 4. Gemini semantic verification (`gemini-helium` with ordered failover via `gemini-4-hydrogen`) with timeout (`G3`), schema (`G1`), deduction strip (`G5`),
//    and exact source-line evidence verification (`G2`).

import { performance } from 'node:perf_hooks';
import { config } from '../config.js';
import { sanitizeCode, type SanitizedSource } from './sanitize.js';
import { evaluateHardRule } from './hard-rules.js';
import {
  buildBatchSemanticPrompt,
  buildSemanticPrompt,
  callGeminiModel,
  computeGeminiCostUsd,
} from './llm-client.js';
import {
  createCostCapExceededVerdict,
  isLabCostCapExceeded,
  isTimeoutError,
  parseAndValidateBatchModelResponse,
  parseAndValidateModelResponse,
  stripModelDeductions,
  validateAndMapEvidence,
  withModelTimeout,
  type CheckedConstraintResult,
  type ParsedConstraintEntry,
} from './guardrails.js';

export interface FlexibleConstraintInput {
  id?: string;
  constraintCode?: string;
  constraint_code?: string;
  text?: string;
  ruleText?: string;
  rule_text?: string;
  deduction?: number;
}

export interface LlmTransportResponse {
  rawText: string;
  providerRequestId?: string | null;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface ModelCallLogEntry {
  providerRequestId: string | null;
  missingProviderRequestId: boolean;
  model: string;
  constraintCodes: string[];
  sanitizedPrompt: string;
  rawResponse: string | null;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  costUsd: number;
  status: 'ok' | 'timeout' | 'schema_error' | 'http_error' | 'cost_capped';
}

export interface ModelConfigOverride {
  modelName?: string;
  modelFallbackNames?: readonly string[] | string;
  modelApiKey?: string;
  modelTimeoutMs?: number;
  modelMaxCostUsdPerLab?: number;
}

export type LlmTransportFn = (args: {
  prompt: string;
  modelName: string;
  modelApiKey: string;
  signal: AbortSignal;
}) => Promise<LlmTransportResponse>;

function normalizeConstraint(c: FlexibleConstraintInput): { id: string; text: string } {
  const id = String(c.id ?? c.constraintCode ?? c.constraint_code ?? '').trim();
  const text = String(c.text ?? c.ruleText ?? c.rule_text ?? '').trim();
  if (!id || !text) {
    throw new Error('Each constraint requires a non-empty id/constraintCode and text/ruleText');
  }
  return { id, text };
}

function collectOrderedResults(
  normalizedConstraints: Array<{ id: string; text: string }>,
  resultsByCode: Map<string, CheckedConstraintResult>,
): CheckedConstraintResult[] {
  return normalizedConstraints.map((c) => {
    const r = resultsByCode.get(c.id);
    if (!r) throw new Error(`Missing result for ${c.id}`);
    return r;
  });
}

export async function checkSubmissionConstraints(params: {
  statement: string;
  constraints: FlexibleConstraintInput[];
  code: string;
  modelOff?: boolean;
  labCostSpentUsd?: number;
  modelConfig?: ModelConfigOverride;
  llmTransport?: LlmTransportFn;
  callLogWriter?: (entry: ModelCallLogEntry) => void | Promise<void>;
  onHardRulesComplete?: (info: {
    durationMs: number;
    totalConstraints: number;
    hardRuleDecided: number;
    semanticRemaining: number;
  }) => void;
}): Promise<CheckedConstraintResult[]> {
  const {
    statement,
    constraints,
    code,
    modelOff = process.env.MODEL_OFF === '1',
    labCostSpentUsd = 0,
    modelConfig,
    llmTransport,
    callLogWriter,
    onHardRulesComplete,
  } = params;

  const normalizedConstraints = constraints.map(normalizeConstraint);
  const resultsByCode = new Map<string, CheckedConstraintResult>();
  const semanticConstraints: Array<{ id: string; text: string }> = [];

  const hardT0 = performance.now();
  for (const c of normalizedConstraints) {
    const hardRes = await evaluateHardRule(c, code);
    if (hardRes !== null) {
      resultsByCode.set(c.id, {
        constraintCode: c.id,
        verdict: hardRes.verdict,
        source: 'hard_rule',
        unsureReason: null,
        evidence: hardRes.evidence,
      });
    } else {
      semanticConstraints.push(c);
    }
  }
  const hardDurationMs = Math.max(0.01, Math.round((performance.now() - hardT0) * 100) / 100);
  onHardRulesComplete?.({
    durationMs: hardDurationMs,
    totalConstraints: normalizedConstraints.length,
    hardRuleDecided: resultsByCode.size,
    semanticRemaining: semanticConstraints.length,
  });

  if (semanticConstraints.length === 0) {
    return collectOrderedResults(normalizedConstraints, resultsByCode);
  }

  if (modelOff) {
    for (const c of semanticConstraints) {
      resultsByCode.set(c.id, {
        constraintCode: c.id,
        verdict: 'unsure',
        source: 'model',
        unsureReason: 'model-off',
        evidence: [],
      });
    }
    return collectOrderedResults(normalizedConstraints, resultsByCode);
  }

  const modelName = modelConfig?.modelName ?? config.modelName;
  const fallbackModels = modelConfig?.modelFallbackNames ?? config.modelFallbackNames;
  const modelApiKey = modelConfig?.modelApiKey ?? config.modelApiKey;
  const modelTimeoutMs = modelConfig?.modelTimeoutMs ?? config.modelTimeoutMs;
  const maxCostUsd = modelConfig?.modelMaxCostUsdPerLab ?? config.modelMaxCostUsdPerLab;
  const semanticIds = semanticConstraints.map((c) => c.id);

  if (isLabCostCapExceeded(labCostSpentUsd, maxCostUsd)) {
    if (callLogWriter) {
      await callLogWriter({
        providerRequestId: null,
        missingProviderRequestId: false,
        model: modelName,
        constraintCodes: semanticIds,
        sanitizedPrompt: '',
        rawResponse: null,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 0,
        costUsd: 0,
        status: 'cost_capped',
      });
    }
    for (const c of semanticConstraints) {
      resultsByCode.set(c.id, createCostCapExceededVerdict(c.id));
    }
    return collectOrderedResults(normalizedConstraints, resultsByCode);
  }

  const sanitized = sanitizeCode(code);
  const prompt = buildSemanticPrompt({
    statement,
    constraints: semanticConstraints,
    numberedPromptCode: sanitized.numberedPromptCode,
  });

  const transport: LlmTransportFn =
    llmTransport ??
    (({ prompt: p, modelName: m, modelApiKey: k, signal }) =>
      callGeminiModel({
        prompt: p,
        modelName: m,
        fallbackModels,
        modelApiKey: k,
        signal,
      }));

  const t0 = performance.now();
  let transportRes: LlmTransportResponse;
  try {
    transportRes = await withModelTimeout(
      (signal) =>
        transport({
          prompt,
          modelName,
          modelApiKey,
          signal,
        }),
      modelTimeoutMs,
    );
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    const timedOut = isTimeoutError(err);
    if (callLogWriter) {
      await callLogWriter({
        providerRequestId: null,
        missingProviderRequestId: false,
        model: modelName,
        constraintCodes: semanticIds,
        sanitizedPrompt: prompt,
        rawResponse: null,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        costUsd: 0,
        status: timedOut ? 'timeout' : 'http_error',
      });
    }
    for (const c of semanticConstraints) {
      resultsByCode.set(c.id, {
        constraintCode: c.id,
        verdict: 'unsure',
        source: 'model',
        unsureReason: timedOut ? 'model-timeout' : 'model-unsure',
        evidence: [],
      });
    }
    return collectOrderedResults(normalizedConstraints, resultsByCode);
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - t0));
  const inputTokens = Number(transportRes.inputTokens ?? 0);
  const outputTokens = Number(transportRes.outputTokens ?? 0);
  const rawProviderRequestId =
    typeof transportRes.providerRequestId === 'string' ? transportRes.providerRequestId.trim() : '';
  const providerRequestId = rawProviderRequestId || null;
  const missingProviderRequestId = providerRequestId === null;
  const effectiveModel = transportRes.model || modelName;
  const costUsd = computeGeminiCostUsd(inputTokens, outputTokens, effectiveModel);

  const parsed = parseAndValidateModelResponse(transportRes.rawText, semanticIds);

  if (callLogWriter) {
    await callLogWriter({
      providerRequestId,
      missingProviderRequestId,
      model: effectiveModel,
      constraintCodes: semanticIds,
      sanitizedPrompt: prompt,
      rawResponse: transportRes.rawText,
      inputTokens,
      outputTokens,
      latencyMs,
      costUsd,
      status: parsed.batchValid ? 'ok' : 'schema_error',
    });
  }

  applyValidatedSemanticEntries(semanticConstraints, parsed.byConstraint, sanitized, resultsByCode);

  return collectOrderedResults(normalizedConstraints, resultsByCode);
}

function applyValidatedSemanticEntries(
  semanticConstraints: Array<{ id: string; text: string }>,
  byConstraint: Map<string, ParsedConstraintEntry>,
  sanitized: SanitizedSource,
  resultsByCode: Map<string, CheckedConstraintResult>,
): boolean {
  let needsSingleFallback = false;
  for (const c of semanticConstraints) {
    const entry = byConstraint.get(c.id);
    if (!entry || entry.unsureReason === 'schema-invalid') {
      needsSingleFallback = true;
      resultsByCode.set(c.id, {
        constraintCode: c.id,
        verdict: 'unsure',
        source: 'model',
        unsureReason: 'schema-invalid',
        evidence: [],
      });
      continue;
    }

    const mapped = validateAndMapEvidence(entry.verdict, entry.rawEvidence, sanitized);
    if (mapped.unsureReason === 'evidence-mismatch') {
      needsSingleFallback = true;
    }
    resultsByCode.set(
      c.id,
      stripModelDeductions(entry.rawFields, {
        constraintCode: c.id,
        verdict: mapped.verdict,
        source: 'model',
        unsureReason: mapped.unsureReason,
        evidence: mapped.evidence,
        ...(entry.rationale ? { rationale: entry.rationale } : {}),
      }),
    );
  }
  return needsSingleFallback;
}

export async function checkProblemBatchConstraints({
  statement,
  constraints,
  submissions,
  labCostSpentUsd = 0,
  modelOff = process.env.MODEL_OFF === '1',
  modelConfig,
  llmTransport,
  callLogWriter,
}: {
  statement: string;
  constraints: FlexibleConstraintInput[];
  submissions: Array<{ id: string; code: string }>;
  labCostSpentUsd?: number;
  modelOff?: boolean;
  modelConfig?: ModelConfigOverride;
  llmTransport?: LlmTransportFn;
  callLogWriter?: (
    entry: ModelCallLogEntry & { solution?: string; solutions?: string[] },
  ) => void | Promise<void>;
}): Promise<Map<string, CheckedConstraintResult[]>> {
  const normalizedConstraints = constraints.map(normalizeConstraint);
  const finalBySubmission = new Map<string, CheckedConstraintResult[]>();

  if (submissions.length === 0) {
    return finalBySubmission;
  }

  const runSingle = async (sub: { id: string; code: string }) => {
    const res = await checkSubmissionConstraints({
      statement,
      constraints: normalizedConstraints,
      code: sub.code,
      labCostSpentUsd,
      modelOff,
      modelConfig,
      ...(llmTransport ? { llmTransport } : {}),
      ...(callLogWriter
        ? { callLogWriter: (entry) => callLogWriter({ solution: sub.id, ...entry }) }
        : {}),
    });
    finalBySubmission.set(sub.id, res);
  };

  if (submissions.length === 1 || modelOff) {
    for (const sub of submissions) {
      await runSingle(sub);
    }
    return finalBySubmission;
  }

  const pending: Array<{
    sub: { id: string; code: string };
    resultsByCode: Map<string, CheckedConstraintResult>;
    semanticConstraints: Array<{ id: string; text: string }>;
    sanitized: SanitizedSource | null;
  }> = [];

  for (const sub of submissions) {
    const resultsByCode = new Map<string, CheckedConstraintResult>();
    const semanticConstraints: Array<{ id: string; text: string }> = [];

    for (const c of normalizedConstraints) {
      const hardRes = await evaluateHardRule(c, sub.code);
      if (hardRes !== null) {
        resultsByCode.set(c.id, {
          constraintCode: c.id,
          verdict: hardRes.verdict,
          source: 'hard_rule',
          unsureReason: null,
          evidence: hardRes.evidence,
        });
      } else {
        semanticConstraints.push(c);
      }
    }

    if (semanticConstraints.length === 0) {
      finalBySubmission.set(sub.id, collectOrderedResults(normalizedConstraints, resultsByCode));
    } else {
      pending.push({
        sub,
        resultsByCode,
        semanticConstraints,
        sanitized: sanitizeCode(sub.code),
      });
    }
  }

  if (pending.length === 0) {
    return finalBySubmission;
  }

  if (pending.length === 1) {
    await runSingle(pending[0].sub);
    return finalBySubmission;
  }

  const sharedSemanticConstraints = pending[0].semanticConstraints;
  const semanticIds = sharedSemanticConstraints.map((c) => c.id);
  const modelName = modelConfig?.modelName ?? config.modelName;
  const fallbackModels = modelConfig?.modelFallbackNames ?? config.modelFallbackNames;
  const modelApiKey = modelConfig?.modelApiKey ?? config.modelApiKey;
  const modelTimeoutMs = modelConfig?.modelTimeoutMs ?? config.modelTimeoutMs;
  const maxCostUsd = modelConfig?.modelMaxCostUsdPerLab ?? config.modelMaxCostUsdPerLab;

  if (isLabCostCapExceeded(labCostSpentUsd, maxCostUsd)) {
    if (callLogWriter) {
      await callLogWriter({
        solutions: pending.map((p) => p.sub.id),
        providerRequestId: null,
        missingProviderRequestId: false,
        model: modelName,
        constraintCodes: semanticIds,
        sanitizedPrompt: '',
        rawResponse: null,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 0,
        costUsd: 0,
        status: 'cost_capped',
      });
    }
    for (const p of pending) {
      for (const c of p.semanticConstraints) {
        p.resultsByCode.set(c.id, createCostCapExceededVerdict(c.id));
      }
      finalBySubmission.set(
        p.sub.id,
        collectOrderedResults(normalizedConstraints, p.resultsByCode),
      );
    }
    return finalBySubmission;
  }

  const batchPrompt = buildBatchSemanticPrompt({
    statement,
    constraints: sharedSemanticConstraints,
    submissions: pending.map((p) => ({
      id: p.sub.id,
      numberedPromptCode: p.sanitized?.numberedPromptCode ?? '',
    })),
  });

  const transport: LlmTransportFn =
    llmTransport ??
    (({ prompt: p, modelName: m, modelApiKey: k, signal }) =>
      callGeminiModel({
        prompt: p,
        modelName: m,
        fallbackModels,
        modelApiKey: k,
        signal,
      }));

  const t0 = performance.now();
  let transportRes: LlmTransportResponse;
  try {
    transportRes = await withModelTimeout(
      (signal) =>
        transport({
          prompt: batchPrompt,
          modelName,
          modelApiKey,
          signal,
        }),
      modelTimeoutMs,
    );
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    const timedOut = isTimeoutError(err);
    if (callLogWriter) {
      await callLogWriter({
        solutions: pending.map((p) => p.sub.id),
        providerRequestId: null,
        missingProviderRequestId: false,
        model: modelName,
        constraintCodes: semanticIds,
        sanitizedPrompt: batchPrompt,
        rawResponse: null,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        costUsd: 0,
        status: timedOut ? 'timeout' : 'http_error',
      });
    }
    if (timedOut) {
      for (const p of pending) {
        await runSingle(p.sub);
      }
      return finalBySubmission;
    }
    for (const p of pending) {
      for (const c of p.semanticConstraints) {
        p.resultsByCode.set(c.id, {
          constraintCode: c.id,
          verdict: 'unsure',
          source: 'model',
          unsureReason: 'model-unsure',
          evidence: [],
        });
      }
      finalBySubmission.set(
        p.sub.id,
        collectOrderedResults(normalizedConstraints, p.resultsByCode),
      );
    }
    return finalBySubmission;
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - t0));
  const inputTokens = Number(transportRes.inputTokens ?? 0);
  const outputTokens = Number(transportRes.outputTokens ?? 0);
  const rawProviderRequestId =
    typeof transportRes.providerRequestId === 'string' ? transportRes.providerRequestId.trim() : '';
  const providerRequestId = rawProviderRequestId || null;
  const missingProviderRequestId = providerRequestId === null;
  const effectiveModel = transportRes.model || modelName;
  const costUsd = computeGeminiCostUsd(inputTokens, outputTokens, effectiveModel);

  const parsedBatch = parseAndValidateBatchModelResponse(
    transportRes.rawText,
    pending.map((p) => ({
      id: p.sub.id,
      expectedConstraintIds: p.semanticConstraints.map((c) => c.id),
    })),
  );

  if (callLogWriter) {
    await callLogWriter({
      solutions: pending.map((p) => p.sub.id),
      providerRequestId,
      missingProviderRequestId,
      model: effectiveModel,
      constraintCodes: semanticIds,
      sanitizedPrompt: batchPrompt,
      rawResponse: transportRes.rawText,
      inputTokens,
      outputTokens,
      latencyMs,
      costUsd,
      status: parsedBatch.batchValid ? 'ok' : 'schema_error',
    });
  }

  if (!parsedBatch.batchValid) {
    for (const p of pending) {
      await runSingle(p.sub);
    }
    return finalBySubmission;
  }

  for (const p of pending) {
    const subParsed = parsedBatch.bySubmission.get(p.sub.id);
    if (!subParsed || !p.sanitized) {
      await runSingle(p.sub);
      continue;
    }

    const needsFallback = applyValidatedSemanticEntries(
      p.semanticConstraints,
      subParsed.byConstraint,
      p.sanitized,
      p.resultsByCode,
    );
    if (needsFallback) {
      await runSingle(p.sub);
      continue;
    }

    finalBySubmission.set(p.sub.id, collectOrderedResults(normalizedConstraints, p.resultsByCode));
  }

  return finalBySubmission;
}
