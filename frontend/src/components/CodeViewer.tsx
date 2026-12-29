import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../api';
import type { EvidenceLine, SubmissionRecord } from '../types';
import { copyToClipboard, tokenizeCppLines } from '../utils';
import { CheckIcon, CopyIcon } from './Icons';

interface CodeViewerProps {
  token: string;
  submissionId: number;
  initialCode?: string;
  defaultOpen?: boolean;
  highlightLines?: EvidenceLine[];
  onSelectLine?: (lineNumber: number, lineText: string) => void;
}

export function CodeViewer({
  token,
  submissionId,
  initialCode,
  defaultOpen = false,
  highlightLines = [],
  onSelectLine,
}: CodeViewerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState<string | null>(initialCode ?? null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pickedLine, setPickedLine] = useState<number | null>(null);

  useEffect(() => {
    setOpen(defaultOpen);
    setCode(initialCode ?? null);
    setErrorMsg(null);
    setLoading(false);
    setPickedLine(null);
  }, [defaultOpen, initialCode, submissionId, token]);

  const highlightedSet = useMemo(
    () => new Set(highlightLines.map((e) => e.line)),
    [highlightLines],
  );

  const rawLines = useMemo(
    () => (code ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n'),
    [code],
  );
  const tokenized = useMemo(() => tokenizeCppLines(code ?? ''), [code]);

  async function toggleOpen() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (code !== null) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const sub = await apiFetch<SubmissionRecord>(
        token,
        'GET',
        `/api/submissions/${submissionId}`,
      );
      setCode(sub.code ?? '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load code');
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyCode() {
    if (!code) return;
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div className={`code-viewer-wrap ${open ? 'is-open' : ''}`}>
      <div className="toolbar-row">
        <button type="button" className="btn btn-sm" onClick={() => void toggleOpen()}>
          {open ? 'Hide code' : 'View code'}
        </button>
        {open && code && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleCopyCode()}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
        {open && code !== null && code !== '' && (
          <span className="muted mono-nums">
            {rawLines.length} lines
            {highlightedSet.size > 0 ? ` · ${highlightedSet.size} flagged` : ''}
          </span>
        )}
        {open && onSelectLine && (
          <span className="pill pill-accent">
            {pickedLine
              ? `Selected line ${pickedLine} as evidence`
              : 'Click any non-empty code line below to fill evidence'}
          </span>
        )}
      </div>

      {open && (
        <div className="code-block" aria-label={`Source code for submission ${submissionId}`}>
          {loading ? (
            <div className="code-line">
              <span className="code-linenum">...</span>
              <span>Loading C++17 source...</span>
            </div>
          ) : errorMsg ? (
            <div className="code-line">
              <span className="code-linenum">!</span>
              <span>{errorMsg}</span>
            </div>
          ) : code === '' ? (
            <div className="code-line">
              <span className="code-linenum">-</span>
              <span>(Legacy submission record has no C++ source code stored)</span>
            </div>
          ) : (
            rawLines.map((lineText, idx) => {
              const lineNum = idx + 1;
              const isHighlighted = highlightedSet.has(lineNum);
              const isPicked = pickedLine === lineNum;
              const clickable = Boolean(onSelectLine && lineText.trim().length > 0);
              const tokens = tokenized[idx] ?? [];
              return (
                <div
                  key={lineNum}
                  className={`code-line ${isHighlighted ? 'is-highlighted' : ''} ${isPicked ? 'is-picked' : ''} ${clickable ? 'is-clickable' : ''}`}
                  onClick={() => {
                    if (clickable && onSelectLine) {
                      setPickedLine(lineNum);
                      onSelectLine(lineNum, lineText);
                    }
                  }}
                >
                  <span className="code-linenum">{lineNum}</span>
                  <span>
                    {tokens.length === 0
                      ? ' '
                      : tokens.map((tok, ti) =>
                          tok.kind === 'plain' ? (
                            <span key={ti}>{tok.text}</span>
                          ) : (
                            <span key={ti} className={`tok-${tok.kind}`}>
                              {tok.text}
                            </span>
                          ),
                        )}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
