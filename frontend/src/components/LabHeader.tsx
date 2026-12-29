import type { LabDetail, UserRole } from '../types';
import { formatDeadlineCountdown } from '../utils';
import { ChevronRightIcon, ClockIcon, TerminalIcon } from './Icons';

interface LabHeaderProps {
  lab: LabDetail;
  role: UserRole;
  costSpentUsd?: number;
  onNavigateHome?: () => void;
}

const LAB_AI_CAP_USD = 0.5;

export function LabHeader({ lab, role, costSpentUsd, onNavigateHome }: LabHeaderProps) {
  const isStaff = role !== 'student';
  const spent = costSpentUsd ?? lab.costSpentUsd;
  const spendPct = spent !== undefined ? Math.min(100, (spent / LAB_AI_CAP_USD) * 100) : 0;
  const countdown = formatDeadlineCountdown(lab.deadlineAt, lab.deadlinePassed);

  return (
    <section className="card lab-header-card">
      <div className="lab-header-top">
        <div className="lab-header-main">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            {onNavigateHome ? (
              <button type="button" className="breadcrumb-link" onClick={onNavigateHome}>
                Labs
              </button>
            ) : (
              <span>Labs</span>
            )}
            <ChevronRightIcon />
            <span>{lab.classCode ?? `Class ${lab.classId}`}</span>
            {lab.classTitle && <span className="breadcrumb-class-title">({lab.classTitle})</span>}
          </nav>

          <h1 id="labTitle" className="page-title">
            Lab #{lab.id}: {lab.title}
          </h1>

          <div id="labDeadline" className="lab-meta-row muted">
            <span className="inline-icon-text">
              <ClockIcon />
              <span>
                <strong>{countdown}</strong> · Deadline: {lab.deadlineAt} UTC
              </span>
            </span>
            <span className="meta-sep" aria-hidden="true">
              ·
            </span>
            <span className="inline-icon-text">
              <TerminalIcon />
              <span>
                g++ C++17 · {lab.cpuLimitSec}s CPU · {lab.memoryLimitMb} MB RAM
              </span>
            </span>
          </div>
        </div>

        <div className="lab-header-badges">
          {lab.publishedAt ? (
            <span className="pill pill-success">Published {lab.publishedAt} UTC</span>
          ) : lab.deadlinePassed ? (
            <span className="pill">Deadline passed</span>
          ) : (
            <span className="pill pill-accent">Accepting submissions</span>
          )}

          {isStaff && spent !== undefined && (
            <div className="spend-meter" title={`AI Spend: $${spent.toFixed(4)} of $0.50 cap`}>
              <div className="spend-meter-head">
                <span>AI Budget</span>
                <strong className="mono-nums">
                  ${spent.toFixed(4)} / ${LAB_AI_CAP_USD.toFixed(2)}
                </strong>
              </div>
              <div className="meter-track">
                <div
                  className={`meter-fill ${spendPct >= 90 ? 'is-danger' : spendPct >= 70 ? 'is-warn' : ''}`}
                  style={{ width: `${Math.max(spendPct > 0 ? 4 : 0, spendPct)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
