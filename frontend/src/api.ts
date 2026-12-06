import type {
  ClassRosterResponse,
  ClassSummary,
  LoginResponse,
  ProblemDetail,
  UserRole,
  VersionInfo,
} from './types';

const AUTH_STORAGE_KEY = 'leetkob_auth_token';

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

const BAN_LINE_RE = /^(?:do\s+not|don't|never|forbid|ban|no)\s+use\b/i;

export function isBanListRuleText(ruleText: string): boolean {
  const cleaned = String(ruleText ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!cleaned) return false;
  const firstClause = cleaned.split(/\n/)[0].trim();
  return BAN_LINE_RE.test(firstClause) || /\bban(?:ned)?\b|\bforbid(?:den)?\b/i.test(firstClause);
}
