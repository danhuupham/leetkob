import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCliArgs, discoverDataset, runDatasetChecker } from '../../dist/cli/check-dataset.js';
import { checkProblemBatchConstraints } from '../../dist/checker/pipeline.js';
import {
  callGeminiModel,
  computeGeminiCostUsd,
  parseModelApiKeys,
  proxyFetch,
  resetKeyCooldowns,
  resolveProxyUrl,
} from '../../dist/checker/llm-client.js';

test('parseCliArgs parses all flags, --help/-h, and rejects invalid arguments', () => {
  const defaultBatchParsed = parseCliArgs(['--data', 'eval/custom-cases', '--out', '-']);
  assert.equal(defaultBatchParsed.batchSize, 4);
  assert.equal(defaultBatchParsed.concurrency, 1);

  const parsed = parseCliArgs([
    '--data',
    'eval/custom-cases',
    '--out',
    '-',
    '--call-log',
    'out/calls.jsonl',
    '--model',
    'gemini-3.8-flash',
    '--concurrency',
    '2',
    '--delay-ms',
    '500',
    '--batch-size',
    '3',
  ]);
  assert.equal(parsed.dataDir, 'eval/custom-cases');
  assert.equal(parsed.outPath, '-');
  assert.equal(parsed.callLogPath, 'out/calls.jsonl');
  assert.equal(parsed.modelName, 'gemini-3.8-flash');
  assert.equal(parsed.concurrency, 2);
  assert.equal(parsed.delayMs, 500);
  assert.equal(parsed.batchSize, 3);
  assert.equal(parsed.help, false);

  assert.equal(parseCliArgs(['--help']).help, true);
  assert.equal(parseCliArgs(['-h']).help, true);

  assert.throws(() => parseCliArgs(['--data', 'only-data']), /--concurrency/);
  assert.throws(() => parseCliArgs(['--unknown']), /Unknown CLI argument/);
  assert.throws(
    () => parseCliArgs(['--data', 'a', '--out', 'b', '--concurrency', '99']),
    /Invalid/,
  );
  assert.throws(
    () => parseCliArgs(['--data', 'a', '--out', 'b', '--batch-size', '0']),
    /Invalid --batch-size/,
  );
});

test('discoverDataset finds all custom-cases solutions cleanly without reading labels.jsonl', () => {
  const items = discoverDataset('eval/custom-cases');
  assert.equal(items.length, 12);
  assert.deepEqual(
    items.map((i) => i.solutionId),
    [
      'binary-search/s01',
      'binary-search/s02',
      'binary-search/s03',
      'min-stack/s01',
      'min-stack/s02',
      'min-stack/s03',
      'min-stack/s04',
      'min-stack/s05',
      'min-stack/s06',
      'sort-merge/s01',
      'sort-merge/s02',
      'sort-merge/s03',
    ],
  );
});

test('runDatasetChecker supports MODEL_OFF=1, --out file & stdout, fails fast without MODEL_API_KEY, and preserves modelName when modelConfig.modelName is undefined', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'leetkob-cli-test-'));
  try {
    const outFile = join(tmpDir, 'preds.jsonl');
    const summary = await runDatasetChecker({
      dataDir: 'eval/custom-cases',
      outPath: outFile,
      modelOff: true,
    });
    assert.equal(summary.solutionsCount, 12);
    assert.equal(summary.predictionsCount, 24);
    assert.equal(summary.callLogsCount, 0);
    const lines = readFileSync(outFile, 'utf8').trim().split('\n');
    assert.equal(lines.length, 24);

    // Fail fast when MODEL_OFF is false and MODEL_API_KEY is missing or comma-only
    const prevKey = process.env.MODEL_API_KEY;
    delete process.env.MODEL_API_KEY;
    try {
      for (const emptyKey of ['', ' , ']) {
        await assert.rejects(
          () =>
            runDatasetChecker({
              dataDir: 'eval/custom-cases',
              outPath: outFile,
              modelOff: false,
              modelConfig: { modelApiKey: emptyKey },
            }),
          /MODEL_API_KEY is required/,
        );
      }
    } finally {
      if (prevKey !== undefined) process.env.MODEL_API_KEY = prevKey;
    }

    // --out '-' writes valid JSONL lines directly to stdout
    const stdoutText = execFileSync(
      process.execPath,
      ['dist/cli/check-dataset.js', '--data', 'eval/custom-cases', '--out', '-'],
      { env: { ...process.env, NODE_ENV: 'test', MODEL_OFF: '1' }, encoding: 'utf8' },
    );
    assert.equal(stdoutText.trim().split('\n').length, 24);

    // modelConfig with undefined modelName must NOT overwrite resolved modelName
    /** @type {string[]} */
    const seenModels: string[] = [];
    await runDatasetChecker({
      dataDir: 'eval/custom-cases',
      outPath: outFile,
      modelOff: false,
      modelName: 'gemini-3.8-flash',
      modelConfig: { modelName: undefined, modelTimeoutMs: 5000 },
      llmTransport: async ({ modelName }) => {
        seenModels.push(modelName);
        return {
          rawText: JSON.stringify({
            results: [{ constraint: 'C2', verdict: 'pass', evidence: [] }],
          }),
          providerRequestId: 'req-mock',
          model: modelName,
          inputTokens: 100,
          outputTokens: 20,
        };
      },
    });
    assert.equal(seenModels.length, 12);
    assert.ok(seenModels.every((m) => m === 'gemini-3.8-flash'));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('callGeminiModel rotates keys on daily 429 with expiring TTL cooldown, sleeps backoff on 503, and includes thoughtsTokenCount in outputTokens', async () => {
  resetKeyCooldowns();

  // 1. Daily quota 429 puts key1 in short TTL cooldown and immediately switches to key2;
  //    thoughtsTokenCount is added to candidatesTokenCount in outputTokens.
  /** @type {string[]} */
  const usedKeys: string[] = [];
  const res1 = await callGeminiModel({
    prompt: 'test',
    modelName: 'gemini-3-flash-preview',
    modelApiKey: 'key1,key2',
    signal: new AbortController().signal,
    dailyQuotaCooldownMs: 30,
    baseBackoffMs: 0,
    fetchImpl: async (_url, init) => {
      const k = /** @type {Record<string, string>} */ (init?.headers ?? {})['x-goog-api-key'];
      usedKeys.push(k);
      if (k === 'key1') {
        return {
          ok: false,
          status: 429,
          text: async () => '{"error":{"message":"GenerateRequestsPerDay exceeded"}}',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'req-key2' },
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 100,
              thoughtsTokenCount: 40,
            },
          }),
      };
    },
  });

  assert.deepEqual(usedKeys, ['key1', 'key2']);
  assert.equal(res1.providerRequestId, 'req-key2');
  assert.equal(res1.inputTokens, 500);
  assert.equal(res1.outputTokens, 140);
  assert.ok(
    Math.abs(
      computeGeminiCostUsd(500, 140, 'gemini-3-flash-preview') -
        (500 * 0.5 + 140 * 3.0) / 1_000_000,
    ) < 1e-12,
  );

  // Wait for key1's 30ms TTL cooldown to expire and confirm key1 is usable again
  await new Promise((r) => setTimeout(r, 45));
  const resAfterExpiry = await callGeminiModel({
    prompt: 'test-expiry',
    modelName: 'gemini-3.8-flash',
    modelApiKey: 'key1',
    signal: new AbortController().signal,
    baseBackoffMs: 0,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'req-key1-recovered' },
      text: async () =>
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        }),
    }),
  });
  assert.equal(resAfterExpiry.providerRequestId, 'req-key1-recovered');

  // 2. Service-wide 503 UNAVAILABLE MUST sleep backoff even when multiple keys are configured
  resetKeyCooldowns();
  let calls = 0;
  const t0 = Date.now();
  const res503 = await callGeminiModel({
    prompt: 'test-503',
    modelName: 'gemini-3.8-flash',
    modelApiKey: 'kA,kB',
    signal: new AbortController().signal,
    maxAttempts: 3,
    baseBackoffMs: 40,
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) {
        return {
          ok: false,
          status: 503,
          text: async () => '{"error":{"status":"UNAVAILABLE"}}',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'req-503-ok' },
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
          }),
      };
    },
  });
  const elapsed = Date.now() - t0;
  assert.equal(calls, 3);
  assert.equal(res503.providerRequestId, 'req-503-ok');
  assert.ok(
    elapsed >= 100,
    `Expected 503 backoff sleep >= 100ms across 2 retries, got ${elapsed}ms`,
  );
});

test('callGeminiModel advances key cursor past cooled-down keys on 429 RPM and honors RetryInfo retryDelay', async () => {
  resetKeyCooldowns();

  // Put k1 into cooldown with RetryInfo.retryDelay overriding a long fallback cooldown
  await assert.rejects(
    () =>
      callGeminiModel({
        prompt: 'seed-k1-daily',
        modelName: 'gemini-3.8-flash',
        modelApiKey: 'k1',
        signal: new AbortController().signal,
        dailyQuotaCooldownMs: 60_000,
        baseBackoffMs: 0,
        fetchImpl: async () => ({
          ok: false,
          status: 429,
          text: async () =>
            '{"error":{"message":"GenerateRequestsPerDay exceeded","details":[{"retryDelay":"0.04s"}]}}',
        }),
      }),
    /HTTP 429/,
  );

  // With k1 in cooldown and k2 hitting 429 RPM, cursor must advance directly to k3 (never repeat k2)
  /** @type {string[]} */
  const sequence: string[] = [];
  const resRpm = await callGeminiModel({
    prompt: 'test-rpm-cursor',
    modelName: 'gemini-3.8-flash',
    modelApiKey: 'k1,k2,k3',
    signal: new AbortController().signal,
    baseBackoffMs: 0,
    fetchImpl: async (_url, init) => {
      const k = /** @type {Record<string, string>} */ (init?.headers ?? {})['x-goog-api-key'];
      sequence.push(k);
      if (k === 'k2') {
        return {
          ok: false,
          status: 429,
          text: async () => '{"error":{"message":"Rate limit exceeded"}}',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => `req-${k}` },
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
          }),
      };
    },
  });
  assert.deepEqual(sequence, ['k2', 'k3']);
  assert.equal(resRpm.providerRequestId, 'req-k3');

  // After 60ms (> 0.04s retryDelay), k1 must automatically recover even though fallback was 60_000ms
  await new Promise((r) => setTimeout(r, 60));
  const resRecovered = await callGeminiModel({
    prompt: 'test-retry-delay-expiry',
    modelName: 'gemini-3.8-flash',
    modelApiKey: 'k1',
    signal: new AbortController().signal,
    baseBackoffMs: 0,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'req-k1-after-retrydelay' },
      text: async () =>
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        }),
    }),
  });
  assert.equal(resRecovered.providerRequestId, 'req-k1-after-retrydelay');
});

test('parseModelApiKeys handles quoted/whitespace-separated lists and callGeminiModel round-robins across keys', async () => {
  assert.deepEqual(parseModelApiKeys('"k1, k2 ; k3\nk4"'), ['k1', 'k2', 'k3', 'k4']);
  assert.deepEqual(parseModelApiKeys("'only-one'"), ['only-one']);
  assert.deepEqual(parseModelApiKeys(' , ; '), []);

  resetKeyCooldowns();
  /** @type {string[]} */
  const usedOrder: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    await callGeminiModel({
      prompt: `rr-${i}`,
      modelName: 'gemini-3-flash-preview',
      modelApiKey: '"k1, k2 ; k3"',
      signal: new AbortController().signal,
      baseBackoffMs: 0,
      fetchImpl: async (_url, init) => {
        const key = /** @type {Record<string, string>} */ (init?.headers ?? {})['x-goog-api-key'];
        usedOrder.push(key);
        return {
          ok: true,
          status: 200,
          headers: { get: () => `req-${i}` },
          text: async () =>
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }],
              usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
            }),
        };
      },
    });
  }
  assert.deepEqual(usedOrder, ['k1', 'k2', 'k3', 'k1']);
});

test('resolveProxyUrl and proxyFetch honor NO_PROXY, forward HTTP requests, and issue CONNECT for HTTPS targets', async () => {
  const env = {
    HTTPS_PROXY: 'http://user:pass@127.0.0.1:8888',
    HTTP_PROXY: 'http://127.0.0.1:8888',
    NO_PROXY: 'localhost, .internal.local',
  };
  assert.equal(
    resolveProxyUrl('https://generativelanguage.googleapis.com/v1beta/models', env),
    'http://user:pass@127.0.0.1:8888',
  );
  assert.equal(resolveProxyUrl('https://localhost:3000/test', env), null);
  assert.equal(resolveProxyUrl('https://api.internal.local/v1', env), null);
  assert.equal(
    resolveProxyUrl('https://generativelanguage.googleapis.com', { ...env, NO_PROXY: '*' }),
    null,
  );

  /** @type {Array<{ method?: string, url?: string, proxyAuth?: string }>} */
  const seen: any[] = [];
  const proxyServer = http.createServer((req, res) => {
    seen.push({
      method: req.method,
      url: req.url,
      proxyAuth:
        typeof req.headers['proxy-authorization'] === 'string'
          ? req.headers['proxy-authorization']
          : undefined,
    });
    res.writeHead(200, { 'x-goog-request-id': 'proxy-http-ok' });
    res.end('{"ok":true}');
  });
  proxyServer.on('connect', (req, clientSocket) => {
    seen.push({
      method: 'CONNECT',
      url: req.url,
      proxyAuth:
        typeof req.headers['proxy-authorization'] === 'string'
          ? req.headers['proxy-authorization']
          : undefined,
    });
    clientSocket.write('HTTP/1.1 502 Tunnel Probe Rejected\r\n\r\n');
    clientSocket.end();
  });

  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', () => resolve(undefined)));
  try {
    const addr = proxyServer.address();
    assert.ok(addr && typeof addr !== 'string');
    const proxyUrl = `http://user:pass@127.0.0.1:${addr.port}`;

    const httpRes = await proxyFetch(
      'http://generativelanguage.googleapis.com/test',
      { method: 'POST', body: '{"hi":1}' },
      proxyUrl,
    );
    assert.equal(httpRes.status, 200);
    assert.equal(httpRes.headers?.get?.('x-goog-request-id'), 'proxy-http-ok');
    assert.equal(await httpRes.text(), '{"ok":true}');

    await assert.rejects(
      () => proxyFetch('https://generativelanguage.googleapis.com/v1beta/test', {}, proxyUrl),
      /Proxy CONNECT failed with HTTP 502/,
    );

    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(
      () =>
        proxyFetch(
          'https://generativelanguage.googleapis.com/v1beta/test',
          { signal: aborted.signal },
          proxyUrl,
        ),
      { name: 'AbortError' },
    );

    assert.equal(seen.length, 2);
    assert.equal(seen[0].method, 'POST');
    assert.equal(seen[0].url, 'http://generativelanguage.googleapis.com/test');
    assert.equal(seen[0].proxyAuth, `Basic ${Buffer.from('user:pass').toString('base64')}`);
    assert.equal(seen[1].method, 'CONNECT');
    assert.equal(seen[1].url, 'generativelanguage.googleapis.com:443');
    assert.equal(seen[1].proxyAuth, `Basic ${Buffer.from('user:pass').toString('base64')}`);
  } finally {
    await new Promise((resolve) => proxyServer.close(() => resolve(undefined)));
  }
});

test('callGeminiModel does not inflate transient backoff sleep after skipping daily-exhausted keys', async () => {
  resetKeyCooldowns();
  try {
    const keys = Array.from({ length: 10 }, (_, idx) => `k-pool-${idx}`).join(',');
    let active503Count = 0;

    /** @type {import('../../dist/checker/llm-client.js').FetchLike} */
    const fakeFetch = async (_url, init) => {
      const hdrs = /** @type {Record<string, string>} */ init?.headers || {};
      const apiKey = hdrs['x-goog-api-key'] || hdrs['X-Goog-Api-Key'] || '';
      if (apiKey !== 'k-pool-9') {
        return {
          ok: false,
          status: 429,
          text: async () =>
            JSON.stringify({
              error: {
                code: 429,
                message: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                details: [
                  { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3600s' },
                ],
              },
            }),
        };
      }

      active503Count += 1;
      if (active503Count === 1) {
        return { ok: false, status: 503, text: async () => 'transient overloaded' };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        results: [
                          { constraint: 'C2', verdict: 'pass', evidence: [], rationale: 'ok' },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
            responseId: 'recovered-after-skip',
          }),
      };
    };

    const started = Date.now();
    const res = await callGeminiModel({
      prompt: 'test',
      modelName: 'gemini-3-flash-preview',
      modelApiKey: keys,
      signal: AbortSignal.timeout(5000),
      fetchImpl: fakeFetch,
      baseBackoffMs: 25,
    });
    const elapsedMs = Date.now() - started;

    assert.equal(res.providerRequestId, 'recovered-after-skip');
    assert.equal(active503Count, 2);
    // Skipping 9 daily-exhausted keys must count as backoffStep=1 (~25ms), not attempt=9 (>=225ms).
    assert.ok(elapsedMs < 150, `Expected sleep for backoffStep=1 (<150ms), got ${elapsedMs}ms`);
  } finally {
    resetKeyCooldowns();
  }
});

test('callGeminiModel isolates daily cooldowns per model and fails over across fallbackModels', async () => {
  resetKeyCooldowns();
  try {
    /** @type {string[]} */
    const visitedModels: string[] = [];

    /** @type {import('../../dist/checker/llm-client.js').FetchLike} */
    const fakeFetch = async (url) => {
      const m = String(url).match(/\/models\/([^/:]+):generateContent/);
      const model = m ? decodeURIComponent(m[1]) : 'unknown';
      visitedModels.push(model);

      if (model === 'gemini-4-hydrogen') {
        return {
          ok: false,
          status: 429,
          text: async () =>
            JSON.stringify({
              error: {
                code: 429,
                message: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
              },
            }),
        };
      }
      if (model === 'gemini-3.8-flash') {
        return { ok: false, status: 429, text: async () => 'GenerateRequestsPerMinute' };
      }
      if (model === 'gemini-3.6-flash') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          results: [
                            { constraint: 'C2', verdict: 'pass', evidence: [], rationale: 'ok' },
                          ],
                        }),
                      },
                    ],
                  },
                },
              ],
              usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 },
              responseId: 'fallback-36-flash',
            }),
        };
      }
      throw new Error(`Unexpected model called: ${model}`);
    };

    const res1 = await callGeminiModel({
      prompt: 'test',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash'],
      modelApiKey: 'k-shared-1',
      signal: AbortSignal.timeout(5000),
      fetchImpl: fakeFetch,
      baseBackoffMs: 0,
    });
    assert.equal(res1.model, 'gemini-3.6-flash');
    assert.equal(res1.providerRequestId, 'fallback-36-flash');
    assert.deepEqual(visitedModels, ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash']);

    // Second call skips already-daily-exhausted primary immediately and hits fallback without touching gemini-4-hydrogen again
    const res2 = await callGeminiModel({
      prompt: 'test',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash', 'gemini-3.6-flash'],
      modelApiKey: 'k-shared-1',
      signal: AbortSignal.timeout(5000),
      fetchImpl: fakeFetch,
      baseBackoffMs: 0,
    });
    assert.equal(res2.model, 'gemini-3.6-flash');
    assert.deepEqual(visitedModels, [
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
    ]);
  } finally {
    resetKeyCooldowns();
  }
});

test('runDatasetChecker batches by problem at batchSize=4 while preserving G2 evidence, G5 stripping, and row order', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'leetkob-batch-cli-'));
  try {
    const outFile = join(tmpDir, 'preds.jsonl');
    const logFile = join(tmpDir, 'calls.jsonl');
    /** @type {number} */
    let batchTransportCalls = 0;

    const summary = await runDatasetChecker({
      dataDir: 'eval/custom-cases',
      outPath: outFile,
      callLogPath: logFile,
      modelOff: false,
      batchSize: 4,
      concurrency: 1,
      modelConfig: { modelApiKey: 'k-test', modelTimeoutMs: 5000 },
      llmTransport: async ({ prompt }) => {
        batchTransportCalls += 1;
        const matches = [
          ...prompt.matchAll(/<submission id="([^"]+)">\n([\s\S]*?)\n<\/submission>/g),
        ];
        assert.ok(matches.length >= 2 && matches.length <= 4, 'Expected batched problem prompt');

        const submissions = matches.map((m) => {
          const id = m[1];
          const firstNonEmptyLine = m[2]
            .split('\n')
            .map((l) => l.match(/^(\d+):\s+(.*)$/))
            .find((lm) => lm && lm[2].trim().length > 0);
          return {
            id,
            results: [
              {
                constraint: 'C2',
                verdict: id.endsWith('s03') || id.endsWith('s06') ? 'violation' : 'pass',
                deduction: 99,
                evidence:
                  id.endsWith('s03') || id.endsWith('s06')
                    ? [
                        {
                          line: Number(firstNonEmptyLine?.[1] ?? 1),
                          text: firstNonEmptyLine?.[2] ?? '#include <iostream>',
                        },
                      ]
                    : [],
                rationale: 'batched offline check',
              },
            ],
          };
        });

        return {
          rawText: JSON.stringify({ submissions }),
          providerRequestId: `batch-req-${batchTransportCalls}`,
          model: 'gemini-4-hydrogen',
          inputTokens: 300,
          outputTokens: 60,
        };
      },
    });

    // eval/custom-cases has 12 solutions across 3 problems (3 + 6 + 3) -> chunks of [3, 4, 2, 3] = 4 batched calls
    assert.equal(batchTransportCalls, 4);
    assert.equal(summary.solutionsCount, 12);
    assert.equal(summary.predictionsCount, 24);
    assert.equal(summary.callLogsCount, 4);

    const predRows = readFileSync(outFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.equal(predRows.length, 24);
    const s03C2 = predRows.find((r) => r.solution === 'binary-search/s03' && r.constraint === 'C2');
    assert.equal(s03C2?.verdict, 'violation');
    assert.equal(s03C2?.evidence?.length, 1);
    assert.equal(s03C2?.deduction, undefined);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('checkProblemBatchConstraints falls back cleanly to isolated single calls when batch output fails G1 or G2', async () => {
  const constraints = [
    { id: 'C1', text: 'Do not use `std::sort` from `<algorithm>`.' },
    { id: 'C2', text: 'Implement O(n log n) merge sort.' },
  ];
  const submissions = [
    { id: 'sub-good', code: '#include <iostream>\nint main() { return 0; }\n' },
    { id: 'sub-tricky', code: '#include <iostream>\nint solve() { return 1; }\n' },
  ];

  let callCount = 0;
  const resultsBySub = await checkProblemBatchConstraints({
    statement: 'Sort numbers.',
    constraints,
    submissions,
    modelOff: false,
    modelConfig: { modelApiKey: 'k-test', modelTimeoutMs: 5000 },
    llmTransport: async ({ prompt }) => {
      callCount += 1;
      if (prompt.includes('<submissions>')) {
        // Return valid verdict for sub-good, but hallucinated G2 line for sub-tricky
        return {
          rawText: JSON.stringify({
            submissions: [
              {
                id: 'sub-good',
                results: [{ constraint: 'C2', verdict: 'pass', evidence: [], rationale: 'ok' }],
              },
              {
                id: 'sub-tricky',
                results: [
                  {
                    constraint: 'C2',
                    verdict: 'violation',
                    evidence: [{ line: 2, text: 'THIS_LINE_DOES_NOT_EXIST();' }],
                    rationale: 'bad citation',
                  },
                ],
              },
            ],
          }),
          providerRequestId: 'batch-partial-bad',
          model: 'gemini-4-hydrogen',
          inputTokens: 100,
          outputTokens: 20,
        };
      }

      // Fallback single call runs ONLY for sub-tricky and recovers valid G2 line
      assert.ok(
        prompt.includes('int solve()'),
        'Single fallback must target only failed submission',
      );
      return {
        rawText: JSON.stringify({
          results: [
            {
              constraint: 'C2',
              verdict: 'violation',
              evidence: [{ line: 2, text: 'int solve() { return 1; }' }],
              rationale: 'recovered singly',
            },
          ],
        }),
        providerRequestId: 'single-recovered',
        model: 'gemini-4-hydrogen',
        inputTokens: 50,
        outputTokens: 10,
      };
    },
  });

  // 1 batched call + 1 single fallback call (sub-good was NOT re-called!)
  assert.equal(callCount, 2);
  assert.equal(
    resultsBySub.get('sub-good')?.find((r) => r.constraintCode === 'C2')?.verdict,
    'pass',
  );
  const trickyC2 = resultsBySub.get('sub-tricky')?.find((r) => r.constraintCode === 'C2');
  assert.equal(trickyC2?.verdict, 'violation');
  assert.deepEqual(trickyC2?.evidence, [{ line: 2, text: 'int solve() { return 1; }' }]);
});

test('callGeminiModel fails over on transient socket errors and caches 503 overload cooldown across calls', async () => {
  resetKeyCooldowns();
  try {
    /** @type {string[]} */
    const visited: string[] = [];
    /** @type {import('../../dist/checker/llm-client.js').FetchLike} */
    const fakeFetch = async (url) => {
      const m = String(url).match(/\/models\/([^/:]+):generateContent/);
      const model = m ? decodeURIComponent(m[1]) : 'unknown';
      visited.push(model);

      if (model === 'gemini-4-hydrogen') {
        throw new Error('socket hang up');
      }
      if (model === 'gemini-3.8-flash') {
        return { ok: false, status: 503, text: async () => 'overloaded' };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        results: [
                          { constraint: 'C2', verdict: 'pass', evidence: [], rationale: 'ok' },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
            responseId: 'recovered-net',
          }),
      };
    };

    const res1 = await callGeminiModel({
      prompt: 'test',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash', 'gemini-3.6-flash'],
      modelApiKey: 'k-net-1',
      signal: AbortSignal.timeout(5000),
      fetchImpl: fakeFetch,
      baseBackoffMs: 0,
    });
    assert.equal(res1.model, 'gemini-3.6-flash');

    const res2 = await callGeminiModel({
      prompt: 'test',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash', 'gemini-3.6-flash'],
      modelApiKey: 'k-net-1',
      signal: AbortSignal.timeout(5000),
      fetchImpl: fakeFetch,
      baseBackoffMs: 0,
    });
    assert.equal(res2.model, 'gemini-3.6-flash');
    // On second call, gemini-3.8-flash was skipped immediately thanks to 503 cooldown
    assert.deepEqual(visited, [
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
    ]);
  } finally {
    resetKeyCooldowns();
  }
});

test('callGeminiModel bounds per-attempt timeout to fail over hung models and respects outer abort', async () => {
  resetKeyCooldowns();
  try {
    /** @type {string[]} */
    const visited: string[] = [];
    const fetchHungPrimary = async (/** @type {string} */ url, /** @type {any} */ options) => {
      const m = url.match(/models\/([^:]+):generateContent/);
      const model = m ? m[1] : 'unknown';
      visited.push(model);
      if (model === 'gemini-4-hydrogen') {
        return await new Promise((_, reject) => {
          if (options.signal.aborted) {
            reject(options.signal.reason);
            return;
          }
          options.signal.addEventListener(
            'abort',
            () => reject(options.signal.reason || new Error('Aborted')),
            { once: true },
          );
        });
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '[]' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
          }),
      };
    };

    const r1 = await callGeminiModel({
      prompt: 'hi',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash'],
      modelApiKey: 'key1',
      signal: new AbortController().signal,
      attemptTimeoutMs: 30,
      fetchImpl: fetchHungPrimary as any,
    });
    assert.equal(r1.model, 'gemini-3.8-flash');

    const r2 = await callGeminiModel({
      prompt: 'hi',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash'],
      modelApiKey: 'key1',
      signal: new AbortController().signal,
      attemptTimeoutMs: 30,
      fetchImpl: fetchHungPrimary as any,
    });
    assert.equal(r2.model, 'gemini-3.8-flash');
    assert.deepEqual(visited, ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.8-flash']);

    // Outer G3 abort must still propagate immediately without trying fallback models
    resetKeyCooldowns();
    /** @type {string[]} */
    const outerAbortVisited: string[] = [];
    const outerController = new AbortController();
    const outerTimer = setTimeout(() => {
      outerController.abort(Object.assign(new Error('Outer timeout'), { name: 'TimeoutError' }));
    }, 30);
    try {
      await assert.rejects(
        () =>
          callGeminiModel({
            prompt: 'hi',
            modelName: 'gemini-4-hydrogen',
            fallbackModels: ['gemini-3.8-flash'],
            modelApiKey: 'key1',
            signal: outerController.signal,
            attemptTimeoutMs: 5000,
            fetchImpl: (async (url: string | URL, options: any) => {
              const m = String(url).match(/models\/([^:]+):generateContent/);
              outerAbortVisited.push(m ? m[1] : 'unknown');
              return await new Promise((_, reject) => {
                options.signal.addEventListener(
                  'abort',
                  () => reject(options.signal.reason || new Error('Aborted')),
                  { once: true },
                );
              });
            }) as any,
          }),
        (err) => err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'),
      );
    } finally {
      clearTimeout(outerTimer);
    }
    assert.deepEqual(outerAbortVisited, ['gemini-4-hydrogen']);
  } finally {
    resetKeyCooldowns();
  }
});

test('callGeminiModel quarantines 402/403 keys globally and rotates to healthy keys on active model', async () => {
  resetKeyCooldowns();
  try {
    /** @type {Array<{ model: string, key: string }>} */
    const seen: any[] = [];
    const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ options) => {
      const m = url.match(/models\/([^:]+):generateContent/);
      const model = m ? m[1] : 'unknown';
      const key = options.headers['x-goog-api-key'];
      seen.push({ model, key });
      if (key === 'dead_402') {
        return {
          ok: false,
          status: 402,
          headers: { get: () => null },
          text: async () => JSON.stringify({ error: { code: 402, message: 'credits depleted' } }),
        };
      }
      if (key === 'dead_403') {
        return {
          ok: false,
          status: 403,
          headers: { get: () => null },
          text: async () => JSON.stringify({ error: { code: 403, message: 'key disabled' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '[]' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
          }),
      };
    };

    const r1 = await callGeminiModel({
      prompt: 'hi',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash'],
      modelApiKey: 'dead_402,dead_403,healthy_key',
      signal: new AbortController().signal,
      fetchImpl: /** @type {any} */ fetchImpl,
    });
    assert.equal(r1.model, 'gemini-4-hydrogen');

    // Second call (even on fallback model) must never waste requests on quarantined 402/403 keys
    const r2 = await callGeminiModel({
      prompt: 'hi',
      modelName: 'gemini-3.8-flash',
      fallbackModels: [],
      modelApiKey: 'dead_402,dead_403,healthy_key',
      signal: new AbortController().signal,
      fetchImpl: /** @type {any} */ fetchImpl,
    });
    assert.equal(r2.model, 'gemini-3.8-flash');
    assert.deepEqual(seen, [
      { model: 'gemini-4-hydrogen', key: 'dead_402' },
      { model: 'gemini-4-hydrogen', key: 'dead_403' },
      { model: 'gemini-4-hydrogen', key: 'healthy_key' },
      { model: 'gemini-3.8-flash', key: 'healthy_key' },
    ]);
  } finally {
    resetKeyCooldowns();
  }
});

test('callGeminiModel caps rapid 429 probes per model and recovers on pass 2 after burst cooldown', async () => {
  resetKeyCooldowns();
  try {
    let callCount = 0;
    /** @type {string[]} */
    const modelsVisited: string[] = [];
    const fetchImpl = async (/** @type {string} */ url) => {
      callCount += 1;
      const m = url.match(/models\/([^:]+):generateContent/);
      modelsVisited.push(m ? m[1] : 'unknown');
      if (callCount <= 12) {
        return {
          ok: false,
          status: 429,
          headers: { get: () => null },
          text: async () =>
            JSON.stringify({
              error: {
                code: 429,
                message: 'Resource has been exhausted (e.g. check quota).',
                status: 'RESOURCE_EXHAUSTED',
              },
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '[]' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
          }),
      };
    };

    const res = await callGeminiModel({
      prompt: 'hi',
      modelName: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash'],
      modelApiKey: 'k1,k2,k3,k4,k5,k6,k7,k8',
      baseBackoffMs: 0,
      outerRetryDelayMs: 15,
      signal: new AbortController().signal,
      fetchImpl: /** @type {any} */ fetchImpl,
    });
    assert.equal(res.model, 'gemini-4-hydrogen');
    assert.equal(callCount, 13);
    assert.equal(
      modelsVisited.slice(0, 6).every((m) => m === 'gemini-4-hydrogen'),
      true,
    );
    assert.equal(
      modelsVisited.slice(6, 12).every((m) => m === 'gemini-3.8-flash'),
      true,
    );
    assert.equal(modelsVisited[12], 'gemini-4-hydrogen');
  } finally {
    resetKeyCooldowns();
  }
});

test('callGeminiModel fails over from gemini-helium to gemini-4-hydrogen on 404 and caches 404 cooldown', async () => {
  resetKeyCooldowns();
  try {
    const visited: string[] = [];
    const fetchImpl = async (url: string | URL) => {
      const m = String(url).match(/models\/([^:]+):generateContent/);
      const model = m ? m[1] : 'unknown';
      visited.push(model);
      if (model === 'gemini-helium') {
        return {
          ok: false,
          status: 404,
          headers: { get: () => null },
          text: async () => JSON.stringify({ error: { code: 404, message: 'model not found' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4 },
            responseId: 'helium-404-fallback',
          }),
      };
    };

    const r1 = await callGeminiModel({
      prompt: 'hi',
      modelName: 'gemini-helium',
      fallbackModels: ['gemini-4-hydrogen'],
      modelApiKey: 'k-helium-1',
      baseBackoffMs: 0,
      signal: AbortSignal.timeout(5000),
      fetchImpl: fetchImpl as any,
    });
    assert.equal(r1.model, 'gemini-4-hydrogen');

    const r2 = await callGeminiModel({
      prompt: 'hi again',
      modelName: 'gemini-helium',
      fallbackModels: ['gemini-4-hydrogen'],
      modelApiKey: 'k-helium-1',
      baseBackoffMs: 0,
      signal: AbortSignal.timeout(5000),
      fetchImpl: fetchImpl as any,
    });
    assert.equal(r2.model, 'gemini-4-hydrogen');
    assert.deepEqual(visited, ['gemini-helium', 'gemini-4-hydrogen', 'gemini-4-hydrogen']);
  } finally {
    resetKeyCooldowns();
  }
});
