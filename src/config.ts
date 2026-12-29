// Centralized environment configuration loaded and validated once at startup.
// Never default a secret to a live value, and never pass secrets to the sandbox.

export const DEFAULT_MODEL_NAME = 'gemini-helium';
export const DEFAULT_MODEL_FALLBACK_NAMES = Object.freeze([
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
]);

export interface SandboxConfig {
  readonly image: string;
  readonly compilerCmd: string;
  readonly compileTimeoutMs: number;
  readonly cpuTimeLimitSec: number;
  readonly wallTimeLimitSec: number;
  readonly memoryLimitMb: number;
  readonly pidsLimit: number;
  readonly outputLimitBytes: number;
  readonly maxCodeBytes: number;
}

export interface AppConfig {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly port: number;
  readonly databaseUrl: string;
  readonly sessionSecret: string;
  readonly appCommit: string;
  readonly opsReadonlyToken: string;
  readonly workerConcurrency: number;
  readonly modelProvider: string;
  readonly modelName: string;
  readonly modelFallbackNames: readonly string[];
  readonly modelApiKey: string;
  readonly modelMaxCostUsdPerLab: number;
  readonly modelTimeoutMs: number;
  readonly sandbox: SandboxConfig;
}

function parseFallbackList(raw: string): string[] {
  return String(raw || '')
    .trim()
    .replace(/^(['"])([\s\S]*)\1$/, '$2')
    .split(/[,;\s]+/)
    .map((m) => m.trim().replace(/^(['"])(.*)\1$/, '$2'))
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    throw new Error(`Invalid NODE_ENV: ${nodeEnv}`);
  }

  const port = Number(env.PORT || 3007);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }

  const workerConcurrency = Number(env.WORKER_CONCURRENCY || 4);
  if (!Number.isInteger(workerConcurrency) || workerConcurrency < 1 || workerConcurrency > 16) {
    throw new Error(`Invalid WORKER_CONCURRENCY: ${env.WORKER_CONCURRENCY}`);
  }

  const modelMaxCostUsdPerLab = Number(env.MODEL_MAX_COST_USD_PER_LAB || 0.5);
  if (
    !Number.isFinite(modelMaxCostUsdPerLab) ||
    modelMaxCostUsdPerLab <= 0 ||
    modelMaxCostUsdPerLab > 5
  ) {
    throw new Error(`Invalid MODEL_MAX_COST_USD_PER_LAB: ${env.MODEL_MAX_COST_USD_PER_LAB}`);
  }

  const sandboxMemoryLimitMb = Number(env.SANDBOX_MEMORY_LIMIT_MB || 256);
  if (
    !Number.isInteger(sandboxMemoryLimitMb) ||
    sandboxMemoryLimitMb < 64 ||
    sandboxMemoryLimitMb > 512
  ) {
    throw new Error(
      `Invalid SANDBOX_MEMORY_LIMIT_MB (FAQ-05 requires 64..512): ${env.SANDBOX_MEMORY_LIMIT_MB}`,
    );
  }

  const sandboxPidsLimit = Number(env.SANDBOX_PIDS_LIMIT || 16);
  if (!Number.isInteger(sandboxPidsLimit) || sandboxPidsLimit < 1 || sandboxPidsLimit > 64) {
    throw new Error(`Invalid SANDBOX_PIDS_LIMIT: ${env.SANDBOX_PIDS_LIMIT}`);
  }

  const modelApiKey = env.MODEL_API_KEY || '';
  const sessionSecret = env.SESSION_SECRET || '';

  if (nodeEnv === 'production' && (!modelApiKey || !sessionSecret)) {
    throw new Error('MODEL_API_KEY and SESSION_SECRET are required when NODE_ENV=production');
  }

  const hasCustomFallbacks = env.MODEL_FALLBACK_MODELS !== undefined;
  const modelFallbackNames = hasCustomFallbacks
    ? Object.freeze(parseFallbackList(env.MODEL_FALLBACK_MODELS ?? ''))
    : DEFAULT_MODEL_FALLBACK_NAMES;

  return Object.freeze({
    nodeEnv,
    port,
    databaseUrl: env.DATABASE_URL || ':memory:',
    sessionSecret,
    appCommit: (env.APP_COMMIT || 'dev').trim(),
    opsReadonlyToken: (env.OPS_READONLY_TOKEN || '').trim(),
    workerConcurrency,
    modelProvider: env.MODEL_PROVIDER || 'gemini',
    modelName: env.MODEL_NAME || DEFAULT_MODEL_NAME,
    modelFallbackNames,
    modelApiKey,
    modelMaxCostUsdPerLab,
    modelTimeoutMs: Number(env.MODEL_TIMEOUT_MS || 60000),
    sandbox: Object.freeze({
      image: env.SANDBOX_IMAGE || 'gcc:13.3-bookworm',
      compilerCmd: env.SANDBOX_COMPILER_CMD || 'g++ -std=c++17 -O2',
      compileTimeoutMs: Number(env.SANDBOX_COMPILE_TIMEOUT_MS || 10000),
      cpuTimeLimitSec: Number(env.SANDBOX_CPU_TIME_LIMIT_SEC || 1),
      wallTimeLimitSec: Number(env.SANDBOX_WALL_TIME_LIMIT_SEC || 3),
      memoryLimitMb: sandboxMemoryLimitMb,
      pidsLimit: sandboxPidsLimit,
      outputLimitBytes: Number(env.SANDBOX_OUTPUT_LIMIT_BYTES || 1048576),
      maxCodeBytes: Number(env.SANDBOX_MAX_CODE_BYTES || 65536),
    }),
  });
}

/**
 * Returns the minimal sanitized environment passed to the C++ judge sandbox.
 * Brief §5 & Session 6: The sandbox must receive NO secrets (MODEL_API_KEY,
 * SESSION_SECRET, DATABASE_URL, etc. are never inherited from the worker).
 */
export function getSandboxEnv(): Readonly<Record<string, string>> {
  return Object.freeze({
    PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    LANG: 'C.UTF-8',
    HOME: '/tmp',
  });
}

export const config = loadConfig();
