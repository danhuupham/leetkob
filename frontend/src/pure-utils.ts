/* Pure, DOM-free frontend utilities (shared by browser UI and Node unit tests) */

export interface SubmissionForExport {
  id: number;
  student: string;
  judgeStatus: 'queued' | 'running' | 'done';
  testVerdict: string;
  manualMark?: number | null;
  submittedAt: string;
  verdicts: Array<{
    constraintCode: string;
    deduction: number | null;
    taDecision: 'pass' | 'violation' | null;
  }>;
}

/* ── Date & Time Helpers ── */

export function parseUtcMs(ts: string | null | undefined): number {
  if (!ts) return Number.NaN;
  const trimmed = ts.trim();
  if (!trimmed) return Number.NaN;
  if (trimmed.includes('T')) {
    return Date.parse(
      trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed) ? trimmed : `${trimmed}Z`,
    );
  }
  return Date.parse(`${trimmed.replace(' ', 'T')}Z`);
}

export function formatUtcFromDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

export function utcToLocalDatetimeInput(utcStr: string): string {
  const ms = parseUtcMs(utcStr);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function localDatetimeInputToUtc(localValue: string): string | null {
  if (!localValue) return null;
  const ms = Date.parse(localValue);
  if (!Number.isFinite(ms)) return null;
  return formatUtcFromDate(new Date(ms));
}

export function formatRelativeTime(ts: string | null | undefined): string {
  const ms = parseUtcMs(ts);
  if (!Number.isFinite(ms)) return ts ?? '';
  const diffSec = Math.round((Date.now() - ms) / 1000);
  if (Math.abs(diffSec) < 45) return 'just now';
  const absSec = Math.abs(diffSec);
  const suffix = diffSec >= 0 ? 'ago' : 'from now';
  if (absSec < 3600) return `${Math.round(absSec / 60)}m ${suffix}`;
  if (absSec < 86_400) return `${Math.round(absSec / 3600)}h ${suffix}`;
  if (absSec < 86_400 * 30) return `${Math.round(absSec / 86_400)}d ${suffix}`;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDeadlineCountdown(deadlineAt: string, deadlinePassed?: boolean): string {
  const ms = parseUtcMs(deadlineAt);
  if (!Number.isFinite(ms)) return deadlinePassed ? 'Closed' : 'Open';
  const diffMs = ms - Date.now();
  if (deadlinePassed || diffMs <= 0) {
    const agoDays = Math.floor(Math.abs(diffMs) / 86_400_000);
    if (agoDays > 365) return 'Closed';
    if (agoDays >= 1) return `Closed ${agoDays}d ago`;
    const agoHours = Math.max(1, Math.floor(Math.abs(diffMs) / 3_600_000));
    return `Closed ${agoHours}h ago`;
  }
  const days = Math.floor(diffMs / 86_400_000);
  if (days > 365) return 'Open window';
  if (days >= 1) {
    const hrs = Math.floor((diffMs % 86_400_000) / 3_600_000);
    return hrs > 0 ? `Due in ${days}d ${hrs}h` : `Due in ${days}d`;
  }
  const hrs = Math.floor(diffMs / 3_600_000);
  const mins = Math.max(1, Math.floor((diffMs % 3_600_000) / 60_000));
  return hrs > 0 ? `Due in ${hrs}h ${mins}m` : `Due in ${mins}m`;
}

export function getAppealWindowInfo(publishedAt: string | null): {
  open: boolean;
  label: string;
} | null {
  if (!publishedAt) return null;
  const pubMs = parseUtcMs(publishedAt);
  if (!Number.isFinite(pubMs)) return null;
  const closesAt = pubMs + 7 * 86_400_000;
  const remaining = closesAt - Date.now();
  if (remaining <= 0) {
    return { open: false, label: '7-day appeal window closed' };
  }
  const days = Math.floor(remaining / 86_400_000);
  const hours = Math.floor((remaining % 86_400_000) / 3_600_000);
  return {
    open: true,
    label:
      days > 0
        ? `${days}d ${hours}h left in 7-day appeal window`
        : `${Math.max(1, hours)}h left in 7-day appeal window`,
  };
}

/* ── Verdict, Guardrail & Hard-Rule Classification Helpers ── */

export function isBanListRuleText(ruleText: string): boolean {
  if (typeof ruleText !== 'string' || !/^\s*Do not (?:use|call)\b/i.test(ruleText)) {
    return false;
  }
  const re = /`([^`]+)`/g;
  let m = re.exec(ruleText);
  while (m !== null) {
    if (m[1].trim().length > 0) return true;
    m = re.exec(ruleText);
  }
  return false;
}

export function describeTestVerdict(verdict: string): string {
  switch (verdict.toUpperCase()) {
    case 'AC':
      return 'Accepted — all hidden tests passed';
    case 'WA':
      return 'Wrong Answer — output did not match expected';
    case 'TLE':
      return 'Time Limit Exceeded';
    case 'MLE':
      return 'Memory Limit Exceeded';
    case 'RE':
      return 'Runtime Error';
    case 'CE':
      return 'Compilation Error';
    case 'PENDING':
      return 'Waiting for sandbox execution';
    default:
      return verdict;
  }
}

export function describeUnsureReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  const normalized = reason.trim().toLowerCase();
  switch (normalized) {
    case 'model-off':
      return 'Offline checker mode (MODEL_OFF) — routed to TA review';
    case 'schema-invalid':
      return 'G1 Schema Guardrail — model returned invalid structured output';
    case 'evidence-mismatch':
      return 'G2 Evidence Guardrail — model cited unverified or empty code lines';
    case 'model-timeout':
      return 'G3 Timeout Guardrail — model exceeded response timeout';
    case 'cost-cap-exceeded':
      return 'G4 Cost Cap — lab AI spend limit reached, routed to TA';
    case 'model-unsure':
      return 'AI model marked uncertain — routed to TA review';
    default:
      return reason;
  }
}

/* ── C++17 Lightweight Syntax Tokenizer (Zero Dependencies, 100% XSS-Safe) ── */

export type CppTokenKind =
  'plain' | 'keyword' | 'type' | 'preproc' | 'string' | 'number' | 'comment' | 'std';

export interface CppToken {
  kind: CppTokenKind;
  text: string;
}

const CPP_KEYWORDS = new Set([
  'alignas',
  'alignof',
  'and',
  'asm',
  'auto',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'constexpr',
  'const_cast',
  'continue',
  'decltype',
  'default',
  'delete',
  'do',
  'dynamic_cast',
  'else',
  'enum',
  'explicit',
  'export',
  'extern',
  'false',
  'final',
  'for',
  'friend',
  'goto',
  'if',
  'inline',
  'mutable',
  'namespace',
  'new',
  'noexcept',
  'nullptr',
  'operator',
  'override',
  'private',
  'protected',
  'public',
  'register',
  'reinterpret_cast',
  'return',
  'sizeof',
  'static',
  'static_assert',
  'static_cast',
  'struct',
  'switch',
  'template',
  'this',
  'throw',
  'true',
  'try',
  'typedef',
  'typeid',
  'typename',
  'union',
  'using',
  'virtual',
  'volatile',
  'while',
]);

const CPP_TYPES = new Set([
  'bool',
  'char',
  'char16_t',
  'char32_t',
  'double',
  'float',
  'int',
  'int8_t',
  'int16_t',
  'int32_t',
  'int64_t',
  'long',
  'ptrdiff_t',
  'short',
  'signed',
  'size_t',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'uint64_t',
  'unsigned',
  'void',
  'wchar_t',
  'string',
  'vector',
  'array',
  'map',
  'unordered_map',
  'set',
  'unordered_set',
  'pair',
  'tuple',
  'queue',
  'stack',
  'deque',
  'priority_queue',
  'istream',
  'ostream',
]);

export function tokenizeCppLines(source: string): CppToken[][] {
  const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const result: CppToken[][] = [];
  let inBlockComment = false;

  for (const line of rawLines) {
    const tokens: CppToken[] = [];
    let i = 0;
    const len = line.length;

    const push = (kind: CppTokenKind, text: string) => {
      if (!text) return;
      const last = tokens[tokens.length - 1];
      if (last && last.kind === kind) {
        last.text += text;
      } else {
        tokens.push({ kind, text });
      }
    };

    if (!inBlockComment && /^\s*#/.test(line)) {
      const commentIdx = line.indexOf('//');
      if (commentIdx !== -1) {
        push('preproc', line.slice(0, commentIdx));
        push('comment', line.slice(commentIdx));
      } else {
        push('preproc', line);
      }
      result.push(tokens);
      continue;
    }

    while (i < len) {
      if (inBlockComment) {
        const end = line.indexOf('*/', i);
        if (end === -1) {
          push('comment', line.slice(i));
          i = len;
        } else {
          push('comment', line.slice(i, end + 2));
          i = end + 2;
          inBlockComment = false;
        }
        continue;
      }

      const ch = line[i];
      const next = line[i + 1];

      if (ch === '/' && next === '/') {
        push('comment', line.slice(i));
        break;
      }

      if (ch === '/' && next === '*') {
        inBlockComment = true;
        const end = line.indexOf('*/', i + 2);
        if (end === -1) {
          push('comment', line.slice(i));
          break;
        }
        push('comment', line.slice(i, end + 2));
        i = end + 2;
        inBlockComment = false;
        continue;
      }

      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < len) {
          if (line[j] === '\\') {
            j += 2;
            continue;
          }
          if (line[j] === ch) {
            j += 1;
            break;
          }
          j += 1;
        }
        push('string', line.slice(i, j));
        i = j;
        continue;
      }

      if (
        (ch >= '0' && ch <= '9') ||
        (ch === '.' && next !== undefined && next >= '0' && next <= '9')
      ) {
        let j = i;
        while (j < len && /[0-9a-fA-FxXoObBuUlL.'eE]/.test(line[j])) {
          j += 1;
        }
        push('number', line.slice(i, j));
        i = j;
        continue;
      }

      if (/[a-zA-Z_]/.test(ch)) {
        let j = i;
        while (j < len && /[a-zA-Z0-9_]/.test(line[j])) {
          j += 1;
        }
        const word = line.slice(i, j);
        if (word === 'std' && line.slice(j, j + 2) === '::') {
          let k = j + 2;
          while (k < len && /[a-zA-Z0-9_]/.test(line[k])) k += 1;
          push('std', line.slice(i, k));
          i = k;
        } else if (CPP_KEYWORDS.has(word)) {
          push('keyword', word);
          i = j;
        } else if (CPP_TYPES.has(word)) {
          push('type', word);
          i = j;
        } else {
          push('plain', word);
          i = j;
        }
        continue;
      }

      push('plain', ch);
      i += 1;
    }

    result.push(tokens);
  }

  return result;
}

/* ── CSV Sanitizer, Mark Calculator & Scoped Draft Keys ── */

const CSV_FORMULA_PREFIX_RE = /^[\t\r]*[=+\-@]/;

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (typeof value === 'string' && CSV_FORMULA_PREFIX_RE.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function computeSubmissionDisplayMark(sub: SubmissionForExport): number | null {
  if (sub.manualMark !== null && sub.manualMark !== undefined) {
    return sub.manualMark;
  }
  if (sub.judgeStatus !== 'done') {
    return null;
  }
  if (sub.testVerdict !== 'AC') {
    return 0;
  }
  const confirmedDed = sub.verdicts
    .filter((v) => v.taDecision === 'violation')
    .reduce((acc, v) => acc + (v.deduction ?? 0), 0);
  return Math.max(0, 10 - confirmedDed);
}

export function buildSubmissionsCsv(submissions: SubmissionForExport[]): string {
  const headers = [
    'submission_id',
    'student',
    'judge_status',
    'test_verdict',
    'confirmed_violations',
    'estimated_deduction_pts',
    'estimated_mark',
    'submitted_at_utc',
  ];

  const rows = submissions.map((s) => {
    const confirmed = s.verdicts.filter((v) => v.taDecision === 'violation');
    const totalDed = confirmed.reduce((acc, v) => acc + (v.deduction ?? 0), 0);
    const mark = computeSubmissionDisplayMark(s);
    return [
      s.id,
      s.student,
      s.judgeStatus,
      s.testVerdict,
      confirmed.map((v) => v.constraintCode).join('; '),
      totalDed,
      mark === null ? '' : mark,
      s.submittedAt,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\r\n');
}

export const CPP_DRAFT_PREFIX = 'leetkob_cpp_draft_';

export function cppDraftStorageKey(userId: number, labId: number): string {
  return `${CPP_DRAFT_PREFIX}u${userId}_lab_${labId}`;
}

export function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export interface AppealUpholdFormMeta {
  canRecalculate: boolean;
  markRequiredOnUphold: boolean;
  markLabel: string;
  deductionsLegend: string;
}

export function getAppealUpholdFormMeta(appeal: {
  hasManualMark?: boolean;
  deductions?: Array<{ constraintCode: string }>;
}): AppealUpholdFormMeta {
  const hasDeductions = Boolean(appeal.deductions && appeal.deductions.length > 0);
  const isManual = Boolean(appeal.hasManualMark);
  const canRecalculate = hasDeductions && !isManual;
  if (canRecalculate) {
    return {
      canRecalculate: true,
      markRequiredOnUphold: false,
      markLabel: 'Updated mark (0–10, blank = recalculate)',
      deductionsLegend: 'Deductions to remove if upholding',
    };
  }
  if (isManual) {
    return {
      canRecalculate: false,
      markRequiredOnUphold: true,
      markLabel: 'Updated mark (0–10, required if upholding — manual mark override)',
      deductionsLegend:
        'Deductions to remove if upholding (manual mark override active — enter updated mark below)',
    };
  }
  return {
    canRecalculate: false,
    markRequiredOnUphold: true,
    markLabel: 'Updated mark (0–10, required if upholding)',
    deductionsLegend: 'Deductions to remove if upholding',
  };
}

export function validateAppealDecisionInput(input: {
  decision: 'uphold' | 'dismiss';
  reason: string;
  rawMark: string;
  removeConstraints: string[];
  hasManualMark?: boolean;
}):
  | {
      ok: true;
      reason: string;
      newMark?: number;
      removeConstraints?: string[];
    }
  | { ok: false; error: string } {
  const reason = input.reason.trim();
  if (!reason) {
    return { ok: false, error: 'Enter a decision reason before resolving this appeal.' };
  }
  if (input.decision === 'dismiss') {
    return { ok: true, reason };
  }

  const rawMark = input.rawMark.trim();
  const removeConstraints = input.removeConstraints;
  if (rawMark === '') {
    if (input.hasManualMark) {
      return {
        ok: false,
        error: 'This mark was set manually; enter an explicit updated mark (0–10) to uphold.',
      };
    }
    if (removeConstraints.length === 0) {
      return {
        ok: false,
        error: 'Select a deduction to remove or enter the updated mark (0–10) to uphold.',
      };
    }
    return { ok: true, reason, removeConstraints };
  }

  const parsed = Number(rawMark);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10) {
    return { ok: false, error: 'New mark must be between 0 and 10.' };
  }
  return { ok: true, reason, newMark: parsed, removeConstraints };
}
