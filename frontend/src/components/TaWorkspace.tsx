import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import {
  adjustSubmissionMark,
  decideAppeal,
  fetchLabAppeals,
  isBanListRuleText,
  rejudgeSubmission,
} from '../api';
import type {
  AppealSummary,
  CountedSubmission,
  EvidenceLine,
  LabDetail,
  QueueItem,
  QueueResponse,
} from '../types';
import {
  computeSubmissionDisplayMark,
  exportSubmissionsCsv,
  formatRelativeTime,
  getAppealUpholdFormMeta,
  validateAppealDecisionInput,
} from '../utils';
import { CodeViewer } from './CodeViewer';
import { DiffViewer } from './DiffViewer';
import {
  CheckCircleIcon,
  ClockIcon,
  DownloadIcon,
  RefreshIcon,
  ScaleIcon,
  SearchIcon,
  ShieldIcon,
} from './Icons';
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

type TaTab = 'queue' | 'submissions' | 'appeals' | 'problem';
type QueueFilter = 'all' | 'pending' | 'reviewed' | 'violation' | 'unsure' | 'sample';
type SubVerdictFilter = 'all' | 'AC' | 'non-ac' | 'pending';
type AppealFilter = 'all' | 'open' | 'resolved';

const TAB_ORDER: TaTab[] = ['queue', 'submissions', 'appeals', 'problem'];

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
  const [activeTab, setActiveTab] = useState<TaTab>('queue');
  const [selectedLineBySub, setSelectedLineBySub] = useState<Record<number, EvidenceLine>>({});
  const [appeals, setAppeals] = useState<AppealSummary[]>([]);
  const [loadingAppeals, setLoadingAppeals] = useState(false);

  // Filters
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [subSearch, setSubSearch] = useState('');
  const [subFilter, setSubFilter] = useState<SubVerdictFilter>('all');
  const [appealFilter, setAppealFilter] = useState<AppealFilter>('all');

  // Per-appeal decision draft
  const [decisionReasonByAppeal, setDecisionReasonByAppeal] = useState<Record<number, string>>({});
  const [newMarkByAppeal, setNewMarkByAppeal] = useState<Record<number, string>>({});
  const [removeCodesByAppeal, setRemoveCodesByAppeal] = useState<Record<number, string[]>>({});
  const [appealBusyId, setAppealBusyId] = useState<number | null>(null);

  // Direct manual mark adjustment draft per submission
  const [adjustOpenSubId, setAdjustOpenSubId] = useState<number | null>(null);
  const [adjustMarkVal, setAdjustMarkVal] = useState('');
  const [adjustReasonVal, setAdjustReasonVal] = useState('');
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [rejudgeBusyId, setRejudgeBusyId] = useState<number | null>(null);

  const tabRefs = useRef<Partial<Record<TaTab, HTMLButtonElement | null>>>({});
  const appealsSeqRef = useRef(0);

  function toggleAdjustForm(submissionId: number, initialMark?: number | null) {
    setAdjustOpenSubId((prev) => {
      if (prev === submissionId) {
        setAdjustMarkVal('');
        setAdjustReasonVal('');
        return null;
      }
      setAdjustMarkVal(
        initialMark !== null && initialMark !== undefined ? String(initialMark) : '',
      );
      setAdjustReasonVal('');
      return submissionId;
    });
  }

  const loadAppeals = useCallback(async () => {
    const seq = ++appealsSeqRef.current;
    setLoadingAppeals(true);
    try {
      const res = await fetchLabAppeals(token, lab.id);
      if (appealsSeqRef.current !== seq) return;
      setAppeals(res.appeals);
    } catch {
      // Non-fatal if appeals unavailable.
    } finally {
      if (appealsSeqRef.current === seq) {
        setLoadingAppeals(false);
      }
    }
  }, [lab.id, token]);

  useEffect(() => {
    void loadAppeals();
    return () => {
      appealsSeqRef.current += 1;
    };
  }, [loadAppeals]);

  const published = Boolean(queue?.publishedAt || lab.publishedAt);
  const items = queue?.items ?? [];
  const countedSubmissions = queue?.submissions ?? [];
  const supersededSubmissions = queue?.supersededSubmissions ?? [];

  const pendingCount = items.filter((item) =>
    item.verdictId ? !item.taDecision : !item.decision,
  ).length;
  const reviewedCount = items.length - pendingCount;
  const reviewPct = items.length === 0 ? 100 : Math.round((reviewedCount / items.length) * 100);
  const openAppealsCount = appeals.filter((a) => a.status === 'open').length;

  const activeJobsCount = countedSubmissions.filter(
    (s) => s.judgeStatus !== 'done' || s.jobStatus === 'failed',
  ).length;
  const acCount = countedSubmissions.filter((s) => s.testVerdict === 'AC').length;
  const acRate =
    countedSubmissions.length > 0 ? Math.round((acCount / countedSubmissions.length) * 100) : 0;

  const filteredQueueItems = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return items.filter((item) => {
      const isReviewed = Boolean(item.verdictId ? item.taDecision : item.decision);
      if (queueFilter === 'pending' && isReviewed) return false;
      if (queueFilter === 'reviewed' && !isReviewed) return false;
      if (queueFilter === 'violation' && item.verdict !== 'violation') return false;
      if (queueFilter === 'unsure' && item.verdict !== 'unsure') return false;
      if (queueFilter === 'sample' && !(item.verdict === 'pass' && item.queuedForReview))
        return false;
      if (!q) return true;
      return (
        item.student.toLowerCase().includes(q) ||
        (item.constraintCode?.toLowerCase().includes(q) ?? false) ||
        String(item.id).includes(q)
      );
    });
  }, [items, queueFilter, queueSearch]);

  const filteredSubmissions = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    return countedSubmissions.filter((sub) => {
      if (subFilter === 'AC' && sub.testVerdict !== 'AC') return false;
      if (subFilter === 'non-ac' && (sub.testVerdict === 'AC' || sub.testVerdict === 'PENDING'))
        return false;
      if (subFilter === 'pending' && sub.judgeStatus === 'done') return false;
      if (!q) return true;
      return sub.student.toLowerCase().includes(q) || String(sub.id).includes(q);
    });
  }, [countedSubmissions, subFilter, subSearch]);

  const filteredAppeals = useMemo(() => {
    return appeals.filter((a) => {
      if (appealFilter === 'open' && a.status !== 'open') return false;
      if (appealFilter === 'resolved' && a.status === 'open') return false;
      return true;
    });
  }, [appealFilter, appeals]);

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, current: TaTab) {
    const idx = TAB_ORDER.indexOf(current);
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ORDER.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_ORDER.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextTab = TAB_ORDER[nextIdx];
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  async function handleDecideAppeal(appeal: AppealSummary, decision: 'uphold' | 'dismiss') {
    const validated = validateAppealDecisionInput({
      decision,
      reason: decisionReasonByAppeal[appeal.id] ?? '',
      rawMark: newMarkByAppeal[appeal.id] ?? '',
      removeConstraints: removeCodesByAppeal[appeal.id] ?? [],
      hasManualMark: appeal.hasManualMark,
    });
    if (!validated.ok) {
      onError(validated.error);
      return;
    }

    setAppealBusyId(appeal.id);
    try {
      await decideAppeal(token, appeal.id, {
        decision,
        reason: validated.reason,
        newMark: validated.newMark,
        removeConstraints: validated.removeConstraints,
      });
      await Promise.all([loadAppeals(), onRefreshQueue()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to decide appeal');
    } finally {
      setAppealBusyId(null);
    }
  }

  async function handleRejudge(submissionId: number) {
    setRejudgeBusyId(submissionId);
    try {
      await rejudgeSubmission(token, submissionId);
      await onRefreshQueue();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to re-judge submission');
    } finally {
      setRejudgeBusyId(null);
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
    const displayMark = computeSubmissionDisplayMark(sub);
    const hasManualMark = sub.manualMark !== null && sub.manualMark !== undefined;

    return (
      <div key={sub.id} className="verdict-card">
        <div className="verdict-head">
          <div className="toolbar-row">
            <strong className="mono-nums">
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
            {!readOnly && displayMark !== null && (
              <span className="pill pill-accent mono-nums">
                {hasManualMark ? `Adjusted ${displayMark}/10` : `Est. ${displayMark}/10`}
              </span>
            )}
            {readOnly && <span className="pill pill-warn">Superseded (FAQ-02)</span>}
          </div>
          <span className="muted" title={`${sub.submittedAt} UTC`}>
            {formatRelativeTime(sub.submittedAt)} · {sub.submittedAt} UTC
          </span>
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
          {!published && !readOnly && sub.jobStatus === 'failed' && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={rejudgeBusyId === sub.id}
              onClick={() => void handleRejudge(sub.id)}
            >
              {rejudgeBusyId === sub.id ? 'Re-judging...' : 'Re-judge'}
            </button>
          )}
          {published && !readOnly && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => toggleAdjustForm(sub.id, displayMark)}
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
                  required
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
                  required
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
    <div id="taPanel" className="workspace-stack">
      {/* Publish Gate Readiness Card */}
      <section className={`publish-card ${published ? 'is-published' : ''}`}>
        <div className="publish-meta">
          <div className="toolbar-row">
            <strong className="inline-icon-text">
              <ShieldIcon />
              <span>Grade Publishing Gate</span>
            </strong>
            {published ? (
              <span className="pill pill-success">
                Published at {queue?.publishedAt ?? lab.publishedAt}
              </span>
            ) : (
              <span className="pill mono-nums">
                Review progress: {reviewedCount}/{items.length} ({reviewPct}%)
              </span>
            )}
          </div>

          {!published && (
            <>
              <div className="gate-checklist">
                <span className={`gate-check ${lab.deadlinePassed ? 'is-ok' : 'is-wait'}`}>
                  {lab.deadlinePassed ? <CheckCircleIcon /> : <ClockIcon />}
                  <span>
                    {lab.deadlinePassed ? 'Deadline passed' : `Open until ${lab.deadlineAt} UTC`}
                  </span>
                </span>
                <span className={`gate-check ${activeJobsCount === 0 ? 'is-ok' : 'is-wait'}`}>
                  {activeJobsCount === 0 ? <CheckCircleIcon /> : <ClockIcon />}
                  <span>
                    {activeJobsCount === 0
                      ? '0 active/failed jobs'
                      : `${activeJobsCount} job(s) incomplete`}
                  </span>
                </span>
                <span className={`gate-check ${pendingCount === 0 ? 'is-ok' : 'is-wait'}`}>
                  {pendingCount === 0 ? <CheckCircleIcon /> : <ClockIcon />}
                  <span>
                    {pendingCount === 0
                      ? '0 pending reviews'
                      : `${pendingCount} review(s) awaiting TA decision`}
                  </span>
                </span>
              </div>
              {items.length > 0 && (
                <div className="meter-track publish-progress-track">
                  <div
                    className={`meter-fill ${pendingCount === 0 ? 'is-success' : ''}`}
                    style={{ width: `${reviewPct}%` }}
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="toolbar-row">
          <button
            type="button"
            className="btn btn-sm inline-icon-text"
            onClick={() => void onRefreshQueue()}
          >
            <RefreshIcon />
            <span>Refresh queue</span>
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
            ref={(el) => {
              tabRefs.current.queue = el;
            }}
            id="ta-tab-queue"
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            tabIndex={activeTab === 'queue' ? 0 : -1}
            className={`tab-btn ${activeTab === 'queue' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('queue')}
            onKeyDown={(e) => handleTabKeyDown(e, 'queue')}
          >
            <span>Review Queue</span>
            <span className={`pill ${pendingCount > 0 ? 'pill-warn' : ''}`}>{items.length}</span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.submissions = el;
            }}
            id="ta-tab-submissions"
            type="button"
            role="tab"
            aria-selected={activeTab === 'submissions'}
            tabIndex={activeTab === 'submissions' ? 0 : -1}
            className={`tab-btn ${activeTab === 'submissions' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('submissions')}
            onKeyDown={(e) => handleTabKeyDown(e, 'submissions')}
          >
            <span>Counted Submissions</span>
            <span className="pill">{countedSubmissions.length}</span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.appeals = el;
            }}
            id="ta-tab-appeals"
            type="button"
            role="tab"
            aria-selected={activeTab === 'appeals'}
            tabIndex={activeTab === 'appeals' ? 0 : -1}
            className={`tab-btn ${activeTab === 'appeals' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('appeals')}
            onKeyDown={(e) => handleTabKeyDown(e, 'appeals')}
          >
            <span>Appeals</span>
            <span className={`pill ${openAppealsCount > 0 ? 'pill-warn' : ''}`}>
              {openAppealsCount}
            </span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.problem = el;
            }}
            id="ta-tab-problem"
            type="button"
            role="tab"
            aria-selected={activeTab === 'problem'}
            tabIndex={activeTab === 'problem' ? 0 : -1}
            className={`tab-btn ${activeTab === 'problem' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('problem')}
            onKeyDown={(e) => handleTabKeyDown(e, 'problem')}
          >
            <span>Problem &amp; Constraints</span>
          </button>
        </div>

        {/* Review Queue Panel */}
        {activeTab === 'queue' && (
          <div role="tabpanel" aria-labelledby="ta-tab-queue" className="builder-list">
            {items.length > 0 && (
              <div className="filter-bar">
                <div className="search-input-wrap filter-search">
                  <SearchIcon className="search-input-icon" />
                  <input
                    type="search"
                    className="input search-input"
                    aria-label="Search review queue by student or constraint"
                    placeholder="Filter by student, #ID, or constraint..."
                    value={queueSearch}
                    onChange={(e) => setQueueSearch(e.target.value)}
                  />
                </div>
                <div className="filter-chip-row" role="group" aria-label="Filter queue verdicts">
                  {(
                    [
                      ['all', `All (${items.length})`],
                      ['pending', `Needs Review (${pendingCount})`],
                      ['reviewed', `Reviewed (${reviewedCount})`],
                      ['violation', 'Violations'],
                      ['unsure', 'Unsure'],
                      ['sample', '10% Sample'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`chip-btn ${queueFilter === key ? 'is-active' : ''}`}
                      onClick={() => setQueueFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {items.length === 0 ? (
              <div className="empty-state">
                <p className="muted">
                  No flagged violations or unsure verdicts in the review queue for this lab.
                </p>
              </div>
            ) : filteredQueueItems.length === 0 ? (
              <div className="empty-state">
                <p className="muted">No queue items match your current filter.</p>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setQueueFilter('all');
                    setQueueSearch('');
                  }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              filteredQueueItems.map((item) => {
                if (!item.verdictId) {
                  return (
                    <div
                      key={`legacy-${item.id}`}
                      className={`verdict-card ${item.decision ? 'tone-success is-reviewed' : 'tone-warn'}`}
                    >
                      <div className="verdict-head">
                        <div className="toolbar-row">
                          <strong className="mono-nums">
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

        {/* Counted Submissions Panel */}
        {activeTab === 'submissions' && (
          <div role="tabpanel" aria-labelledby="ta-tab-submissions" className="builder-list">
            {countedSubmissions.length > 0 && (
              <>
                <div className="summary-grid">
                  <div className="summary-tile">
                    <span className="summary-label">Counted Students</span>
                    <strong className="summary-value">{countedSubmissions.length}</strong>
                  </div>
                  <div className="summary-tile tile-success">
                    <span className="summary-label">Accepted (AC)</span>
                    <strong className="summary-value">
                      {acCount} ({acRate}%)
                    </strong>
                  </div>
                  <div className="summary-tile">
                    <span className="summary-label">Superseded Attempts</span>
                    <strong className="summary-value">{supersededSubmissions.length}</strong>
                  </div>
                </div>

                <div className="filter-bar">
                  <div className="search-input-wrap filter-search">
                    <SearchIcon className="search-input-icon" />
                    <input
                      type="search"
                      className="input search-input"
                      aria-label="Search counted submissions by student"
                      placeholder="Search student or submission #ID..."
                      value={subSearch}
                      onChange={(e) => setSubSearch(e.target.value)}
                    />
                  </div>
                  <div className="toolbar-row">
                    <div className="filter-chip-row" role="group" aria-label="Filter by verdict">
                      {(
                        [
                          ['all', 'All'],
                          ['AC', 'AC'],
                          ['non-ac', 'Non-AC'],
                          ['pending', 'Pending'],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`chip-btn ${subFilter === key ? 'is-active' : ''}`}
                          onClick={() => setSubFilter(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm inline-icon-text"
                      onClick={() => exportSubmissionsCsv(lab.id, lab.title, countedSubmissions)}
                    >
                      <DownloadIcon />
                      <span>Export CSV</span>
                    </button>
                  </div>
                </div>
              </>
            )}

            {countedSubmissions.length === 0 ? (
              <div className="empty-state">
                <p className="muted">No counted C++ submissions before deadline yet.</p>
              </div>
            ) : filteredSubmissions.length === 0 ? (
              <div className="empty-state">
                <p className="muted">No submissions match your search/filter.</p>
              </div>
            ) : (
              filteredSubmissions.map((sub) => renderSubmissionCard(sub, false))
            )}

            {supersededSubmissions.length > 0 && (
              <details className="superseded-disclosure">
                <summary className="superseded-summary">
                  <span>
                    Superseded Submissions (FAQ-02 — Not Counted) · {supersededSubmissions.length}{' '}
                    attempt(s)
                  </span>
                </summary>
                <div className="builder-list superseded-body">
                  {supersededSubmissions.map((sub) => renderSubmissionCard(sub, true))}
                </div>
              </details>
            )}
          </div>
        )}

        {/* Appeals Panel */}
        {activeTab === 'appeals' && (
          <div role="tabpanel" aria-labelledby="ta-tab-appeals" className="builder-list">
            {appeals.length > 0 && (
              <div className="filter-chip-row" role="group" aria-label="Filter appeals">
                <button
                  type="button"
                  className={`chip-btn ${appealFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setAppealFilter('all')}
                >
                  All ({appeals.length})
                </button>
                <button
                  type="button"
                  className={`chip-btn ${appealFilter === 'open' ? 'is-active' : ''}`}
                  onClick={() => setAppealFilter('open')}
                >
                  Open ({openAppealsCount})
                </button>
                <button
                  type="button"
                  className={`chip-btn ${appealFilter === 'resolved' ? 'is-active' : ''}`}
                  onClick={() => setAppealFilter('resolved')}
                >
                  Resolved ({appeals.length - openAppealsCount})
                </button>
              </div>
            )}

            {loadingAppeals && appeals.length === 0 ? (
              <p className="muted">Loading grade appeals...</p>
            ) : appeals.length === 0 ? (
              <div className="empty-state">
                <p className="muted">No student appeals have been filed for this lab.</p>
              </div>
            ) : filteredAppeals.length === 0 ? (
              <div className="empty-state">
                <p className="muted">No appeals match the selected filter.</p>
              </div>
            ) : (
              filteredAppeals.map((a) => (
                <div key={a.id} className="appeal-card">
                  <div className="verdict-head">
                    <div className="toolbar-row">
                      <strong className="inline-icon-text">
                        <ScaleIcon />
                        <span>
                          Appeal #{a.id} · {a.student ?? `Student #${a.studentId}`} (Submission #
                          {a.submissionId})
                        </span>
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
                        <span className="pill mono-nums">Current mark: {a.currentMark}/10</span>
                      )}
                      {a.hasManualMark && (
                        <span className="pill pill-accent">Manual mark override</span>
                      )}
                    </div>
                    <span className="muted">{a.createdAt} UTC</span>
                  </div>

                  <p className="appeal-body-text">{a.reason}</p>

                  {a.submissionId && (
                    <div className="toolbar-row">
                      <CodeViewer token={token} submissionId={a.submissionId} />
                      <DiffViewer token={token} submissionId={a.submissionId} />
                    </div>
                  )}

                  {a.status !== 'open' ? (
                    <div className="builder-list">
                      <div className="appeal-decision-box">
                        Decided ({a.status}) by <strong>{a.decidedBy ?? 'staff'}</strong>
                        {a.decidedAt ? ` at ${a.decidedAt} UTC` : ''}: {a.decisionReason}
                      </div>
                      {published && a.submissionId && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => toggleAdjustForm(a.submissionId!, a.currentMark)}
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
                    (() => {
                      const formMeta = getAppealUpholdFormMeta(a);
                      return (
                        <div className="login-form appeal-decision-form">
                          {a.deductions && a.deductions.length > 0 && (
                            <fieldset className="deduction-picker" disabled={appealBusyId === a.id}>
                              <legend>{formMeta.deductionsLegend}</legend>
                              {a.deductions.map((d) => (
                                <label key={d.constraintCode}>
                                  <input
                                    type="checkbox"
                                    checked={(removeCodesByAppeal[a.id] ?? []).includes(
                                      d.constraintCode,
                                    )}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setRemoveCodesByAppeal((prev) => {
                                        const rest = (prev[a.id] ?? []).filter(
                                          (code) => code !== d.constraintCode,
                                        );
                                        return {
                                          ...prev,
                                          [a.id]: checked ? [...rest, d.constraintCode] : rest,
                                        };
                                      });
                                    }}
                                  />
                                  <span>
                                    {d.constraintCode} (-{d.deduction}): {d.text}
                                  </span>
                                </label>
                              ))}
                            </fieldset>
                          )}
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
                              <label htmlFor={`appeal-mark-${a.id}`}>{formMeta.markLabel}</label>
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
                              onClick={() => void handleDecideAppeal(a, 'uphold')}
                            >
                              Uphold appeal
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={appealBusyId === a.id}
                              onClick={() => void handleDecideAppeal(a, 'dismiss')}
                            >
                              Dismiss appeal
                            </button>
                          </div>
                        </div>
                      );
                    })()
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Problem & Constraints Panel */}
        {activeTab === 'problem' && (
          <div role="tabpanel" aria-labelledby="ta-tab-problem" className="builder-list">
            <div>
              <h2 className="section-heading">Problem Statement</h2>
              <div id="statement" className="statement-box">
                <MarkdownView
                  source={lab.statement || '(No statement text provided for this lab.)'}
                />
              </div>
            </div>

            <div>
              <h2 className="section-heading">Public Constraints ({lab.constraints.length})</h2>
              {lab.constraints.length === 0 ? (
                <p className="muted">No constraints configured.</p>
              ) : (
                <div
                  className="table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Lab constraints table"
                >
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Code</th>
                        <th scope="col">Rule</th>
                        <th scope="col">Checker</th>
                        <th scope="col">Deduction</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lab.constraints.map((c) => (
                        <tr key={c.code}>
                          <td>
                            <strong className="mono-nums">{c.code}</strong>
                          </td>
                          <td>{c.text}</td>
                          <td>
                            <span
                              className={
                                isBanListRuleText(c.text) ? 'pill pill-accent' : 'pill pill-warn'
                              }
                            >
                              {isBanListRuleText(c.text) ? 'Hard rule (AST)' : 'AI model'}
                            </span>
                          </td>
                          <td className="mono-nums">-{c.deduction} pts</td>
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
