// Line-by-line LCS diff for C++ submission comparison.

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface DiffResult {
  summary: {
    added: number;
    removed: number;
    unchanged: number;
  };
  lines: DiffLine[];
}

function splitLines(raw: string): string[] {
  const normalized = (raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (normalized === '') return [];
  return normalized.split('\n');
}

/** Computes a deterministic line-by-line LCS diff between two C++ source strings. */
export function computeLineDiff(oldCode: string, newCode: string): DiffResult {
  const a = splitLines(oldCode);
  const b = splitLines(newCode);
  const n = a.length;
  const m = b.length;

  // Guard against quadratic DP allocation on huge inputs by falling back to prefix/suffix diff.
  if (n * m > 250_000) {
    let prefix = 0;
    while (prefix < n && prefix < m && a[prefix] === b[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
      suffix += 1;
    }

    const lines: DiffLine[] = [];
    for (let i = 0; i < prefix; i += 1) {
      lines.push({ type: 'context', oldLine: i + 1, newLine: i + 1, text: a[i] });
    }
    for (let i = prefix; i < n - suffix; i += 1) {
      lines.push({ type: 'remove', oldLine: i + 1, newLine: null, text: a[i] });
    }
    for (let j = prefix; j < m - suffix; j += 1) {
      lines.push({ type: 'add', oldLine: null, newLine: j + 1, text: b[j] });
    }
    for (let k = 0; k < suffix; k += 1) {
      const ai = n - suffix + k;
      const bi = m - suffix + k;
      lines.push({ type: 'context', oldLine: ai + 1, newLine: bi + 1, text: a[ai] });
    }
    const added = m - prefix - suffix;
    const removed = n - prefix - suffix;
    const unchanged = prefix + suffix;
    return { summary: { added, removed, unchanged }, lines };
  }

  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      lines.push({ type: 'context', oldLine: i + 1, newLine: j + 1, text: a[i] });
      unchanged += 1;
      i += 1;
      j += 1;
    } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
      lines.push({ type: 'remove', oldLine: i + 1, newLine: null, text: a[i] });
      removed += 1;
      i += 1;
    } else if (j < m) {
      lines.push({ type: 'add', oldLine: null, newLine: j + 1, text: b[j] });
      added += 1;
      j += 1;
    }
  }

  return { summary: { added, removed, unchanged }, lines };
}
