import type { MeResponse } from '../types';
import { ActivityIcon, BrandIcon, LogOutIcon, UsersIcon } from './Icons';

export type TopSection = 'labs' | 'admin' | 'ops';

interface HeaderProps {
  me: MeResponse | null;
  section: TopSection;
  onNavigateSection: (section: TopSection) => void;
  onSignOut: () => void;
}

export function Header({ me, section, onNavigateSection, onSignOut }: HeaderProps) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-left">
          <button
            type="button"
            className="brand brand-btn"
            onClick={() => onNavigateSection('labs')}
          >
            <div className="brand-mark">
              <BrandIcon />
            </div>
            <div>
              <h1 className="brand-title">LeeTKOB</h1>
              <p className="brand-sub">C++17 Lab Sandbox &amp; Constraint Review</p>
            </div>
          </button>

          {me && (
            <nav className="topnav" aria-label="Primary navigation">
              <button
                type="button"
                className={`nav-link ${section === 'labs' ? 'is-active' : ''}`}
                onClick={() => onNavigateSection('labs')}
              >
                Labs
              </button>
              {me.role === 'admin' && (
                <>
                  <button
                    type="button"
                    className={`nav-link inline-icon-text ${section === 'admin' ? 'is-active' : ''}`}
                    onClick={() => onNavigateSection('admin')}
                  >
                    <UsersIcon />
                    <span>Classes</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-link inline-icon-text ${section === 'ops' ? 'is-active' : ''}`}
                    onClick={() => onNavigateSection('ops')}
                  >
                    <ActivityIcon />
                    <span>Ops</span>
                  </button>
                </>
              )}
            </nav>
          )}
        </div>

        {me && (
          <div className="auth-controls">
            <div className="user-pill" title={me.email ?? me.name}>
              <span className="user-name">{me.name}</span>
              <span className="pill">{me.role.toUpperCase()}</span>
            </div>
            <button type="button" className="btn btn-sm inline-icon-text" onClick={onSignOut}>
              <LogOutIcon />
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
