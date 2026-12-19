import type {
  AppealSummary,
  ClassRosterResponse,
  ClassSummary,
  LoginResponse,
  OpsLogEntry,
  OpsMetricsResponse,
  OpsTraceResponse,
  ProblemDetail,
  SubmissionDiffResponse,
  SubmissionEventPayload,
  UserRole,
  VersionInfo,
} from './types';

const AUTH_STORAGE_KEY = 'leetkob_auth_token';
const OPS_TOKEN_STORAGE_KEY = 'leetkob_ops_readonly_token';

export function getStoredOpsToken(): string {
  try {
    return window.sessionStorage.getItem(OPS_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredOpsToken(token: string): void {
  try {
    if (token) {
      window.sessionStorage.setItem(OPS_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(OPS_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction errors.
  }
}

export function getStoredToken(): string {
  try {
    return window.localStorage.getItem(AUTH_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token) {
      window.localStorage.setItem(AUTH_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction errors.
  }
}

export function clearStoredToken(): void {
  setStoredToken('');
}

export class ApiError extends Error {
  status: number;
  problem: ProblemDetail | null;

  constructor(message: string, status: number, problem: ProblemDetail | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

export async function apiFetch<T>(
  token: string,
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let parsed: unknown = undefined;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }

  if (!res.ok) {
    const prob = (parsed && typeof parsed === 'object' ? parsed : null) as ProblemDetail | null;
    const message = prob?.detail || prob?.title || `Request failed with HTTP ${res.status}`;
    throw new ApiError(message, res.status, prob);
  }

  return parsed as T;
}

export async function login(identifier: string, password: string): Promise<LoginResponse> {
  return apiFetch<LoginResponse>('', 'POST', '/api/auth/login', { identifier, password });
}

export async function logout(token: string): Promise<void> {
  if (!token) return;
  try {
    await apiFetch<{ ok: boolean }>(token, 'POST', '/api/auth/logout');
  } catch {
    // Clearing local session even if server session already expired.
  }
}

export async function fetchVersion(): Promise<VersionInfo> {
  return apiFetch<VersionInfo>('', 'GET', '/api/version');
}

export async function fetchClasses(token: string): Promise<{ classes: ClassSummary[] }> {
  return apiFetch<{ classes: ClassSummary[] }>(token, 'GET', '/api/classes');
}

export async function createClass(
  token: string,
  payload: { code: string; title: string; inviteCode?: string },
): Promise<ClassSummary> {
  return apiFetch<ClassSummary>(token, 'POST', '/api/classes', payload);
}

export async function fetchClassMembers(
  token: string,
  classId: number,
): Promise<ClassRosterResponse> {
  return apiFetch<ClassRosterResponse>(token, 'GET', `/api/classes/${classId}/members`);
}

export async function addClassMember(
  token: string,
  classId: number,
  payload: {
    username?: string;
    email?: string;
    role: Exclude<UserRole, 'admin'>;
    password?: string;
  },
): Promise<{ classId: number; memberRole: string }> {
  return apiFetch<{ classId: number; memberRole: string }>(
    token,
    'POST',
    `/api/classes/${classId}/members`,
    payload,
  );
}

export async function createAppeal(
  token: string,
  submissionId: number,
  reason: string,
): Promise<AppealSummary> {
  return apiFetch<AppealSummary>(token, 'POST', `/api/submissions/${submissionId}/appeals`, {
    reason,
  });
}

export async function fetchLabAppeals(
  token: string,
  labId: number,
): Promise<{ labId: number; appeals: AppealSummary[] }> {
  return apiFetch<{ labId: number; appeals: AppealSummary[] }>(
    token,
    'GET',
    `/api/labs/${labId}/appeals`,
  );
}

export async function decideAppeal(
  token: string,
  appealId: number,
  payload: { decision: 'uphold' | 'dismiss'; reason: string; newMark?: number },
): Promise<{ id: number; status: string; mark: number }> {
  return apiFetch<{ id: number; status: string; mark: number }>(
    token,
    'POST',
    `/api/appeals/${appealId}/decision`,
    payload,
  );
}

export async function adjustSubmissionMark(
  token: string,
  submissionId: number,
  payload: { mark: number; reason: string },
): Promise<{ submissionId: number; oldMark: number; mark: number; reason: string }> {
  return apiFetch<{ submissionId: number; oldMark: number; mark: number; reason: string }>(
    token,
    'POST',
    `/api/submissions/${submissionId}/adjust-mark`,
    payload,
  );
}

export async function fetchSubmissionDiff(
  token: string,
  submissionId: number,
): Promise<SubmissionDiffResponse> {
  return apiFetch<SubmissionDiffResponse>(token, 'GET', `/api/submissions/${submissionId}/diff`);
}

export async function fetchOpsMetrics(token: string): Promise<OpsMetricsResponse> {
  return apiFetch<OpsMetricsResponse>(token, 'GET', '/api/ops/metrics');
}

export async function fetchOpsLogs(
  token: string,
  params: { limit?: number; level?: string; traceId?: string; submissionId?: string } = {},
): Promise<{ logs: OpsLogEntry[] }> {
  const qs = new URLSearchParams();
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.level) qs.set('level', params.level);
  if (params.traceId) qs.set('traceId', params.traceId);
  if (params.submissionId) qs.set('submissionId', params.submissionId);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<{ logs: OpsLogEntry[] }>(token, 'GET', `/api/ops/logs${suffix}`);
}

export async function fetchOpsTrace(token: string, traceId: string): Promise<OpsTraceResponse> {
  return apiFetch<OpsTraceResponse>(token, 'GET', `/api/ops/traces/${encodeURIComponent(traceId)}`);
}

export async function fetchOpsSubmissionTrace(
  token: string,
  submissionId: number,
): Promise<OpsTraceResponse> {
  return apiFetch<OpsTraceResponse>(token, 'GET', `/api/ops/submissions/${submissionId}/trace`);
}

export function streamSubmissionEvents(
  token: string,
  submissionId: number,
  handlers: {
    onStatus: (payload: SubmissionEventPayload) => void;
    onDone: (payload: SubmissionEventPayload) => void;
    onError: () => void;
  },
): () => void {
  const controller = new AbortController();

  void (async () => {
    try {
      const res = await fetch(`/api/submissions/${submissionId}/events`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'text/event-stream',
        },
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        handlers.onError();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let receivedDone = false;

      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const frame = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const rawLine of frame.split('\n')) {
            const line = rawLine.replace(/\r$/, '');
            if (line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length > 0) {
            try {
              const payload = JSON.parse(dataLines.join('\n')) as SubmissionEventPayload;
              if (eventName === 'done') {
                receivedDone = true;
                handlers.onDone(payload);
                controller.abort();
                return;
              }
              if (eventName === 'timeout') {
                handlers.onError();
                controller.abort();
                return;
              }
              if (eventName === 'status') {
                handlers.onStatus(payload);
              }
            } catch {
              // Ignore malformed SSE JSON payload.
            }
          }
          splitIdx = buffer.indexOf('\n\n');
        }
      }

      if (!receivedDone && !controller.signal.aborted) {
        handlers.onError();
      }
    } catch {
      if (!controller.signal.aborted) {
        handlers.onError();
      }
    }
  })();

  return () => controller.abort();
}

const BAN_LINE_RE = /^(?:do\s+not|don't|never|forbid|ban|no)\s+use\b/i;

export function isBanListRuleText(ruleText: string): boolean {
  const cleaned = String(ruleText ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!cleaned) return false;
  const firstClause = cleaned.split(/\n/)[0].trim();
  return BAN_LINE_RE.test(firstClause) || /\bban(?:ned)?\b|\bforbid(?:den)?\b/i.test(firstClause);
}
