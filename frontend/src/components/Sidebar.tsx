import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { LabSummary, MeResponse } from '../types';
import { formatDeadlineCountdown } from '../utils';
import { PlusIcon, SearchIcon, XIcon } from './Icons';

interface SidebarProps {
  me: MeResponse;
  labs: LabSummary[];
  activeLabId: number | null;
  activeView: 'welcome' | 'lab' | 'create';
  loadingLabs: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onSelectLab: (labId: number) => void;
  onOpenCreate: () => void;
  onOpenOverview: () => void;
}

type SidebarFilter = 'all' | 'open' | 'attention' | 'published';

export function Sidebar({
  me,
  labs,
  activeLabId,
  activeView,
  loadingLabs,
  mobileOpen = false,
  onCloseMobile,
  onSelectLab,
  onOpenCreate,
  onOpenOverview,
}: SidebarProps) {
  const [lookupId, setLookupId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const isStaff = me.role !== 'student';

  const filteredLabs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return labs.filter((lab) => {
      if (filter === 'open' && (lab.publishedAt || lab.deadlinePassed)) return false;
      if (filter === 'published' && !lab.publishedAt) return false;
      if (filter === 'attention') {
        if (isStaff && (lab.pendingReviews ?? 0) === 0) return false;
        if (!isStaff && !lab.latestSubmission) return false;
      }
      if (!q) return true;
      return (
        lab.title.toLowerCase().includes(q) ||
        lab.classCode.toLowerCase().includes(q) ||
        String(lab.id).includes(q)
      );
    });
  }, [filter, isStaff, labs, searchQuery]);

  const groupedByClass = useMemo(() => {
    const groups = new Map<string, { code: string; title: string; items: LabSummary[] }>();
    for (const lab of filteredLabs) {
      const key = `${lab.classId}`;
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(lab);
      } else {
        groups.set(key, { code: lab.classCode, title: lab.classTitle, items: [lab] });
      }
    }
    return Array.from(groups.values());
  }, [filteredLabs]);

  const multiClass = groupedByClass.length > 1;
  const totalPending = labs.reduce((sum, l) => sum + (l.pendingReviews ?? 0), 0);

  function handleLookup(e: FormEvent) {
    e.preventDefault();
    const parsed = Number(lookupId.trim());
    if (!Number.isInteger(parsed) || parsed < 1) return;
    onSelectLab(parsed);
    setLookupId('');
    onCloseMobile?.();
  }

  function selectLabAndClose(id: number) {
    onSelectLab(id);
    onCloseMobile?.();
  }

  return (
    <>
      {mobileOpen && (
        <div className="sidebar-backdrop" aria-hidden="true" onClick={() => onCloseMobile?.()} />
      )}

      <aside className={`sidebar ${mobileOpen ? 'is-mobile-open' : ''}`} aria-label="Course Labs">
        <div className="sidebar-mobile-head">
          <span className="sidebar-label">Course Navigation</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm icon-btn"
            aria-label="Close navigation menu"
            onClick={() => onCloseMobile?.()}
          >
            <XIcon />
          </button>
        </div>

        <div className="sidebar-top-actions">
          <button
            type="button"
            className={`sidebar-overview-btn ${activeView === 'welcome' ? 'is-active' : ''}`}
            aria-current={activeView === 'welcome' ? 'page' : undefined}
            onClick={() => {
              onOpenOverview();
              onCloseMobile?.();
            }}
          >
            <span>Workspace Overview</span>
            <span className="pill">{labs.length}</span>
          </button>

          {isStaff && (
            <button
              type="button"
              className="btn btn-primary sidebar-create-btn"
              aria-current={activeView === 'create' ? 'page' : undefined}
              onClick={() => {
                onOpenCreate();
                onCloseMobile?.();
              }}
            >
              <PlusIcon />
              <span>New Lab</span>
            </button>
          )}
        </div>

        {labs.length > 1 && (
          <div className="sidebar-controls">
            <div className="search-input-wrap">
              <SearchIcon className="search-input-icon" />
              <input
                type="search"
                className="input search-input"
                aria-label="Filter labs"
                placeholder="Search labs..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="filter-chip-row" role="group" aria-label="Filter labs by status">
              <button
                type="button"
                className={`chip-btn ${filter === 'all' ? 'is-active' : ''}`}
                onClick={() => setFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                className={`chip-btn ${filter === 'open' ? 'is-active' : ''}`}
                onClick={() => setFilter('open')}
              >
                Open
              </button>
              <button
                type="button"
                className={`chip-btn ${filter === 'attention' ? 'is-active' : ''}`}
                onClick={() => setFilter('attention')}
              >
                {isStaff ? `Pending${totalPending > 0 ? ` (${totalPending})` : ''}` : 'Submitted'}
              </button>
              <button
                type="button"
                className={`chip-btn ${filter === 'published' ? 'is-active' : ''}`}
                onClick={() => setFilter('published')}
              >
                Published
              </button>
            </div>
          </div>
        )}

        <div className="sidebar-section sidebar-labs-scroll">
          <div className="sidebar-section-head">
            <p className="sidebar-label">Your Labs ({filteredLabs.length})</p>
            {(searchQuery || filter !== 'all') && (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setSearchQuery('');
                  setFilter('all');
                }}
              >
                Reset
              </button>
            )}
          </div>

          {loadingLabs && labs.length === 0 ? (
            <div className="skeleton-stack" aria-busy="true" aria-label="Loading labs">
              <div className="skeleton-card" />
              <div className="skeleton-card" />
              <div className="skeleton-card" />
            </div>
          ) : labs.length === 0 ? (
            <p className="muted">No labs available in your classes yet.</p>
          ) : filteredLabs.length === 0 ? (
            <p className="muted">No labs match the current filter.</p>
          ) : (
            <div className="sidebar-groups">
              {groupedByClass.map((group) => (
                <div key={group.code} className="sidebar-group">
                  {multiClass && (
                    <div className="sidebar-class-divider" title={group.title || group.code}>
                      <span>{group.code}</span>
                      <span className="muted">{group.items.length}</span>
                    </div>
                  )}
                  <div className="lab-nav-list">
                    {group.items.map((lab) => {
                      const isSelected = activeView === 'lab' && activeLabId === lab.id;
                      const dotTone = lab.publishedAt
                        ? 'dot-success'
                        : lab.deadlinePassed
                          ? 'dot-muted'
                          : 'dot-accent';
                      return (
                        <button
                          key={lab.id}
                          type="button"
                          className={`lab-nav-item ${isSelected ? 'is-active' : ''}`}
                          aria-current={isSelected ? 'page' : undefined}
                          onClick={() => selectLabAndClose(lab.id)}
                        >
                          <div className="lab-nav-top">
                            <span className="lab-nav-title-row">
                              <span className={`status-dot ${dotTone}`} aria-hidden="true" />
                              <span className="lab-nav-title">
                                #{lab.id} · {lab.title}
                              </span>
                            </span>
                            {lab.publishedAt ? (
                              <span className="pill pill-success">Published</span>
                            ) : lab.deadlinePassed ? (
                              <span className="pill">Closed</span>
                            ) : (
                              <span className="pill pill-accent">Open</span>
                            )}
                          </div>

                          <div className="lab-nav-meta">
                            <span>{lab.classCode}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatDeadlineCountdown(lab.deadlineAt, lab.deadlinePassed)}
                            </span>
                          </div>

                          {(isStaff &&
                            ((lab.pendingReviews ?? 0) > 0 || (lab.submissionCount ?? 0) > 0)) ||
                          (!isStaff && lab.latestSubmission) ? (
                            <div className="lab-nav-badges">
                              {isStaff && (lab.pendingReviews ?? 0) > 0 && (
                                <span className="pill pill-warn">{lab.pendingReviews} pending</span>
                              )}
                              {isStaff && (lab.submissionCount ?? 0) > 0 && (
                                <span className="pill">{lab.submissionCount} sub</span>
                              )}
                              {!isStaff && lab.latestSubmission && (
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
                              )}
                            </div>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form className="sidebar-section sidebar-lookup" onSubmit={handleLookup}>
          <label htmlFor="labId" className="sidebar-label">
            Open by Lab ID
          </label>
          <div className="lookup-form">
            <input
              id="labId"
              className="input input-compact"
              type="number"
              min="1"
              placeholder="Lab #"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
            />
            <button id="loadLab" type="submit" className="btn btn-sm">
              Open
            </button>
          </div>
        </form>
      </aside>
    </>
  );
}
