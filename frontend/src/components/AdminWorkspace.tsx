import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { addClassMember, createClass, fetchClasses, fetchClassMembers } from '../api';
import type { ClassRosterResponse, ClassSummary } from '../types';
import { copyToClipboard, getInitials } from '../utils';
import { CheckIcon, CopyIcon, EyeIcon, EyeOffIcon, PlusIcon, SearchIcon, UsersIcon } from './Icons';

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
  const [classSearch, setClassSearch] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');
  const [copiedInviteId, setCopiedInviteId] = useState<number | null>(null);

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
  const [showMemberPass, setShowMemberPass] = useState(false);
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

  const totalStaff = classes.reduce((sum, c) => sum + c.staffCount, 0);
  const totalStudents = classes.reduce((sum, c) => sum + c.studentCount, 0);
  const activeClassMeta = classes.find((c) => c.id === selectedClassId) ?? null;

  const filteredClasses = useMemo(() => {
    const q = classSearch.trim().toLowerCase();
    if (!q) return classes;
    return classes.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.inviteCode?.toLowerCase().includes(q) ?? false),
    );
  }, [classSearch, classes]);

  const filteredStaff = useMemo(() => {
    if (!roster) return [];
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return roster.staff;
    return roster.staff.filter(
      (m) => m.name.toLowerCase().includes(q) || (m.email?.toLowerCase().includes(q) ?? false),
    );
  }, [roster, rosterSearch]);

  const filteredStudents = useMemo(() => {
    if (!roster) return [];
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return roster.students;
    return roster.students.filter(
      (m) => m.name.toLowerCase().includes(q) || (m.email?.toLowerCase().includes(q) ?? false),
    );
  }, [roster, rosterSearch]);

  async function handleCopyInvite(classId: number, inviteCode: string) {
    const ok = await copyToClipboard(inviteCode);
    if (ok) {
      setCopiedInviteId(classId);
      setTimeout(() => setCopiedInviteId(null), 1600);
    }
  }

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
            <h1 className="page-title inline-icon-text">
              <UsersIcon />
              <span>Classes &amp; Roster Administration</span>
            </h1>
            <p className="muted">
              Create course sections, assign teaching assistants, manage invite codes, and enroll
              student accounts.
            </p>
          </div>
          <span className="pill pill-accent mono-nums">{classes.length} classes</span>
        </div>

        <div className="summary-grid">
          <div className="summary-tile">
            <span className="summary-label">Course Sections</span>
            <strong className="summary-value">{classes.length}</strong>
            <span className="summary-sub">Isolated per-class lab scopes</span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">TA Assignments</span>
            <strong className="summary-value">{totalStaff}</strong>
            <span className="summary-sub">Review queue &amp; publish owners</span>
          </div>
          <div className="summary-tile">
            <span className="summary-label">Student Enrollments</span>
            <strong className="summary-value">{totalStudents}</strong>
            <span className="summary-sub">Active roster seats across sections</span>
          </div>
        </div>
      </section>

      <div className="admin-grid">
        <div className="workspace-stack">
          <section className="card">
            <div className="builder-header">
              <h2 className="section-heading">Course Classes</h2>
              {classes.length > 2 && (
                <div className="search-input-wrap" style={{ maxWidth: '180px' }}>
                  <SearchIcon className="search-input-icon" />
                  <input
                    type="search"
                    className="input search-input"
                    aria-label="Filter classes"
                    placeholder="Filter classes..."
                    value={classSearch}
                    onChange={(e) => setClassSearch(e.target.value)}
                  />
                </div>
              )}
            </div>

            {loadingClasses && classes.length === 0 ? (
              <div className="skeleton-stack" aria-busy="true">
                <div className="skeleton-card" />
                <div className="skeleton-card" />
              </div>
            ) : filteredClasses.length === 0 ? (
              <p className="muted">No matching classes found.</p>
            ) : (
              <div className="lab-nav-list">
                {filteredClasses.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`lab-nav-item ${selectedClassId === c.id ? 'is-active' : ''}`}
                    aria-current={selectedClassId === c.id ? 'true' : undefined}
                    onClick={() => setSelectedClassId(c.id)}
                  >
                    <div className="lab-nav-top">
                      <span className="lab-nav-title">
                        {c.code} · {c.title}
                      </span>
                      {c.inviteCode && <span className="pill mono-nums">{c.inviteCode}</span>}
                    </div>
                    <div className="lab-nav-meta">
                      <span>{c.staffCount} TAs</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.studentCount} students</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <h2 className="section-heading">Create New Class</h2>
            <form className="login-form" onSubmit={(e) => void handleCreateClass(e)}>
              <div className="field-group">
                <label htmlFor="classCodeInput">Class code</label>
                <input
                  id="classCodeInput"
                  type="text"
                  required
                  minLength={2}
                  maxLength={32}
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
                  required
                  minLength={2}
                  maxLength={120}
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
            <div className="empty-state">
              <p className="muted">Select a class on the left to view and manage its roster.</p>
            </div>
          ) : loadingRoster && !roster ? (
            <div className="skeleton-stack" aria-busy="true">
              <div className="skeleton-card" />
              <div className="skeleton-card" />
            </div>
          ) : roster ? (
            <div className="workspace-stack">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    {roster.code}: {roster.title}
                  </h2>
                  <p className="muted">
                    {roster.staff.length} TAs · {roster.students.length} enrolled students
                  </p>
                </div>
                {activeClassMeta?.inviteCode && (
                  <button
                    type="button"
                    className="btn btn-sm inline-icon-text"
                    onClick={() =>
                      void handleCopyInvite(activeClassMeta.id, activeClassMeta.inviteCode!)
                    }
                  >
                    {copiedInviteId === activeClassMeta.id ? <CheckIcon /> : <CopyIcon />}
                    <span className="mono-nums">
                      {copiedInviteId === activeClassMeta.id
                        ? 'Copied invite'
                        : activeClassMeta.inviteCode}
                    </span>
                  </button>
                )}
              </div>

              {(roster.staff.length > 0 || roster.students.length > 0) && (
                <div className="search-input-wrap" style={{ maxWidth: '300px' }}>
                  <SearchIcon className="search-input-icon" />
                  <input
                    type="search"
                    className="input search-input"
                    aria-label="Search class roster"
                    placeholder="Search roster by name or email..."
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                  />
                </div>
              )}

              <div className="builder-list">
                <p className="sidebar-label">Teaching Assistants ({filteredStaff.length})</p>
                {filteredStaff.length === 0 ? (
                  <p className="muted">
                    {roster.staff.length === 0 ? 'No TAs assigned yet.' : 'No TAs match search.'}
                  </p>
                ) : (
                  <div
                    className="table-wrap"
                    tabIndex={0}
                    role="region"
                    aria-label="Teaching assistants roster"
                  >
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Member</th>
                          <th scope="col">Email</th>
                          <th scope="col">Role</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredStaff.map((m) => (
                          <tr key={m.id}>
                            <td>
                              <span className="member-cell">
                                <span className="member-avatar" aria-hidden="true">
                                  {getInitials(m.name)}
                                </span>
                                <strong>{m.name}</strong>
                              </span>
                            </td>
                            <td className="muted">{m.email ?? '—'}</td>
                            <td>
                              <span className="pill role-pill role-ta">{m.role.toUpperCase()}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="builder-list">
                <p className="sidebar-label">Enrolled Students ({filteredStudents.length})</p>
                {filteredStudents.length === 0 ? (
                  <p className="muted">
                    {roster.students.length === 0
                      ? 'No students enrolled yet.'
                      : 'No students match search.'}
                  </p>
                ) : (
                  <div
                    className="table-wrap"
                    tabIndex={0}
                    role="region"
                    aria-label="Enrolled students roster"
                  >
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Student</th>
                          <th scope="col">Email</th>
                          <th scope="col">Role</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredStudents.map((m) => (
                          <tr key={m.id}>
                            <td>
                              <span className="member-cell">
                                <span className="member-avatar" aria-hidden="true">
                                  {getInitials(m.name)}
                                </span>
                                <strong>{m.name}</strong>
                              </span>
                            </td>
                            <td className="muted">{m.email ?? '—'}</td>
                            <td>
                              <span className="pill role-pill role-student">STUDENT</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <hr className="divider" />

              <form className="login-form" onSubmit={(e) => void handleAddMember(e)}>
                <h3 className="section-heading">Assign TA or Enroll Student</h3>
                <p className="muted" style={{ margin: 0 }}>
                  Enter an existing username/email, or provide a new account password (&ge; 8 chars)
                  to create and enroll in one step.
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
                    <div className="password-row">
                      <input
                        id="memberPassInput"
                        type={showMemberPass ? 'text' : 'password'}
                        minLength={8}
                        value={memberPassword}
                        onChange={(e) => setMemberPassword(e.target.value)}
                        placeholder="Optional for existing user"
                        disabled={addingMember}
                      />
                      <button
                        type="button"
                        className="btn btn-sm icon-btn"
                        aria-label={showMemberPass ? 'Hide password' : 'Show password'}
                        onClick={() => setShowMemberPass((prev) => !prev)}
                        disabled={addingMember}
                      >
                        {showMemberPass ? <EyeOffIcon /> : <EyeIcon />}
                      </button>
                    </div>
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
