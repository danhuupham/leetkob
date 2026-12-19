import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { adjustSubmissionMark, decideAppeal, fetchLabAppeals, isBanListRuleText } from '../api';
import type {
  AppealSummary,
  CountedSubmission,
  EvidenceLine,
  LabDetail,
  QueueItem,
  QueueResponse,
} from '../types';
import { CodeViewer } from './CodeViewer';
import { DiffViewer } from './DiffViewer';
import { MarkdownView } from './MarkdownView';
import { VerdictCard } from './VerdictCard';

interface TaWorkspaceProps {
  token: string;
  lab: LabDetail;
  queue: QueueResponse | null;
  onRefreshQueue: () => Promise<void>;
  onConfirmLegacy: (item: QueueItem) => Promise<void>;
  onReviewVerdict: (
    verdictId: number,
    decision: 'pass' | 'violation',
    evidence?: EvidenceLine[],
  ) => Promise<void>;
  onPublish: () => Promise<void>;
  onError: (msg: string) => void;
}

export function TaWorkspace({
  token,
  lab,
  queue,
  onRefreshQueue,
  onConfirmLegacy,
  onReviewVerdict,
  onPublish,
  onError,
}: TaWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<'queue' | 'submissions' | 'appeals' | 'problem'>(
    'queue',
  );
  const [selectedLineBySub, setSelectedLineBySub] = useState<Record<number, EvidenceLine>>({});
  const [appeals, setAppeals] = useState<AppealSummary[]>([]);
  const [loadingAppeals, setLoadingAppeals] = useState(false);

  // Per-appeal decision draft
  const [decisionReasonByAppeal, setDecisionReasonByAppeal] = useState<Record<number, string>>({});
  const [newMarkByAppeal, setNewMarkByAppeal] = useState<Record<number, string>>({});
  const [appealBusyId, setAppealBusyId] = useState<number | null>(null);

  // Direct manual mark adjustment draft per submission
  const [adjustOpenSubId, setAdjustOpenSubId] = useState<number | null>(null);
  const [adjustMarkVal, setAdjustMarkVal] = useState('');
  const [adjustReasonVal, setAdjustReasonVal] = useState('');
  const [adjustBusy, setAdjustBusy] = useState(false);

  const loadAppeals = useCallback(async () => {
    setLoadingAppeals(true);
    try {
      const res = await fetchLabAppeals(token, lab.id);
      setAppeals(res.appeals);
    } catch {
      // Non-fatal if appeals unavailable.
    } finally {
      setLoadingAppeals(false);
    }
  }, [lab.id, token]);

  useEffect(() => {
    void loadAppeals();
  }, [loadAppeals]);

  const published = Boolean(queue?.publishedAt || lab.publishedAt);
  const items = queue?.items ?? [];
  const countedSubmissions = queue?.submissions ?? [];
  const supersededSubmissions = queue?.supersededSubmissions ?? [];
  const pendingCount = items.filter((item) =>
    item.verdictId ? !item.taDecision : !item.decision,
  ).length;
  const openAppealsCount = appeals.filter((a) => a.status === 'open').length;

  async function handleDecideAppeal(appealId: number, decision: 'uphold' | 'dismiss') {
    const reason = (decisionReasonByAppeal[appealId] ?? '').trim();
    if (!reason) {
      onError('Enter a decision reason before resolving this appeal.');
      return;
    }
    const rawMark = (newMarkByAppeal[appealId] ?? '').trim();
    let newMark: number | undefined;
    if (decision === 'uphold') {
      if (rawMark === '') {
        onError('Enter the updated mark (0–10) when upholding an appeal.');
        return;
      }
      const parsed = Number(rawMark);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10) {
        onError('New mark must be between 0 and 10.');
        return;
      }
      newMark = parsed;
    }

    setAppealBusyId(appealId);
    try {
      await decideAppeal(token, appealId, { decision, reason, newMark });
      await Promise.all([loadAppeals(), onRefreshQueue()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to decide appeal');
    } finally {
      setAppealBusyId(null);
    }
  }

  async function handleSaveAdjustment(e: FormEvent, submissionId: number) {
    e.preventDefault();
    const parsed = Number(adjustMarkVal.trim());
    const reason = adjustReasonVal.trim();
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10 || !reason) {
      onError('Provide a valid mark (0–10) and non-empty adjustment reason.');
      return;
    }
    setAdjustBusy(true);
    try {
      await adjustSubmissionMark(token, submissionId, { mark: parsed, reason });
      setAdjustOpenSubId(null);
      setAdjustMarkVal('');
      setAdjustReasonVal('');
      await Promise.all([loadAppeals(), onRefreshQueue()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to adjust mark');
    } finally {
      setAdjustBusy(false);
    }
  }

  function renderSubmissionCard(sub: CountedSubmission, readOnly: boolean) {
    const needsLinePick =
      !readOnly && !published && sub.verdicts.some((v) => !v.evidence || v.evidence.length === 0);
    return (
      <div key={sub.id} className="verdict-card">
        <div className="verdict-head">
          <div className="toolbar-row">
            <strong>
              Submission #{sub.id} · {sub.student}
            </strong>
            <span
              className={
                sub.testVerdict === 'AC'
                  ? 'pill pill-success'
                  : sub.testVerdict === 'PENDING'
                    ? 'pill pill-accent'
                    : 'pill pill-danger'
              }
            >
              {sub.testVerdict}
            </span>
            <span className="pill">
              judge={sub.judgeStatus}
              {sub.jobStatus === 'failed' ? ' (FAILED)' : ''}
            </span>
            {readOnly && <span className="pill pill-warn">Superseded (FAQ-02)</span>}
          </div>
          <span className="muted">{sub.submittedAt} UTC</span>
        </div>

        <div className="toolbar-row">
          <CodeViewer
            token={token}
            submissionId={sub.id}
            highlightLines={sub.verdicts.flatMap((v) => v.evidence)}
            onSelectLine={
              needsLinePick
                ? (line, text) =>
                    setSelectedLineBySub((prev) => ({
                      ...prev,
                      [sub.id]: { line, text },
                    }))
                : undefined
            }
          />
          <DiffViewer token={token} submissionId={sub.id} />
          {published && !readOnly && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAdjustOpenSubId((prev) => (prev === sub.id ? null : sub.id))}
            >
              Adjust mark
            </button>
          )}
        </div>

        {published && !readOnly && adjustOpenSubId === sub.id && (
          <form className="appeal-card" onSubmit={(e) => void handleSaveAdjustment(e, sub.id)}>
            <div className="form-grid-2">
              <div className="field-group">
                <label htmlFor={`adj-mark-${sub.id}`}>New mark (0–10)</label>
                <input
                  id={`adj-mark-${sub.id}`}
                  type="number"
                  min={0}
                  max={10}
                  step="0.1"
                  value={adjustMarkVal}
                  onChange={(e) => setAdjustMarkVal(e.target.value)}
                  disabled={adjustBusy}
                />
              </div>
              <div className="field-group">
                <label htmlFor={`adj-reason-${sub.id}`}>Reason</label>
                <input
                  id={`adj-reason-${sub.id}`}
                  type="text"
                  value={adjustReasonVal}
                  onChange={(e) => setAdjustReasonVal(e.target.value)}
                  placeholder="Reason for manual mark override"
                  disabled={adjustBusy}
                />
              </div>
            </div>
            <div className="toolbar-row">
              <button type="submit" className="btn btn-primary btn-sm" disabled={adjustBusy}>
                {adjustBusy ? 'Saving...' : 'Save mark'}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setAdjustOpenSubId(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {sub.verdicts.length > 0 && (
          <div className="builder-list">
            {sub.verdicts.map((v) => (
              <VerdictCard
                key={v.verdictId}
                token={token}
                published={readOnly || published}
                showStudentCodeViewer={false}
                externalLineSelection={readOnly ? null : (selectedLineBySub[sub.id] ?? null)}
                item={{
                  verdictId: v.verdictId,
                  submissionId: sub.id,
                  student: sub.student,
                  constraintCode: v.constraintCode,
                  ruleText: v.ruleText,
                  deduction: v.deduction,
                  verdict: v.verdict,
                  source: v.source,
                  unsureReason: v.unsureReason,
                  evidence: v.evidence,
                  rationale: v.rationale,
                  queuedForReview: v.queuedForReview,
                  taDecision: v.taDecision,
                }}
                onReviewDecision={onReviewVerdict}
                onError={onError}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div id="taPanel" className="builder-list">
      {/* Publish Gate Summary Card (always visible for TA) */}
      <section className="publish-card">
        <div className="publish-meta">
          <div className="toolbar-row">
            <strong>Grade Publishing Gate</strong>
            {published ? (
              <span className="pill pill-success">
                Published at {queue?.publishedAt ?? lab.publishedAt}
              </span>
            ) : (
              <>
                <span className={lab.deadlinePassed ? 'pill pill-success' : 'pill pill-warn'}>
                  {lab.deadlinePassed ? 'Deadline passed' : `Open until ${lab.deadlineAt} UTC`}
                </span>
                <span className={pendingCount === 0 ? 'pill pill-success' : 'pill pill-warn'}>
                  {pendingCount === 0
                    ? '0 pending reviews'
                    : `${pendingCount} review(s) awaiting TA decision`}
                </span>
              </>
            )}
          </div>
          <span className="muted">
            Publishing requires deadline passed, zero queued/running/failed jobs, and all flagged
            verdicts reviewed.
          </span>
        </div>

        <div className="toolbar-row">
          <button type="button" className="btn btn-sm" onClick={() => void onRefreshQueue()}>
            Refresh queue
          </button>
          <button
            id="publish"
            type="button"
            className="btn btn-success"
            onClick={() => void onPublish()}
          >
            Publish grades
          </button>
        </div>
      </section>

      {/* Workspace Tabs */}
      <section className="card">
        <div className="tabs" role="tablist" aria-label="TA Lab Views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            className={`tab-btn ${activeTab === 'queue' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('queue')}
          >
            <span>Review Queue</span>
            <span className="pill">{items.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'submissions'}
            className={`tab-btn ${activeTab === 'submissions' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('submissions')}
          >
            <span>Counted Submissions</span>
            <span className="pill">{countedSubmissions.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'appeals'}
            className={`tab-btn ${activeTab === 'appeals' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('appeals')}
          >
            <span>Appeals</span>
            <span className="pill">{openAppealsCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'problem'}
            className={`tab-btn ${activeTab === 'problem' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('problem')}
          >
            <span>Problem &amp; Constraints</span>
          </button>
        </div>

        {activeTab === 'queue' && (
          <div className="builder-list">
            {items.length === 0 ? (
              <p className="muted">
                No flagged violations or unsure verdicts in the review queue for this lab.
              </p>
            ) : (
              items.map((item) => {
                if (!item.verdictId) {
                  return (
                    <div key={`legacy-${item.id}`} className="verdict-card">
                      <div className="verdict-head">
                        <div className="toolbar-row">
                          <strong>
                            #{item.id} · {item.student}
                          </strong>
                          <span
                            className={
                              item.verdict === 'violation' ? 'pill pill-danger' : 'pill pill-warn'
                            }
                          >
                            {item.verdict}
                          </span>
                        </div>
                        {item.decision ? (
                          <span className="pill pill-success">Decision: {item.decision}</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => void onConfirmLegacy(item)}
                          >
                            Confirm {item.student}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <VerdictCard
                    key={`verdict-${item.verdictId}`}
                    token={token}
                    published={published}
                    item={{
                      verdictId: item.verdictId,
                      submissionId: item.id,
                      student: item.student,
                      constraintCode: item.constraintCode ?? 'C',
                      ruleText: item.ruleText,
                      deduction: item.deduction,
                      verdict: (item.verdict as 'pass' | 'violation' | 'unsure') ?? 'unsure',
                      source: item.source ?? 'model',
                      unsureReason: item.unsureReason,
                      evidence: item.evidence ?? [],
                      rationale: item.rationale,
                      queuedForReview: item.queuedForReview,
                      taDecision: item.taDecision ?? null,
                    }}
                    onReviewDecision={onReviewVerdict}
                    onError={onError}
                  />
                );
              })
            )}
          </div>
        )}

        {activeTab === 'submissions' && (
          <div className="builder-list">
            {countedSubmissions.length === 0 ? (
              <p className="muted">No counted C++ submissions before deadline yet.</p>
            ) : (
              countedSubmissions.map((sub) => renderSubmissionCard(sub, false))
            )}

            {supersededSubmissions.length > 0 && (
              <>
                <h3 className="section-heading">Superseded Submissions (FAQ-02 — Not Counted)</h3>
                {supersededSubmissions.map((sub) => renderSubmissionCard(sub, true))}
              </>
            )}
          </div>
        )}

        {activeTab === 'appeals' && (
          <div className="builder-list">
            {loadingAppeals && appeals.length === 0 ? (
              <p className="muted">Loading grade appeals...</p>
            ) : appeals.length === 0 ? (
              <p className="muted">No student appeals have been filed for this lab.</p>
            ) : (
              appeals.map((a) => (
                <div key={a.id} className="appeal-card">
                  <div className="verdict-head">
                    <div className="toolbar-row">
                      <strong>
                        Appeal #{a.id} · {a.student ?? `Student #${a.studentId}`} (Submission #
                        {a.submissionId})
                      </strong>
                      <span
                        className={
                          a.status === 'open'
                            ? 'pill pill-warn'
                            : a.status === 'upheld'
                              ? 'pill pill-success'
                              : 'pill'
                        }
                      >
                        {a.status}
                      </span>
                      {a.currentMark !== undefined && (
                        <span className="pill">Current mark: {a.currentMark}/10</span>
                      )}
                    </div>
                    <span className="muted">{a.createdAt} UTC</span>
                  </div>
                  <p>{a.reason}</p>
                  {a.status !== 'open' ? (
                    <div className="builder-list">
                      <p className="muted" style={{ margin: 0 }}>
                        Decided ({a.status}) by <strong>{a.decidedBy ?? 'staff'}</strong>
                        {a.decidedAt ? ` at ${a.decidedAt} UTC` : ''}: {a.decisionReason}
                      </p>
                      {published && a.submissionId && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setAdjustOpenSubId((prev) =>
                                prev === a.submissionId ? null : (a.submissionId ?? null),
                              );
                              setAdjustMarkVal(
                                a.currentMark !== undefined ? String(a.currentMark) : '',
                              );
                            }}
                          >
                            Adjust mark (FAQ-12 / FAQ-14)
                          </button>
                        </div>
                      )}
                      {published && a.submissionId && adjustOpenSubId === a.submissionId && (
                        <form
                          className="login-form"
                          onSubmit={(e) => void handleSaveAdjustment(e, a.submissionId!)}
                        >
                          <div className="form-grid-2">
                            <div className="field-group">
                              <label htmlFor={`appeal-adj-mark-${a.id}`}>New mark (0–10)</label>
                              <input
                                id={`appeal-adj-mark-${a.id}`}
                                type="number"
                                min={0}
                                max={10}
                                step="0.1"
                                value={adjustMarkVal}
                                onChange={(e) => setAdjustMarkVal(e.target.value)}
                                disabled={adjustBusy}
                              />
                            </div>
                            <div className="field-group">
                              <label htmlFor={`appeal-adj-reason-${a.id}`}>
                                Post-publish adjustment reason
                              </label>
                              <input
                                id={`appeal-adj-reason-${a.id}`}
                                type="text"
                                value={adjustReasonVal}
                                onChange={(e) => setAdjustReasonVal(e.target.value)}
                                placeholder="Why the mark is being updated (FAQ-12)"
                                disabled={adjustBusy}
                              />
                            </div>
                          </div>
                          <div className="toolbar-row">
                            <button
                              type="submit"
                              className="btn btn-primary btn-sm"
                              disabled={adjustBusy}
                            >
                              {adjustBusy ? 'Saving...' : 'Save adjusted mark'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setAdjustOpenSubId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  ) : (
                    <div className="login-form">
                      <div className="form-grid-2">
                        <div className="field-group">
                          <label htmlFor={`appeal-reason-${a.id}`}>Decision reason</label>
                          <input
                            id={`appeal-reason-${a.id}`}
                            type="text"
                            value={decisionReasonByAppeal[a.id] ?? ''}
                            onChange={(e) =>
                              setDecisionReasonByAppeal((prev) => ({
                                ...prev,
                                [a.id]: e.target.value,
                              }))
                            }
                            placeholder="Explain uphold or dismissal decision"
                            disabled={appealBusyId === a.id}
                          />
                        </div>
                        <div className="field-group">
                          <label htmlFor={`appeal-mark-${a.id}`}>
                            Updated mark (0–10, required if upholding)
                          </label>
                          <input
                            id={`appeal-mark-${a.id}`}
                            type="number"
                            min={0}
                            max={10}
                            step="0.1"
                            value={newMarkByAppeal[a.id] ?? ''}
                            onChange={(e) =>
                              setNewMarkByAppeal((prev) => ({
                                ...prev,
                                [a.id]: e.target.value,
                              }))
                            }
                            placeholder="0–10"
                            disabled={appealBusyId === a.id}
                          />
                        </div>
                      </div>
                      <div className="toolbar-row">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={appealBusyId === a.id}
                          onClick={() => void handleDecideAppeal(a.id, 'uphold')}
                        >
                          Uphold appeal
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={appealBusyId === a.id}
                          onClick={() => void handleDecideAppeal(a.id, 'dismiss')}
                        >
                          Dismiss appeal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'problem' && (
          <div className="builder-list">
            <div>
              <h3 className="section-heading">Problem Statement</h3>
              <div id="statement" className="statement-box">
                <MarkdownView
                  source={lab.statement || '(No statement text provided for this lab.)'}
                />
              </div>
            </div>

            <div>
              <h3 className="section-heading">Public Constraints</h3>
              {lab.constraints.length === 0 ? (
                <p className="muted">No constraints configured.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Code</th>
                        <th>Rule</th>
                        <th>Checker</th>
                        <th>Deduction</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lab.constraints.map((c) => (
                        <tr key={c.code}>
                          <td>
                            <strong>{c.code}</strong>
                          </td>
                          <td>{c.text}</td>
                          <td>
                            <span
                              className={
                                isBanListRuleText(c.text) ? 'pill pill-accent' : 'pill pill-warn'
                              }
                            >
                              {isBanListRuleText(c.text) ? 'Hard rule' : 'AI model'}
                            </span>
                          </td>
                          <td>-{c.deduction} pts</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {lab.reviewNotice && <div className="notice-box">{lab.reviewNotice}</div>}
          </div>
        )}
      </section>
    </div>
  );
}
