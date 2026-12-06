import { useEffect, useState } from 'react';
import { fetchSubmissionDiff } from '../api';
import type { SubmissionDiffResponse } from '../types';

interface DiffViewerProps {
  token: string;
  submissionId: number;
}

export function DiffViewer({ token, submissionId }: DiffViewerProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [diff, setDiff] = useState<SubmissionDiffResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setOpen(false);
    setDiff(null);
    setErrorMsg(null);
    setLoading(false);
  }, [submissionId, token]);

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (diff) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchSubmissionDiff(token, submissionId);
      setDiff(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load diff');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="code-viewer-wrap">
      <div className="toolbar-row">
        <button type="button" className="btn btn-sm" onClick={() => void toggle()}>
          {open ? 'Hide diff' : 'View diff'}
        </button>
        {diff && diff.hasPrevious && (
          <span className="muted">
            vs #{diff.previousSubmissionId} (+{diff.summary.added} / -{diff.summary.removed})
          </span>
        )}
      </div>

      {open && (
        <div className="diff-panel" aria-label={`Diff for submission ${submissionId}`}>
          {loading ? (
            <div className="diff-line">
              <span className="diff-linenum">...</span>
              <span className="diff-linenum" />
              <span />
              <span>Loading diff...</span>
            </div>
          ) : errorMsg ? (
            <div className="diff-line diff-remove">
              <span className="diff-linenum">!</span>
              <span className="diff-linenum" />
              <span />
              <span>{errorMsg}</span>
            </div>
          ) : !diff?.hasPrevious ? (
            <div className="diff-line">
              <span className="diff-linenum">-</span>
              <span className="diff-linenum">-</span>
              <span />
              <span>Initial attempt — no previous submission to compare.</span>
            </div>
          ) : (
            diff.lines.map((line, idx) => (
              <div
                key={idx}
                className={`diff-line ${line.type === 'add' ? 'diff-add' : line.type === 'remove' ? 'diff-remove' : 'diff-context'}`}
              >
                <span className="diff-linenum">{line.oldLine ?? ''}</span>
                <span className="diff-linenum">{line.newLine ?? ''}</span>
                <span>{line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}</span>
                <span>{line.text || ' '}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
