import { useEffect, useState } from 'react';
import type { EvidenceLine } from '../types';
import { describeUnsureReason } from '../utils';
import { CodeViewer } from './CodeViewer';
import { AlertCircleIcon, CheckIcon, SparklesIcon, TerminalIcon } from './Icons';

export interface ReviewableVerdict {
  verdictId: number;
  submissionId: number;
  student: string;
  constraintCode: string;
  ruleText?: string | null;
  deduction?: number | null;
  verdict: 'pass' | 'violation' | 'unsure';
  source: 'hard_rule' | 'model' | 'ta_override';
  unsureReason?: string | null;
  evidence: EvidenceLine[];
  rationale?: string | null;
  queuedForReview?: boolean;
  taDecision: 'pass' | 'violation' | null;
}

interface VerdictCardProps {
  token: string;
  item: ReviewableVerdict;
  published: boolean;
  showStudentCodeViewer?: boolean;
  externalLineSelection?: EvidenceLine | null;
  onReviewDecision: (
    verdictId: number,
    decision: 'pass' | 'violation',
    evidence?: EvidenceLine[],
  ) => Promise<void>;
  onError: (msg: string) => void;
}

export function VerdictCard({
  token,
  item,
  published,
  showStudentCodeViewer = true,
  externalLineSelection = null,
  onReviewDecision,
  onError,
}: VerdictCardProps) {
  const [lineInput, setLineInput] = useState('');
  const [textInput, setTextInput] = useState('');
  const [busy, setBusy] = useState(false);

  const hasSuggestedEvidence = item.evidence.length > 0;
  const unsureHint = describeUnsureReason(item.unsureReason);

  useEffect(() => {
    if (!externalLineSelection || hasSuggestedEvidence) return;
    setLineInput(String(externalLineSelection.line));
    setTextInput(externalLineSelection.text.trim());
  }, [externalLineSelection, hasSuggestedEvidence]);

  const verdictPillClass =
    item.verdict === 'pass'
      ? 'pill pill-success'
      : item.verdict === 'violation'
        ? 'pill pill-danger'
        : 'pill pill-warn';

  const toneClass = item.taDecision
    ? item.taDecision === 'violation'
      ? 'tone-danger is-reviewed'
      : 'tone-success is-reviewed'
    : item.verdict === 'violation'
      ? 'tone-danger'
      : item.verdict === 'unsure'
        ? 'tone-warn'
        : 'tone-accent';

  async function handlePass() {
    setBusy(true);
    try {
      await onReviewDecision(item.verdictId, 'pass');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmViolation() {
    let evidenceToSend = item.evidence;
    if (!hasSuggestedEvidence) {
      const parsedLine = Number(lineInput.trim());
      const trimmedText = textInput.trim();
      if (!Number.isInteger(parsedLine) || parsedLine < 1 || !trimmedText) {
        onError('Enter a valid positive source line number and code line text before confirming.');
        return;
      }
      evidenceToSend = [{ line: parsedLine, text: trimmedText }];
    }
    setBusy(true);
    try {
      await onReviewDecision(item.verdictId, 'violation', evidenceToSend);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`verdict-card ${toneClass}`}>
      <div className="verdict-head">
        <div className="toolbar-row">
          <strong className="mono-nums">
            #{item.submissionId} · {item.student}
          </strong>
          <span className="pill mono-nums">
            {item.constraintCode}
            {item.deduction !== null && item.deduction !== undefined
              ? ` (-${item.deduction} pts)`
              : ''}
          </span>
          <span className={verdictPillClass}>{item.verdict}</span>
          {item.verdict === 'pass' && item.queuedForReview && (
            <span className="pill pill-accent">10% audit sample</span>
          )}
          <span className="pill inline-icon-text">
            {item.source === 'hard_rule' ? (
              <TerminalIcon />
            ) : item.source === 'model' ? (
              <SparklesIcon />
            ) : null}
            <span>
              {item.source === 'hard_rule'
                ? 'Hard rule (AST)'
                : item.source === 'model'
                  ? 'AI model'
                  : item.source}
            </span>
          </span>
        </div>

        {item.taDecision ? (
          <span
            className={
              item.taDecision === 'violation'
                ? 'pill pill-danger inline-icon-text'
                : 'pill pill-success inline-icon-text'
            }
          >
            <CheckIcon />
            <span>TA: {item.taDecision}</span>
          </span>
        ) : (
          <span className="pill pill-warn">Needs TA review</span>
        )}
      </div>

      {item.ruleText && (
        <div className="verdict-rule-box">
          <strong>Rule:</strong> {item.ruleText}
        </div>
      )}

      {unsureHint && (
        <div className="notice-box notice-warn inline-icon-text">
          <AlertCircleIcon className="notice-icon" />
          <span>{unsureHint}</span>
        </div>
      )}

      {item.rationale && (
        <div className="muted verdict-rationale">
          <strong>AI rationale:</strong> {item.rationale}
        </div>
      )}

      {hasSuggestedEvidence && (
        <div className="evidence-box">
          {item.evidence.map((ev, idx) => (
            <div key={`${ev.line}-${idx}`}>
              <span className="evidence-ln">Line {ev.line}:</span> {ev.text}
            </div>
          ))}
        </div>
      )}

      {showStudentCodeViewer && (
        <CodeViewer
          token={token}
          submissionId={item.submissionId}
          highlightLines={item.evidence}
          onSelectLine={
            !published && !hasSuggestedEvidence
              ? (lineNum, lineText) => {
                  setLineInput(String(lineNum));
                  setTextInput(lineText.trim());
                }
              : undefined
          }
        />
      )}

      {!published && (
        <div className="verdict-actions">
          <button
            type="button"
            className={`btn btn-sm ${item.taDecision === 'pass' ? 'btn-success' : ''}`}
            disabled={busy}
            onClick={() => void handlePass()}
          >
            <CheckIcon />
            <span>Mark Pass</span>
          </button>

          {!hasSuggestedEvidence && (
            <div className="evidence-inputs">
              <input
                type="number"
                min="1"
                className="input input-compact"
                placeholder="Line #"
                value={lineInput}
                onChange={(e) => setLineInput(e.target.value)}
                aria-label="Evidence line number"
              />
              <input
                type="text"
                className="input evidence-text-input"
                placeholder="Matching source code line (or click line in code viewer)"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                aria-label="Evidence code text"
              />
            </div>
          )}

          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() => void handleConfirmViolation()}
          >
            Confirm Violation
          </button>
        </div>
      )}
    </div>
  );
}
