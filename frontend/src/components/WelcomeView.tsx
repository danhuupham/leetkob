import type { LabSummary, MeResponse } from '../types';
import { PlusIcon, ShieldIcon, UsersIcon } from './Icons';

interface WelcomeViewProps {
  me: MeResponse;
  labs: LabSummary[];
  onSelectLab: (labId: number) => void;
  onCreateLab: () => void;
  onOpenAdmin?: () => void;
}

export function WelcomeView({ me, labs, onSelectLab, onCreateLab, onOpenAdmin }: WelcomeViewProps) {
  const isStaff = me.role !== 'student';
  const openLabs = labs.filter((l) => !l.deadlinePassed);
  const pendingTotal = labs.reduce((sum, l) => sum + (l.pendingReviews ?? 0), 0);
  const classesCount = me.classDetails?.length ?? me.classes.length;

  return (
    <section className="card welcome-card">
      <div className="card-header">
        <div>
          <h2 className="card-title">Welcome back, {me.name}</h2>
          <p className="muted">
            {me.role === 'student'
              ? 'Select an active lab from the sidebar to read the specification, submit C++17 solutions, and inspect published grades.'
              : 'Select a lab from the sidebar to review flagged constraint verdicts, manage student appeals, and publish final grades.'}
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
        </div>
      </div>

      <div className="summary-grid">
        <div className="summary-tile">
          <span className="summary-label">Classes</span>
          <strong className="summary-value">{classesCount}</strong>
        </div>
        <div className="summary-tile">
          <span className="summary-label">Open Labs</span>
          <strong className="summary-value">{openLabs.length}</strong>
        </div>
        <div className="summary-tile">
          <span className="summary-label">{isStaff ? 'Pending Verdicts' : 'Total Labs'}</span>
          <strong className="summary-value">{isStaff ? pendingTotal : labs.length}</strong>
        </div>
      </div>

      {labs.length > 0 && (
        <div className="workspace-stack">
          <p className="sidebar-label">Recent Labs</p>
          <div className="history-list">
            {labs.slice(0, 5).map((lab) => (
              <div key={lab.id} className="history-item">
                <div>
                  <strong>
                    #{lab.id} · {lab.title}
                  </strong>
                  <div className="muted">
                    {lab.classCode} · Deadline {lab.deadlineAt} UTC
                  </div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => onSelectLab(lab.id)}>
                  Open
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="muted inline-icon-text">
        <ShieldIcon />
        <span>
          Grades and deductions remain hidden until staff review pending verdicts and publish the
          lab.
        </span>
      </p>
    </section>
  );
}
