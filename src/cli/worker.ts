import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { open } from '../db.js';
import { config } from '../config.js';
import { startWorkerLoop, type WorkerOptions } from '../worker.js';
import { runInSandbox } from '../sandbox/runner.js';
import { writeStructuredLog } from '../obs/logger.js';
import { recordSpan } from '../obs/tracer.js';
import {
  checkSubmissionConstraints,
  type LlmTransportFn,
  type ModelConfigOverride,
} from '../checker/pipeline.js';

export function createWorkerConstraintChecker(
  db: DatabaseSync,
  options: {
    modelOff?: boolean;
    modelConfig?: ModelConfigOverride;
    llmTransport?: LlmTransportFn;
  } = {},
): WorkerOptions['constraintChecker'] {
  const q = {
    getLab: db.prepare('SELECT statement, cost_spent_usd FROM labs WHERE id = ?'),
    insertCall: db.prepare(
      `INSERT INTO model_calls (
         submission_id, lab_id, provider_request_id, model_name,
         constraint_codes_json, sanitized_prompt, raw_response,
         input_tokens, output_tokens, latency_ms, cost_usd, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    addCost: db.prepare('UPDATE labs SET cost_spent_usd = cost_spent_usd + ? WHERE id = ?'),
  };

  return async ({ submissionId, labId, code, constraints, traceId }) => {
    const lab = q.getLab.get(labId) as { statement: string; cost_spent_usd: number } | undefined;
    if (!lab) throw new Error('Worker lab not found');

    return checkSubmissionConstraints({
      statement: lab.statement,
      constraints,
      code,
      modelOff: options.modelOff ?? process.env.MODEL_OFF === '1',
      labCostSpentUsd: Number(lab.cost_spent_usd ?? 0),
      modelConfig: {
        modelName: config.modelName,
        modelApiKey: config.modelApiKey,
        modelTimeoutMs: config.modelTimeoutMs,
        modelMaxCostUsdPerLab: config.modelMaxCostUsdPerLab,
        ...options.modelConfig,
      },
      ...(options.llmTransport ? { llmTransport: options.llmTransport } : {}),
      onHardRulesComplete: (info) => {
        if (traceId) {
          recordSpan(db, {
            traceId,
            submissionId,
            spanName: 'checker.hard_rules',
            service: 'worker',
            status: 'ok',
            durationMs: info.durationMs,
            meta: {
              labId,
              submissionId,
              totalConstraints: info.totalConstraints,
              hardRuleDecided: info.hardRuleDecided,
              semanticRemaining: info.semanticRemaining,
            },
          });
          writeStructuredLog(db, {
            level: 'info',
            service: 'worker',
            traceId,
            submissionId,
            durationMs: info.durationMs,
            event: 'checker.hard_rules',
            meta: {
              labId,
              submissionId,
              totalConstraints: info.totalConstraints,
              hardRuleDecided: info.hardRuleDecided,
              semanticRemaining: info.semanticRemaining,
            },
          });
        }
      },
      callLogWriter: (entry) => {
        if (entry.missingProviderRequestId) {
          console.warn(
            `[model_calls] Missing providerRequestId for submission ${submissionId} (lab ${labId}, model ${entry.model})`,
          );
        }
        db.exec('BEGIN IMMEDIATE');
        try {
          q.insertCall.run(
            submissionId,
            labId,
            entry.providerRequestId,
            entry.model,
            JSON.stringify(entry.constraintCodes),
            entry.sanitizedPrompt,
            entry.rawResponse,
            entry.inputTokens,
            entry.outputTokens,
            entry.latencyMs,
            entry.costUsd,
            entry.status,
          );
          q.addCost.run(entry.costUsd, labId);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }

        if (traceId) {
          const safeCallMeta = {
            labId,
            submissionId,
            model: entry.model,
            inputTokens: entry.inputTokens,
            outputTokens: entry.outputTokens,
            costUsd: Math.round(entry.costUsd * 1_000_000) / 1_000_000,
            status: entry.status,
            providerRequestId: entry.providerRequestId,
            constraintCodes: entry.constraintCodes,
          };
          recordSpan(db, {
            traceId,
            submissionId,
            spanName: 'checker.llm_call',
            service: 'worker',
            status: entry.status === 'ok' ? 'ok' : 'error',
            durationMs: entry.latencyMs,
            meta: safeCallMeta,
          });
          writeStructuredLog(db, {
            level: entry.status === 'ok' ? 'info' : 'warn',
            service: 'worker',
            traceId,
            submissionId,
            durationMs: entry.latencyMs,
            event: 'checker.llm_call',
            meta: safeCallMeta,
          });
        }
      },
    });
  };
}

const isMain =
  process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isMain) {
  const db = open(config.databaseUrl, { migrateOnOpen: false, seed: false });
  const abort = new AbortController();

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => abort.abort());
  }

  console.log(
    `LeeTKOB worker started (db: ${config.databaseUrl}, model: ${config.modelName}, concurrency: ${config.workerConcurrency})`,
  );

  try {
    await startWorkerLoop({
      db,
      signal: abort.signal,
      concurrency: config.workerConcurrency,
      sandboxRunner: runInSandbox,
      onError: (err) => {
        console.error('Worker job error:', err);
      },
      constraintChecker: createWorkerConstraintChecker(db),
    });
  } finally {
    db.close();
  }
}
