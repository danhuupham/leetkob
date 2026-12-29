import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { apiFetch, createAppeal, isBanListRuleText, streamSubmissionEvents } from '../api';
import type { LabDetail, LabSubmissionsResponse, SubmissionRecord } from '../types';
import {
  copyToClipboard,
  cppDraftStorageKey,
  describeTestVerdict,
  formatRelativeTime,
  getAppealWindowInfo,
} from '../utils';
import { CodeEditor } from './CodeEditor';
import { CodeViewer } from './CodeViewer';
import { DiffViewer } from './DiffViewer';
import {
  BookOpenIcon,
  CheckIcon,
  ColumnsIcon,
  CopyIcon,
  DownloadIcon,
  MaximizeIcon,
  PlayIcon,
  RefreshIcon,
  ScaleIcon,
  ShieldIcon,
  UploadIcon,
} from './Icons';
import { MarkdownView } from './MarkdownView';

interface StudentWorkspaceProps {
  token: string;
  studentId: number;
  lab: LabDetail;
  onStatus: (message: string, tone: 'info' | 'success' | 'error') => void;
  onSubmissionSettled: () => Promise<void>;
}

type LayoutMode = 'split' | 'editor' | 'statement';

const MAX_CODE_BYTES = 65_536;
const MAX_UPLOAD_BYTES = 256 * 1024;
const MAX_APPEAL_CHARS = 2000;

const STARTER_CPP = `#include <iostream>

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  return 0;
}
`;

function loadDraft(studentId: number, labId: number): string {
  try {
    return window.localStorage.getItem(cppDraftStorageKey(studentId, labId)) ?? '';
  } catch {
    return '';
  }
}

function saveDraft(studentId: number, labId: number, value: string): void {
  try {
    const key = cppDraftStorageKey(studentId, labId);
    if (value.trim()) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function StudentWorkspace({
  token,
  studentId,
  lab,
  onStatus,
  onSubmissionSettled,
}: StudentWorkspaceProps) {
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('split');
  const [code, setCode] = useState(() => loadDraft(studentId, lab.id));
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [appealReason, setAppealReason] = useState('');
  const [submittingAppeal, setSubmittingAppeal] = useState(false);

  const settledRef = useRef(onSubmissionSettled);
  settledRef.current = onSubmissionSettled;
  const historySeqRef = useRef(0);

  const codeBytes = new TextEncoder().encode(code).length;
  const bytePct = Math.min(100, (codeBytes / MAX_CODE_BYTES) * 100);
  const editorLocked = Boolean(lab.publishedAt) || Boolean(lab.deadlinePassed);

  async function fetchHistory(selectId?: number) {
    const seq = ++historySeqRef.current;
    setLoadingHistory(true);
    try {
      const data = await apiFetch<LabSubmissionsResponse>(
        token,
        'GET',
        `/api/labs/${lab.id}/submissions`,
      );
      if (historySeqRef.current !== seq) return;
      setSubmissions(data.submissions);
      if (selectId !== undefined) {
        setSelectedId(selectId);
      } else if (data.submissions.length > 0) {
        setSelectedId((prev) =>
          prev && data.submissions.some((s) => s.id === prev) ? prev : data.submissions[0].id,
        );
      } else {
        setSelectedId(null);
      }
    } catch (err) {
      if (historySeqRef.current !== seq) return;
      onStatus(err instanceof Error ? err.message : 'Failed to load submission history.', 'error');
    } finally {
      if (historySeqRef.current === seq) {
        setLoadingHistory(false);
      }
    }
  }

  useEffect(() => {
    setCode(loadDraft(studentId, lab.id));
    setDraftSavedAt(null);
    setSubmissions([]);
    setSelectedId(null);
    setAppealReason('');
    void fetchHistory();
    return () => {
      historySeqRef.current += 1;
    };
  }, [lab.id, studentId, token]);

  // Debounced draft autosave per student + lab
  useEffect(() => {
    if (editorLocked) return;
    const timer = setTimeout(() => {
      saveDraft(studentId, lab.id, code);
      if (code.trim()) {
        setDraftSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } else {
        setDraftSavedAt(null);
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [code, editorLocked, lab.id, studentId]);

  const activeSub =
    submissions.find((s) => s.id === selectedId) ??
    (submissions.length > 0 ? submissions[0] : null);
  const activeSubId = activeSub?.id ?? null;

  const shouldStream = Boolean(
    activeSub && activeSub.judgeStatus !== 'done' && activeSub.jobStatus !== 'failed',
  );

  useEffect(() => {
    if (activeSubId === null || !shouldStream) return;
    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const applyUpdate = (
      updated: Partial<SubmissionRecord> & { id: number },
      refreshAfter = false,
    ) => {
      if (cancelled) return;
      setSubmissions((prev) =>
        prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row)),
      );
      if (refreshAfter) {
        void apiFetch<SubmissionRecord>(token, 'GET', `/api/submissions/${activeSubId}`)
          .then((full) => {
            if (!cancelled) {
              setSubmissions((prev) =>
                prev.map((row) => (row.id === full.id ? { ...row, ...full } : row)),
              );
            }
            return settledRef.current();
          })
          .catch(() => settledRef.current());
      }
    };

    const startFallbackPoll = () => {
      if (cancelled) return;
      fallbackTimer = setTimeout(() => {
        void apiFetch<SubmissionRecord>(token, 'GET', `/api/submissions/${activeSubId}`)
          .then((updated) => {
            if (cancelled) return;
            const terminal = updated.judgeStatus === 'done' || updated.jobStatus === 'failed';
            applyUpdate(updated, terminal);
            if (!terminal) startFallbackPoll();
          })
          .catch(() => startFallbackPoll());
      }, 1500);
    };

    const stopSse = streamSubmissionEvents(token, activeSubId, {
      onStatus: (ev) => {
        applyUpdate({
          id: ev.id,
          judgeStatus: ev.judgeStatus,
          jobStatus: ev.jobStatus,
          testVerdict: ev.testVerdict,
          testResults: ev.testResults,
        });
      },
      onDone: (ev) => {
        applyUpdate(
          {
            id: ev.id,
            judgeStatus: ev.judgeStatus,
            jobStatus: ev.jobStatus,
            testVerdict: ev.testVerdict,
            testResults: ev.testResults,
          },
          true,
        );
      },
      onError: () => {
        startFallbackPoll();
      },
    });

    return () => {
      cancelled = true;
      stopSse();
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
    };
  }, [activeSubId, shouldStream, token]);

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      onStatus('File is too large (max 256 KB for editor preview; 64 KB to submit).', 'error');
      e.target.value = '';
      return;
    }
    const content = await file.text();
    setCode(content);
    onStatus(`Loaded ${file.name} into editor`, 'info');
    e.target.value = '';
  }

  function handleDownloadCpp() {
    const blob = new Blob([code || STARTER_CPP], { type: 'text/x-c++src;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lab-${lab.id}-solution.cpp`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopyEditor() {
    if (!code) return;
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    }
  }

  async function handleSubmit() {
    if (submitting || editorLocked) return;
    if (!code.trim()) {
      onStatus('Write or upload C++ source code before submitting.', 'error');
      return;
    }
    if (codeBytes > MAX_CODE_BYTES) {
      onStatus('Code exceeds 65,536 byte limit.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const created = await apiFetch<{ id: number; status: string }>(
        token,
        'POST',
        `/api/labs/${lab.id}/submissions`,
        { code },
      );
      onStatus(`Submitted attempt #${created.id} (${created.status})`, 'success');
      const optimistic: SubmissionRecord = {
        id: created.id,
        labId: lab.id,
        judgeStatus: 'queued',
        status: 'queued',
        jobStatus: 'queued',
        counted: true,
        testVerdict: 'PENDING',
        testResults: [],
        submittedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
        code,
      };
      setSubmissions((prev) => [optimistic, ...prev.filter((row) => row.id !== created.id)]);
      setSelectedId(created.id);
      void fetchHistory(created.id);
      void onSubmissionSettled();
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Submission failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitAppeal(e: FormEvent) {
    e.preventDefault();
    if (!activeSub) return;
    const trimmed = appealReason.trim();
    if (!trimmed) {
      onStatus('Explain why you are appealing this grade before submitting.', 'error');
      return;
    }
    setSubmittingAppeal(true);
    try {
      await createAppeal(token, activeSub.id, trimmed);
      setAppealReason('');
      onStatus(`Submitted grade appeal for attempt #${activeSub.id}.`, 'success');
      await fetchHistory(activeSub.id);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to submit appeal.', 'error');
    } finally {
      setSubmittingAppeal(false);
    }
  }

  async function handleRefreshActive() {
    if (!activeSub) return;
    try {
      const updated = await apiFetch<SubmissionRecord>(
        token,
        'GET',
        `/api/submissions/${activeSub.id}`,
      );
      setSubmissions((prev) =>
        prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row)),
      );
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Refresh failed.', 'error');
    }
  }

  const passedTests = activeSub
    ? activeSub.testResults.filter((t) => t.verdict === 'AC').length
    : 0;
  const totalTests = activeSub ? activeSub.testResults.length : 0;
  const appealWindow = getAppealWindowInfo(lab.publishedAt);
  const totalPossibleDeduction = lab.constraints.reduce((sum, c) => sum + c.deduction, 0);

  return (
    <div className="workspace-stack">
      {/* Workspace View Switcher Bar */}
      <div className="ide-mode-bar">
        <span className="muted">Workspace layout</span>
        <div className="segmented" role="group" aria-label="Workspace layout mode">
          <button
            type="button"
            className={`inline-icon-text ${layoutMode === 'split' ? 'is-active' : ''}`}
            onClick={() => setLayoutMode('split')}
          >
            <ColumnsIcon />
            <span>Split View</span>
          </button>
          <button
            type="button"
            className={`inline-icon-text ${layoutMode === 'statement' ? 'is-active' : ''}`}
            onClick={() => setLayoutMode('statement')}
          >
            <BookOpenIcon />
            <span>Wide Problem</span>
          </button>
          <button
            type="button"
            className={`inline-icon-text ${layoutMode === 'editor' ? 'is-active' : ''}`}
            onClick={() => setLayoutMode('editor')}
          >
            <MaximizeIcon />
            <span>Focus Editor</span>
          </button>
        </div>
      </div>

      <div id="studentPanel" className={`student-grid layout-${layoutMode}`}>
        {/* Problem Statement & Constraints */}
        <div className="builder-list">
          <section className="card">
            <div className="builder-header">
              <h2 className="section-heading">Problem Statement</h2>
              <span className="pill">C++17</span>
            </div>
            <div id="statement" className="statement-box">
              <MarkdownView source={lab.statement || '(No problem statement provided yet.)'} />
            </div>

            <div className="builder-header">
              <h2 className="section-heading">Public Constraints ({lab.constraints.length})</h2>
              {lab.constraints.length > 0 && (
                <span className="muted mono-nums">Up to -{totalPossibleDeduction} pts total</span>
              )}
            </div>

            {lab.constraints.length === 0 ? (
              <p className="muted">No constraint deductions declared for this lab.</p>
            ) : (
              <div
                className="table-wrap"
                tabIndex={0}
                role="region"
                aria-label="Public lab constraints"
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Code</th>
                      <th scope="col">Requirement</th>
                      <th scope="col">Penalty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lab.constraints.map((c) => {
                      const isHard = isBanListRuleText(c.text);
                      return (
                        <tr key={c.code}>
                          <td>
                            <strong className="mono-nums">{c.code}</strong>
                          </td>
                          <td>
                            <div className="constraint-rule-text">{c.text}</div>
                            <span className={`pill ${isHard ? 'pill-accent' : 'pill-warn'}`}>
                              {isHard ? 'Syntax AST rule' : 'Semantic constraint'}
                            </span>
                          </td>
                          <td>
                            <span className="pill pill-danger mono-nums">-{c.deduction} pts</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {lab.reviewNotice && (
              <div id="reviewNotice" className="notice-box inline-icon-text">
                <ShieldIcon className="notice-icon" />
                <span>{lab.reviewNotice}</span>
              </div>
            )}
          </section>
        </div>

        {/* C++ Editor & Submission Results */}
        <div className="builder-list">
          <section className="card editor-card">
            <div className="builder-header">
              <div className="toolbar-row">
                <label htmlFor="code" className="section-heading">
                  C++17 Solution Editor
                </label>
                {draftSavedAt && !editorLocked && (
                  <span className="pill">Draft saved {draftSavedAt}</span>
                )}
              </div>
              <div className="toolbar-row">
                <label className="btn btn-sm file-btn">
                  <UploadIcon />
                  <span>Upload .cpp</span>
                  <input
                    type="file"
                    accept=".cpp,.cc,.cxx,.c++,.txt"
                    disabled={editorLocked}
                    onChange={(e) => void handleFileUpload(e)}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={editorLocked}
                  onClick={() => setCode(STARTER_CPP)}
                >
                  Starter template
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleCopyEditor()}
                  disabled={!code}
                >
                  {copiedCode ? <CheckIcon /> : <CopyIcon />}
                  <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleDownloadCpp}
                  title="Download current solution as .cpp"
                >
                  <DownloadIcon />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={editorLocked || !code}
                  onClick={() => setCode('')}
                >
                  Clear
                </button>
              </div>
            </div>

            <CodeEditor
              id="code"
              value={code}
              onChange={setCode}
              ariaLabel="C++17 Solution Editor"
              placeholder="// Paste, type, or drop a .cpp file here..."
              disabled={editorLocked}
              onShortcutSubmit={() => void handleSubmit()}
              onFileDrop={(content, name) => {
                setCode(content);
                onStatus(`Loaded ${name} into editor`, 'info');
              }}
              onFileDropError={(msg) => onStatus(msg, 'error')}
            />

            {lab.deadlinePassed && !lab.publishedAt && (
              <div className="notice-box notice-warn">
                Submission deadline has passed — new submissions are closed while TAs finish
                grading.
              </div>
            )}

            <div className="editor-submit-bar">
              <div className="byte-meter">
                <div className="byte-meter-head">
                  <span
                    className={codeBytes > MAX_CODE_BYTES ? 'pill pill-danger' : 'muted mono-nums'}
                  >
                    {codeBytes.toLocaleString()} / {MAX_CODE_BYTES.toLocaleString()} bytes
                  </span>
                </div>
                <div className="meter-track">
                  <div
                    className={`meter-fill ${codeBytes > MAX_CODE_BYTES ? 'is-danger' : bytePct > 80 ? 'is-warn' : ''}`}
                    style={{ width: `${Math.min(100, bytePct)}%` }}
                  />
                </div>
              </div>

              <button
                id="submit"
                type="button"
                className="btn btn-primary"
                disabled={submitting || codeBytes > MAX_CODE_BYTES || editorLocked}
                onClick={() => void handleSubmit()}
              >
                <PlayIcon />
                <span>{submitting ? 'Submitting...' : 'Submit C++'}</span>
              </button>
            </div>
          </section>

          {/* Active Submission Result */}
          <section className="card">
            <div className="builder-header">
              <div className="toolbar-row">
                <h2 className="section-heading">Submission Result</h2>
                {shouldStream && (
                  <span className="pill pill-accent live-pill">
                    <span className="live-dot" aria-hidden="true" />
                    <span>Live SSE</span>
                  </span>
                )}
              </div>
              {activeSub && (
                <button
                  type="button"
                  className="btn btn-sm inline-icon-text"
                  onClick={() => void handleRefreshActive()}
                >
                  <RefreshIcon />
                  <span>Refresh</span>
                </button>
              )}
            </div>

            {loadingHistory && submissions.length === 0 ? (
              <div className="skeleton-stack" aria-busy="true">
                <div className="skeleton-card" />
              </div>
            ) : !activeSub ? (
              <div className="empty-state">
                <p className="muted">
                  You have not submitted a solution to this lab yet. Write your C++17 solution above
                  and press <strong>Submit C++</strong> to run it in the sandbox.
                </p>
              </div>
            ) : (
              <div className="builder-list">
                <div className="stepper-box">
                  <div className="stepper">
                    <strong>Attempt #{activeSub.id}</strong>
                    <span
                      className={
                        activeSub.judgeStatus === 'queued'
                          ? 'pill pill-accent'
                          : 'pill pill-step-done'
                      }
                    >
                      1. Queued
                    </span>
                    <span className="stepper-arrow" aria-hidden="true">
                      →
                    </span>
                    <span
                      className={
                        activeSub.judgeStatus === 'running'
                          ? 'pill pill-accent'
                          : activeSub.judgeStatus === 'done'
                            ? 'pill pill-step-done'
                            : 'pill'
                      }
                    >
                      2. Sandbox Judge
                    </span>
                    <span className="stepper-arrow" aria-hidden="true">
                      →
                    </span>
                    <span
                      className={
                        activeSub.jobStatus === 'failed'
                          ? 'pill pill-danger'
                          : activeSub.judgeStatus === 'done'
                            ? 'pill pill-success'
                            : 'pill'
                      }
                    >
                      3. {activeSub.jobStatus === 'failed' ? 'Job Failed' : 'Done'}
                    </span>
                    <span
                      className={
                        activeSub.testVerdict === 'AC'
                          ? 'pill pill-success'
                          : activeSub.testVerdict === 'PENDING'
                            ? 'pill pill-accent'
                            : 'pill pill-danger'
                      }
                    >
                      {activeSub.testVerdict}
                    </span>
                    {activeSub.counted && (
                      <span className="pill pill-accent">Counted for grade</span>
                    )}
                  </div>
                  <p className="muted stepper-desc">
                    {describeTestVerdict(activeSub.testVerdict)} · Submitted{' '}
                    {formatRelativeTime(activeSub.submittedAt)} ({activeSub.submittedAt} UTC)
                  </p>
                </div>

                {totalTests > 0 && (
                  <div className="test-results-block">
                    <div className="builder-header">
                      <span className="sidebar-label">Hidden Test Cases</span>
                      <span className="muted mono-nums">
                        {passedTests} / {totalTests} passed
                      </span>
                    </div>
                    <div className="meter-track">
                      <div
                        className={`meter-fill ${passedTests === totalTests ? 'is-success' : 'is-danger'}`}
                        style={{ width: `${Math.round((passedTests / totalTests) * 100)}%` }}
                      />
                    </div>
                    <div className="test-grid">
                      {activeSub.testResults.map((t) => (
                        <span
                          key={t.ordinal}
                          className={
                            t.verdict === 'AC'
                              ? 'pill pill-success test-pill'
                              : 'pill pill-danger test-pill'
                          }
                        >
                          Test #{t.ordinal}: {t.verdict}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {!lab.publishedAt ? (
                  <div className="notice-box">
                    Grades and constraint review details remain hidden until the TA publishes
                    results after the deadline.
                  </div>
                ) : !activeSub.counted ? (
                  <div className="notice-box">
                    Not counted for grade — only your latest submission before the deadline is
                    graded (FAQ-02).
                  </div>
                ) : activeSub.mark === undefined ? (
                  <div className="notice-box">Grade breakdown unavailable for this submission.</div>
                ) : (
                  <div className="builder-list">
                    <div
                      className={`mark-banner ${activeSub.mark >= 8 ? 'is-high' : activeSub.mark >= 5 ? 'is-mid' : 'is-low'}`}
                    >
                      <div>
                        <span className="mark-label">Published Final Mark</span>
                        <div className="mark-progress-wrap">
                          <div className="meter-track mark-track">
                            <div
                              className="meter-fill is-success"
                              style={{ width: `${Math.min(100, (activeSub.mark / 10) * 100)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                      <span className="mark-score mono-nums">{activeSub.mark} / 10</span>
                    </div>

                    {activeSub.manualReason && (
                      <div className="notice-box">
                        <strong>TA note:</strong> {activeSub.manualReason}
                      </div>
                    )}

                    {activeSub.adjustments && activeSub.adjustments.length > 0 && (
                      <div className="adjustment-card">
                        <strong>Grade Adjustment History</strong>
                        <ul className="timeline-list">
                          {activeSub.adjustments.map((adj) => (
                            <li key={adj.id}>
                              <span className="mono-nums">
                                {adj.oldMark !== null ? `${adj.oldMark} → ` : ''}
                                <strong>{adj.newMark}/10</strong>
                              </span>{' '}
                              by <strong>{adj.actor}</strong> · {adj.createdAt} UTC — {adj.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {activeSub.deductions && activeSub.deductions.length > 0 ? (
                      <div className="deductions-list">
                        <span className="sidebar-label">Confirmed Constraint Deductions</span>
                        {activeSub.deductions.map((d) => (
                          <div key={d.constraintCode} className="deduction-card">
                            <div className="verdict-head">
                              <strong>
                                {d.constraintCode} (-{d.deduction} pts)
                              </strong>
                              <span className="pill pill-danger mono-nums">-{d.deduction} pts</span>
                            </div>
                            <p className="muted" style={{ margin: 0 }}>
                              {d.text}
                            </p>
                            {d.evidence.length > 0 && (
                              <div className="evidence-box">
                                {d.evidence.map((ev, idx) => (
                                  <div key={`${ev.line}-${idx}`}>
                                    L{ev.line}: {ev.text}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : activeSub.testVerdict === 'AC' && activeSub.mark === 10 ? (
                      <p className="muted">No constraint deductions — full score achieved.</p>
                    ) : null}

                    <div className="toolbar-row">
                      {activeSub.code !== undefined && (
                        <CodeViewer
                          token={token}
                          submissionId={activeSub.id}
                          initialCode={activeSub.code}
                          highlightLines={activeSub.deductions?.flatMap((d) => d.evidence) ?? []}
                        />
                      )}
                      <DiffViewer token={token} submissionId={activeSub.id} />
                    </div>

                    {activeSub.appeal ? (
                      <div className="appeal-card">
                        <div className="verdict-head">
                          <strong className="inline-icon-text">
                            <ScaleIcon />
                            <span>Grade Appeal #{activeSub.appeal.id}</span>
                          </strong>
                          <span
                            className={
                              activeSub.appeal.status === 'open'
                                ? 'pill pill-warn'
                                : activeSub.appeal.status === 'upheld'
                                  ? 'pill pill-success'
                                  : 'pill'
                            }
                          >
                            {activeSub.appeal.status}
                          </span>
                        </div>
                        <p className="appeal-body-text">{activeSub.appeal.reason}</p>
                        {activeSub.appeal.decisionReason && (
                          <div className="appeal-decision-box">
                            <strong>
                              Staff decision ({activeSub.appeal.status})
                              {activeSub.appeal.decidedBy
                                ? ` by ${activeSub.appeal.decidedBy}`
                                : ''}
                            </strong>
                            {activeSub.appeal.decidedAt && (
                              <span className="muted"> · {activeSub.appeal.decidedAt} UTC</span>
                            )}
                            <p style={{ margin: '0.25rem 0 0' }}>
                              {activeSub.appeal.decisionReason}
                            </p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <form className="appeal-card" onSubmit={(e) => void handleSubmitAppeal(e)}>
                        <div className="verdict-head">
                          <label htmlFor="appealReason" className="field-label inline-icon-text">
                            <ScaleIcon />
                            <span>Request Grade Re-evaluation</span>
                          </label>
                          {appealWindow && (
                            <span className={`pill ${appealWindow.open ? 'pill-accent' : 'pill'}`}>
                              {appealWindow.label}
                            </span>
                          )}
                        </div>
                        <div className="field-group">
                          <textarea
                            id="appealReason"
                            rows={3}
                            maxLength={MAX_APPEAL_CHARS}
                            value={appealReason}
                            onChange={(e) => setAppealReason(e.target.value)}
                            placeholder="Cite the specific constraint deduction and code lines within 7 days of publish (FAQ-13)"
                            disabled={submittingAppeal || appealWindow?.open === false}
                          />
                        </div>
                        <div className="builder-header">
                          <span className="muted mono-nums">
                            {appealReason.length} / {MAX_APPEAL_CHARS} chars · One appeal per
                            submission
                          </span>
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={submittingAppeal || appealWindow?.open === false}
                          >
                            {submittingAppeal ? 'Submitting appeal...' : 'Submit appeal'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}

                {(!lab.publishedAt || !activeSub.counted) && (
                  <div className="toolbar-row">
                    {activeSub.code !== undefined && (
                      <CodeViewer
                        token={token}
                        submissionId={activeSub.id}
                        initialCode={activeSub.code}
                      />
                    )}
                    <DiffViewer token={token} submissionId={activeSub.id} />
                  </div>
                )}
              </div>
            )}

            {submissions.length > 0 && (
              <div className="builder-list attempts-section">
                <span className="sidebar-label">Your Attempts ({submissions.length})</span>
                <div className="history-list">
                  {submissions.map((sub) => (
                    <div
                      key={sub.id}
                      className={`history-item ${activeSub?.id === sub.id ? 'is-selected' : ''}`}
                    >
                      <div className="toolbar-row">
                        <button
                          type="button"
                          className={`btn btn-sm ${activeSub?.id === sub.id ? 'btn-primary' : ''}`}
                          onClick={() => setSelectedId(sub.id)}
                        >
                          #{sub.id}
                        </button>
                        <span
                          className={
                            sub.testVerdict === 'AC'
                              ? 'pill pill-success'
                              : sub.testVerdict === 'PENDING'
                                ? 'pill pill-accent'
                                : 'pill pill-danger'
                          }
                        >
                          {sub.judgeStatus === 'done' ? sub.testVerdict : sub.judgeStatus}
                        </span>
                        {sub.counted && <span className="pill pill-accent">Counted</span>}
                        {sub.mark !== undefined && (
                          <span className="pill pill-success mono-nums">{sub.mark}/10</span>
                        )}
                        <span className="muted" title={`${sub.submittedAt} UTC`}>
                          {formatRelativeTime(sub.submittedAt)}
                        </span>
                      </div>

                      {sub.code && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={editorLocked}
                          onClick={() => {
                            setCode(sub.code ?? '');
                            onStatus(`Loaded attempt #${sub.id} into editor`, 'info');
                          }}
                        >
                          Load in editor
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
