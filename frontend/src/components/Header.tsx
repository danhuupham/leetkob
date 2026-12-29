import type { MeResponse } from '../types';
import { getInitials, type ResolvedColorScheme } from '../utils';
import {
  ActivityIcon,
  BrandIcon,
  LogOutIcon,
  MenuIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
  UsersIcon,
} from './Icons';

export type TopSection = 'labs' | 'admin' | 'ops';

interface HeaderProps {
  me: MeResponse | null;
  section: TopSection;
  resolvedTheme: ResolvedColorScheme;
  showSidebarToggle?: boolean;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  onNavigateHome: () => void;
  onNavigateSection: (section: TopSection) => void;
  onOpenCommandPalette: () => void;
  onToggleTheme: () => void;
  onSignOut: () => void;
}

export function Header({
  me,
  section,
  resolvedTheme,
  showSidebarToggle = false,
  sidebarOpen = false,
  onToggleSidebar,
  onNavigateHome,
  onNavigateSection,
  onOpenCommandPalette,
  onToggleTheme,
  onSignOut,
}: HeaderProps) {
  return (
    <header className="topbar">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <div className="topbar-inner">
        <div className="topbar-left">
          {showSidebarToggle && onToggleSidebar && (
            <button
              type="button"
              className="btn btn-ghost btn-sm icon-btn mobile-menu-btn"
              aria-label={sidebarOpen ? 'Close labs menu' : 'Open labs menu'}
              aria-expanded={sidebarOpen}
              onClick={onToggleSidebar}
            >
              <MenuIcon />
            </button>
          )}

          <button type="button" className="brand brand-btn" onClick={onNavigateHome}>
            <div className="brand-mark">
              <BrandIcon />
            </div>
            <div className="brand-copy">
              <span className="brand-title">LeeTKOB</span>
              <span className="brand-sub">C++17 Lab Sandbox &amp; Constraint Review</span>
            </div>
          </button>

          {me && (
            <nav className="topnav" aria-label="Primary">
              <button
                type="button"
                className={`nav-link ${section === 'labs' ? 'is-active' : ''}`}
                aria-current={section === 'labs' ? 'page' : undefined}
                onClick={() => onNavigateSection('labs')}
              >
                Labs
              </button>
              {me.role === 'admin' && (
                <>
                  <button
                    type="button"
                    className={`nav-link inline-icon-text ${section === 'admin' ? 'is-active' : ''}`}
                    aria-current={section === 'admin' ? 'page' : undefined}
                    onClick={() => onNavigateSection('admin')}
                  >
                    <UsersIcon />
                    <span>Classes</span>
                  </button>
                  <button
                    type="button"
                    className={`nav-link inline-icon-text ${section === 'ops' ? 'is-active' : ''}`}
                    aria-current={section === 'ops' ? 'page' : undefined}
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

        <div className="auth-controls">
          {me && (
            <button
              type="button"
              className="cmd-trigger"
              onClick={onOpenCommandPalette}
              aria-label="Open quick navigation (Ctrl+K)"
            >
              <SearchIcon />
              <span className="cmd-trigger-label">Quick jump</span>
              <kbd className="cmd-kbd">⌘K</kbd>
            </button>
          )}

          <button
            type="button"
            className="btn btn-ghost btn-sm icon-btn theme-toggle-btn"
            onClick={onToggleTheme}
            aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>

          {me && (
            <>
              <div className="user-pill" title={me.email ?? me.name}>
                <span className="user-avatar" aria-hidden="true">
                  {getInitials(me.name)}
                </span>
                <span className="user-name">{me.name}</span>
                <span className={`pill role-pill role-${me.role}`}>{me.role.toUpperCase()}</span>
              </div>
              <button type="button" className="btn btn-sm inline-icon-text" onClick={onSignOut}>
                <LogOutIcon />
                <span>Sign out</span>
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
