import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { addClassMember, createClass, fetchClasses, fetchClassMembers } from '../api';
import type { ClassRosterResponse, ClassSummary } from '../types';
import { PlusIcon, UsersIcon } from './Icons';

interface AdminWorkspaceProps {
  token: string;
  onStatus: (message: string, tone: 'info' | 'success' | 'error') => void;
  onClassesUpdated: () => Promise<void>;
}

export function AdminWorkspace({ token, onStatus, onClassesUpdated }: AdminWorkspaceProps) {
  const [classes, setClasses] = useState<ClassSummary[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<number | null>(null);
  const [roster, setRoster] = useState<ClassRosterResponse | null>(null);
  const [loadingClasses, setLoadingClasses] = useState(false);
  const [loadingRoster, setLoadingRoster] = useState(false);

  // Create class form
  const [newCode, setNewCode] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newInvite, setNewInvite] = useState('');
  const [creatingClass, setCreatingClass] = useState(false);

  // Add member form
  const [memberRole, setMemberRole] = useState<'student' | 'ta'>('student');
  const [memberUsername, setMemberUsername] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberPassword, setMemberPassword] = useState('');
  const [addingMember, setAddingMember] = useState(false);

  const loadClasses = useCallback(async () => {
    setLoadingClasses(true);
    try {
      const res = await fetchClasses(token);
      setClasses(res.classes);
      setSelectedClassId((prev) =>
        prev && res.classes.some((c) => c.id === prev) ? prev : (res.classes[0]?.id ?? null),
      );
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to load classes', 'error');
    } finally {
      setLoadingClasses(false);
    }
  }, [onStatus, token]);

  const loadRoster = useCallback(
    async (classId: number) => {
      setLoadingRoster(true);
      try {
        const res = await fetchClassMembers(token, classId);
        setRoster(res);
      } catch (err) {
        onStatus(err instanceof Error ? err.message : 'Failed to load roster', 'error');
      } finally {
        setLoadingRoster(false);
      }
    },
    [onStatus, token],
  );

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  useEffect(() => {
    if (selectedClassId) {
      void loadRoster(selectedClassId);
    } else {
      setRoster(null);
    }
  }, [loadRoster, selectedClassId]);

  async function handleCreateClass(e: FormEvent) {
    e.preventDefault();
    if (!newCode.trim() || !newTitle.trim()) {
      onStatus('Class code and title are required.', 'error');
      return;
    }
    setCreatingClass(true);
    try {
      const created = await createClass(token, {
        code: newCode.trim(),
        title: newTitle.trim(),
        inviteCode: newInvite.trim() || undefined,
      });
      setNewCode('');
      setNewTitle('');
      setNewInvite('');
      onStatus(`Created class ${created.code}.`, 'success');
      await loadClasses();
      setSelectedClassId(created.id);
      await onClassesUpdated();
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to create class', 'error');
    } finally {
      setCreatingClass(false);
    }
  }

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!selectedClassId) return;
    if (!memberUsername.trim() && !memberEmail.trim()) {
      onStatus('Enter a username or email address.', 'error');
      return;
    }
    setAddingMember(true);
    try {
      await addClassMember(token, selectedClassId, {
        role: memberRole,
        username: memberUsername.trim() || undefined,
        email: memberEmail.trim() || undefined,
        password: memberPassword || undefined,
      });
      setMemberUsername('');
      setMemberEmail('');
      setMemberPassword('');
      onStatus(`Added ${memberRole.toUpperCase()} to class roster.`, 'success');
      await Promise.all([loadRoster(selectedClassId), loadClasses(), onClassesUpdated()]);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to add member', 'error');
    } finally {
      setAddingMember(false);
    }
  }

  return (
    <div className="workspace-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title inline-icon-text">
              <UsersIcon />
              <span>Classes &amp; Roster Administration</span>
            </h2>
            <p className="muted">
              Create course sections, assign teaching assistants, and enroll student accounts.
            </p>
          </div>
          <span className="pill">{classes.length} classes</span>
        </div>
      </section>

      <div className="admin-grid">
        <div className="workspace-stack">
          <section className="card">
            <h3 className="card-title">Course Classes</h3>
            {loadingClasses && classes.length === 0 ? (
              <p className="muted">Loading classes...</p>
            ) : (
              <div className="lab-nav-list">
                {classes.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`lab-nav-item ${selectedClassId === c.id ? 'is-active' : ''}`}
                    onClick={() => setSelectedClassId(c.id)}
                  >
                    <div className="lab-nav-top">
                      <span className="lab-nav-title">
                        {c.code} · {c.title}
                      </span>
                      {c.inviteCode && <span className="pill">{c.inviteCode}</span>}
                    </div>
                    <div className="lab-nav-meta">
                      <span>{c.staffCount} TAs</span>
                      <span>{c.studentCount} students</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <h3 className="card-title">Create New Class</h3>
            <form className="login-form" onSubmit={(e) => void handleCreateClass(e)}>
              <div className="field-group">
                <label htmlFor="classCodeInput">Class code</label>
                <input
                  id="classCodeInput"
                  type="text"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="e.g. CSC13114-03"
                  disabled={creatingClass}
                />
              </div>
              <div className="field-group">
                <label htmlFor="classTitleInput">Class title</label>
                <input
                  id="classTitleInput"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Data Structures — Lab 03"
                  disabled={creatingClass}
                />
              </div>
              <div className="field-group">
                <label htmlFor="classInviteInput">Invite code (optional)</label>
                <input
                  id="classInviteInput"
                  type="text"
                  value={newInvite}
                  onChange={(e) => setNewInvite(e.target.value)}
                  placeholder="Auto-generated if blank"
                  disabled={creatingClass}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={creatingClass}>
                <PlusIcon />
                <span>{creatingClass ? 'Creating...' : 'Create class'}</span>
              </button>
            </form>
          </section>
        </div>

        <section className="card">
          {!selectedClassId ? (
            <p className="muted">Select a class on the left to view and edit its roster.</p>
          ) : loadingRoster && !roster ? (
            <p className="muted">Loading class roster...</p>
          ) : roster ? (
            <div className="workspace-stack">
              <div className="card-header">
                <div>
                  <h3 className="card-title">
                    {roster.code}: {roster.title}
                  </h3>
                  <p className="muted">
                    {roster.staff.length} TAs · {roster.students.length} enrolled students
                  </p>
                </div>
              </div>

              <div>
                <p className="sidebar-label">Teaching Assistants</p>
                {roster.staff.length === 0 ? (
                  <p className="muted">No TAs assigned yet.</p>
                ) : (
                  <div className="history-list">
                    {roster.staff.map((m) => (
                      <div key={m.id} className="history-item">
                        <strong>{m.name}</strong>
                        <span className="muted">{m.email ?? 'no email'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="sidebar-label">Enrolled Students</p>
                {roster.students.length === 0 ? (
                  <p className="muted">No students enrolled yet.</p>
                ) : (
                  <div className="history-list">
                    {roster.students.map((m) => (
                      <div key={m.id} className="history-item">
                        <strong>{m.name}</strong>
                        <span className="muted">{m.email ?? 'no email'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <hr className="divider" />

              <form className="login-form" onSubmit={(e) => void handleAddMember(e)}>
                <h4 className="card-title">Assign TA or Enroll Student</h4>
                <p className="muted">
                  Enter an existing username/email, or provide a new account password (&ge; 8 chars)
                  to create and enroll at once.
                </p>
                <div className="form-grid-2">
                  <div className="field-group">
                    <label htmlFor="memberRoleSelect">Role</label>
                    <select
                      id="memberRoleSelect"
                      value={memberRole}
                      onChange={(e) => setMemberRole(e.target.value as 'student' | 'ta')}
                      disabled={addingMember}
                    >
                      <option value="student">Student</option>
                      <option value="ta">Teaching Assistant (TA)</option>
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="memberUsernameInput">Username</label>
                    <input
                      id="memberUsernameInput"
                      type="text"
                      value={memberUsername}
                      onChange={(e) => setMemberUsername(e.target.value)}
                      placeholder="e.g. stu5"
                      disabled={addingMember}
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="field-group">
                    <label htmlFor="memberEmailInput">Email</label>
                    <input
                      id="memberEmailInput"
                      type="email"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      placeholder="stu5@student.hcmus.edu.vn"
                      disabled={addingMember}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="memberPassInput">Password (new account only)</label>
                    <input
                      id="memberPassInput"
                      type="password"
                      value={memberPassword}
                      onChange={(e) => setMemberPassword(e.target.value)}
                      placeholder="Optional for existing user"
                      disabled={addingMember}
                    />
                  </div>
                </div>
                <div className="toolbar-row">
                  <button type="submit" className="btn btn-primary" disabled={addingMember}>
                    {addingMember ? 'Saving...' : 'Add to class'}
                  </button>
                </div>
              </form>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
