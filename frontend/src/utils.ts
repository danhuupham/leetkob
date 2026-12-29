import type { CountedSubmission } from './types';
import { buildSubmissionsCsv, CPP_DRAFT_PREFIX } from './pure-utils';

export * from './pure-utils';

/* ── Color Scheme Manager (Modern Web Guidance dark-mode-toggle) ── */

export type ColorSchemeOverride = 'light' | 'dark' | null;
export type ResolvedColorScheme = 'light' | 'dark';

const COLOR_SCHEME_KEY = 'color-scheme';

export function getSystemColorScheme(): ResolvedColorScheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getStoredColorScheme(): ColorSchemeOverride {
  try {
    const val = window.localStorage.getItem(COLOR_SCHEME_KEY);
    return val === 'light' || val === 'dark' ? val : null;
  } catch {
    return null;
  }
}

export function applyColorSchemeMeta(override: ColorSchemeOverride): void {
  if (typeof document === 'undefined') return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  meta.content = override ?? 'light dark';
}

export function resolveColorScheme(override: ColorSchemeOverride): ResolvedColorScheme {
  return override ?? getSystemColorScheme();
}

export function toggleColorSchemeOverride(): ColorSchemeOverride {
  const currentOverride = getStoredColorScheme();
  const rendered = resolveColorScheme(currentOverride);
  const target: ResolvedColorScheme = rendered === 'dark' ? 'light' : 'dark';
  const system = getSystemColorScheme();
  // If target matches current OS preference, remove override so site follows OS again.
  const next: ColorSchemeOverride = target === system ? null : target;
  try {
    if (next) {
      window.localStorage.setItem(COLOR_SCHEME_KEY, next);
    } else {
      window.localStorage.removeItem(COLOR_SCHEME_KEY);
    }
  } catch {
    // Theme still applies to current document even if storage is blocked.
  }
  applyColorSchemeMeta(next);
  return next;
}

/* ── Clipboard, CSV Download & Draft Cleanup Helpers ── */

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function exportSubmissionsCsv(
  labId: number,
  labTitle: string,
  submissions: CountedSubmission[],
): void {
  const csv = buildSubmissionsCsv(submissions);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeSlug = labTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const a = document.createElement('a');
  a.href = url;
  a.download = `leetkob-lab-${labId}${safeSlug ? `-${safeSlug}` : ''}-grades.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function clearAllCppDrafts(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(CPP_DRAFT_PREFIX)) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in privacy mode.
  }
}
