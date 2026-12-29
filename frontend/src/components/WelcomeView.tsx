import { useMemo, useState } from 'react';
import type { LabSummary, MeResponse } from '../types';
import { formatDeadlineCountdown } from '../utils';
import {
  ActivityIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
  PlusIcon,
  ShieldIcon,
  SparklesIcon,
  TerminalIcon,
  UsersIcon,
} from './Icons';

interface WelcomeViewProps {
  me: MeResponse;
  labs: LabSummary[];
  onSelectLab: (labId: number) => void;
  onCreateLab: () => void;
  onOpenAdmin?: () => void;
  onOpenOps?: () => void;
}

export function WelcomeView({
  me,
  labs,
  onSelectLab,
  onCreateLab,
  onOpenAdmin,
  onOpenOps,
}: WelcomeViewProps) {
  const [classFilter, setClassFilter] = useState<number | 'all'>('all');
  const isStaff = me.role !== 'student';

  const openLabs = labs.filter((l) => !l.deadlinePassed && !l.publishedAt);
  const publishedLabs = labs.filter((l) => Boolean(l.publishedAt));
  const pendingTotal = labs.reduce((sum, l) => sum + (l.pendingReviews ?? 0), 0);
  const totalSubmissions = labs.reduce((sum, l) => sum + (l.submissionCount ?? 0), 0);
  const totalSpend = labs.reduce((sum, l) => sum + (l.costSpentUsd ?? 0), 0);
  const classesList =
    me.classDetails ?? me.classes.map((id) => ({ id, code: `Class ${id}`, title: '' }));

  // Student metrics
  const submittedLabsCount = labs.filter((l) => Boolean(l.latestSubmission)).length;
  const gradedMarks = labs
    .map((l) => l.latestSubmission?.mark)
    .filter((m): m is number => typeof m === 'number');
  const avgMark =
    gradedMarks.length > 0
      ? (gradedMarks.reduce((a, b) => a + b, 0) / gradedMarks.length).toFixed(1)
      : null;

  const attentionLabs = useMemo(() => {
    if (isStaff) {
      return labs.filter(
        (l) => (l.pendingReviews ?? 0) > 0 || (!l.publishedAt && l.deadlinePassed),
      );
    }
    return labs.filter((l) => !l.deadlinePassed && !l.publishedAt && !l.latestSubmission);
  }, [isStaff, labs]);

  const displayedLabs = useMemo(() => {
    if (classFilter === 'all') return labs;
    return labs.filter((l) => l.classId === classFilter);
  }, [classFilter, labs]);

  return (
    <div className="workspace-stack">
      {/* Hero Banner */}
      <section className="card welcome-hero">
        <div className="card-header">
          <div className="welcome-hero-copy">
            <div className="welcome-role-line">
              <span className={`pill role-pill role-${me.role}`}>
                {me.role.toUpperCase()} WORKSPACE
              </span>
              {me.email && <span className="muted">{me.email}</span>}
            </div>
            <h1 className="page-title">Welcome back, {me.name}</h1>
            <p className="muted welcome-lead">
              {me.role === 'student'
                ? 'Choose a lab below or from the sidebar to read the specification, write C++17 code with live sandbox judging, and track published grades.'
                : 'Review flagged constraint verdicts, manage student appeals, monitor AI cost caps, and publish verified grades.'}
            </p>
          </div>
          <div className="toolbar-row">
            {isStaff && (
              <button type="button" className="btn btn-primary" onClick={onCreateLab}>
                <PlusIcon />
                <span>New Lab</span>
              </button>
            )}
            {me.role === 'admin' && onOpenAdmin && (
              <button type="button" className="btn" onClick={onOpenAdmin}>
                <UsersIcon />
                <span>Manage Classes</span>
              </button>
            )}
            {me.role === 'admin' && onOpenOps && (
              <button type="button" className="btn" onClick={onOpenOps}>
                <ActivityIcon />
                <span>Ops Telemetry</span>
              </button>
            )}
          </div>
        </div>

        {/* KPI Strip */}
        <div className="summary-grid summary-grid-4">
          <div className="summary-tile">
            <span className="summary-label">Classes</span>
            <strong className="summary-value">{classesList.length}</strong>
            <span className="summary-sub">
              {classesList
                .map((c) => c.code)
                .slice(0, 2)
                .join(', ') || 'No classes assigned'}
              {classesList.length > 2 ? ` +${classesList.length - 2}` : ''}
            </span>
          </div>

          <div className="summary-tile">
            <span className="summary-label">Open Labs</span>
            <strong className="summary-value">{openLabs.length}</strong>
            <span className="summary-sub">
              {publishedLabs.length} published · {labs.length} total
            </span>
          </div>

          {isStaff ? (
            <>
              <div className={`summary-tile ${pendingTotal > 0 ? 'tile-warn' : 'tile-success'}`}>
                <span className="summary-label">Pending Verdicts</span>
                <strong className="summary-value">{pendingTotal}</strong>
                <span className="summary-sub">
                  {pendingTotal > 0 ? 'Awaiting TA sign-off' : 'All review queues clear'}
                </span>
              </div>
              <div className="summary-tile">
                <span className="summary-label">Counted Submissions</span>
                <strong className="summary-value">{totalSubmissions}</strong>
                <span className="summary-sub">AI spend: ${totalSpend.toFixed(4)}</span>
              </div>
            </>
          ) : (
            <>
              <div className="summary-tile">
                <span className="summary-label">Submitted Labs</span>
                <strong className="summary-value">
                  {submittedLabsCount} / {labs.length}
                </strong>
                <span className="summary-sub">
                  {labs.length - submittedLabsCount === 0
                    ? 'All assigned labs attempted'
                    : `${labs.length - submittedLabsCount} not attempted yet`}
                </span>
              </div>
              <div className={`summary-tile ${avgMark !== null ? 'tile-success' : ''}`}>
                <span className="summary-label">Published Average</span>
                <strong className="summary-value">
                  {avgMark !== null ? `${avgMark} / 10` : '—'}
                </strong>
                <span className="summary-sub">
                  {gradedMarks.length > 0
                    ? `Across ${gradedMarks.length} published lab(s)`
                    : 'No published grades yet'}
                </span>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Action Required Callout */}
      {attentionLabs.length > 0 && (
        <section className="card attention-card">
          <div className="card-header">
            <div>
              <h2 className="section-heading inline-icon-text">
                <ClockIcon />
                <span>{isStaff ? 'Needs Staff Attention' : 'Open Labs Not Yet Submitted'}</span>
              </h2>
              <p className="muted">
                {isStaff
                  ? 'Labs with pending TA verdict reviews or closed deadlines ready to publish.'
                  : 'Active assignments accepting C++17 submissions before deadline.'}
              </p>
            </div>
            <span className="pill pill-warn">{attentionLabs.length} item(s)</span>
          </div>

          <div className="attention-list">
            {attentionLabs.slice(0, 4).map((lab) => (
              <button
                key={lab.id}
                type="button"
                className="attention-row"
                onClick={() => onSelectLab(lab.id)}
              >
                <div className="attention-row-main">
                  <strong>
                    #{lab.id} · {lab.title}
                  </strong>
                  <span className="muted">
                    {lab.classCode} · {formatDeadlineCountdown(lab.deadlineAt, lab.deadlinePassed)}
                  </span>
                </div>
                <div className="toolbar-row">
                  {isStaff && (lab.pendingReviews ?? 0) > 0 && (
                    <span className="pill pill-warn">{lab.pendingReviews} pending review</span>
                  )}
                  {isStaff &&
                    (lab.pendingReviews ?? 0) === 0 &&
                    lab.deadlinePassed &&
                    !lab.publishedAt && <span className="pill pill-success">Ready to publish</span>}
                  {!isStaff && <span className="pill pill-accent">Start coding</span>}
                  <ChevronRightIcon />
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Course Labs Grid */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="section-heading">All Course Labs</h2>
            <p className="muted">
              Click any lab card to jump straight into the workspace. Press <kbd>⌘K</kbd> anytime to
              switch labs.
            </p>
          </div>
          {classesList.length > 1 && (
            <div className="filter-chip-row" role="group" aria-label="Filter labs by class">
              <button
                type="button"
                className={`chip-btn ${classFilter === 'all' ? 'is-active' : ''}`}
                onClick={() => setClassFilter('all')}
              >
                All classes
              </button>
              {classesList.map((cls) => (
                <button
                  key={cls.id}
                  type="button"
                  className={`chip-btn ${classFilter === cls.id ? 'is-active' : ''}`}
                  onClick={() => setClassFilter(cls.id)}
                >
                  {cls.code}
                </button>
              ))}
            </div>
          )}
        </div>

        {displayedLabs.length === 0 ? (
          <div className="empty-state">
            <p className="muted">No labs found for this selection.</p>
            {isStaff && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onCreateLab}>
                <PlusIcon />
                <span>Create your first lab</span>
              </button>
            )}
          </div>
        ) : (
          <div className="lab-card-grid">
            {displayedLabs.map((lab) => (
              <button
                key={lab.id}
                type="button"
                className="lab-overview-card"
                onClick={() => onSelectLab(lab.id)}
              >
                <div className="lab-overview-head">
                  <span className="lab-class-tag">{lab.classCode}</span>
                  {lab.publishedAt ? (
                    <span className="pill pill-success">Published</span>
                  ) : lab.deadlinePassed ? (
                    <span className="pill">Closed</span>
                  ) : (
                    <span className="pill pill-accent">Open</span>
                  )}
                </div>

                <div className="lab-overview-title">
                  #{lab.id} · {lab.title}
                </div>

                <div className="lab-overview-meta">
                  <span>{formatDeadlineCountdown(lab.deadlineAt, lab.deadlinePassed)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {lab.constraintCount} constraint{lab.constraintCount === 1 ? '' : 's'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {lab.cpuLimitSec}s / {lab.memoryLimitMb}MB
                  </span>
                </div>

                <div className="lab-overview-foot">
                  <div className="toolbar-row">
                    {isStaff ? (
                      <>
                        <span className="pill">{lab.submissionCount ?? 0} counted</span>
                        {(lab.pendingReviews ?? 0) > 0 && (
                          <span className="pill pill-warn">{lab.pendingReviews} pending</span>
                        )}
                      </>
                    ) : lab.latestSubmission ? (
                      <span
                        className={
                          lab.latestSubmission.testVerdict === 'AC'
                            ? 'pill pill-success'
                            : lab.latestSubmission.testVerdict === 'PENDING'
                              ? 'pill pill-accent'
                              : 'pill pill-danger'
                        }
                      >
                        {lab.latestSubmission.judgeStatus === 'done'
                          ? lab.latestSubmission.testVerdict
                          : lab.latestSubmission.judgeStatus}
                        {lab.latestSubmission.mark !== undefined
                          ? ` · ${lab.latestSubmission.mark}/10`
                          : ''}
                      </span>
                    ) : (
                      <span className="muted">Not submitted yet</span>
                    )}
                  </div>
                  <span className="lab-open-cue inline-icon-text">
                    <span>Open</span>
                    <ChevronRightIcon />
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Compact Pipeline & Human-Gate Policy Strip */}
      <section className="card policy-strip-card">
        <div className="pipeline-strip">
          <div className="pipeline-step">
            <span className="pipeline-icon">
              <TerminalIcon />
            </span>
            <div>
              <strong>1. Isolated C++17 Sandbox</strong>
              <p className="muted">
                Every submission compiles and runs offline under strict CPU &amp; memory caps.
              </p>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-icon">
              <SparklesIcon />
            </span>
            <div>
              <strong>2. AST + Guarded AI Check</strong>
              <p className="muted">
                Hard ban-list rules run deterministically; semantic rules run on PII-stripped code.
              </p>
            </div>
          </div>
          <div className="pipeline-step">
            <span className="pipeline-icon">
              <CheckCircleIcon />
            </span>
            <div>
              <strong>3. Human TA Publish Gate</strong>
              <p className="muted">
                Grades and deductions remain hidden until staff review pending verdicts and publish.
              </p>
            </div>
          </div>
        </div>
        <p className="muted inline-icon-text policy-foot">
          <ShieldIcon />
          <span>
            Only your latest submission before the deadline is counted for grading (FAQ-02).
          </span>
        </p>
      </section>
    </div>
  );
}
