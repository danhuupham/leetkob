import { useState } from 'react';
import type { FormEvent } from 'react';
import { login } from '../api';
import type { LoginResponse } from '../types';
import {
  ActivityIcon,
  AlertCircleIcon,
  BrandIcon,
  CheckCircleIcon,
  EyeIcon,
  EyeOffIcon,
  ShieldIcon,
  SparklesIcon,
  TerminalIcon,
} from './Icons';

interface LoginViewProps {
  onSuccess: (session: LoginResponse) => void;
  onOpenOpsPortal?: () => void;
}

const LOCAL_SEED_ACCOUNTS = [
  { id: 'admin', role: 'Admin', note: 'All classes & Ops' },
  { id: 'ta_a', role: 'TA', note: 'CSC13114-01' },
  { id: 'ta_b', role: 'TA', note: 'CSC13114-02' },
  { id: 'stu1', role: 'Student', note: 'CSC13114-01' },
  { id: 'stu2', role: 'Student', note: 'CSC13114-01' },
  { id: 'stu3', role: 'Student', note: 'CSC13114-02' },
];

export function LoginView({ onSuccess, onOpenOpsPortal }: LoginViewProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isLocalHost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedId = identifier.trim();
    if (!trimmedId || !password) {
      setErrorMsg('Please enter both your username or email and your password.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const session = await login(trimmedId, password);
      onSuccess(session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setBusy(false);
    }
  }

  function fillSeedAccount(username: string) {
    setIdentifier(username);
    setPassword('leetkob123');
    setErrorMsg(null);
  }

  return (
    <div className="login-shell">
      <div className="login-split">
        {/* Editorial Engineering Showcase */}
        <section className="login-showcase" aria-label="Platform capabilities">
          <div className="showcase-brand-row">
            <div className="brand-mark brand-mark-lg">
              <BrandIcon />
            </div>
            <div>
              <div className="showcase-eyebrow">CSC13114 · C++17 Automated Lab Platform</div>
              <p className="showcase-headline">
                Sandbox grading meets verifiable constraint review.
              </p>
            </div>
          </div>

          <p className="showcase-lead">
            Submit C++17 solutions into an isolated, network-free Docker judge. Deterministic AST
            checks and guarded AI reviews surface exact line evidence — while Teaching Assistants
            always hold the final grade publishing gate.
          </p>

          {/* Compact Code & Verdict Preview */}
          <div className="showcase-preview" aria-hidden="true">
            <div className="showcase-preview-bar">
              <span className="preview-filename">merge_sort.cpp</span>
              <span className="pill pill-success">AC · 5/5 tests</span>
            </div>
            <div className="showcase-preview-code">
              <div className="preview-code-line">
                <span className="preview-ln">11</span>
                <span>
                  <span className="tok-keyword">void</span> solve(
                  <span className="tok-std">std::vector</span>&lt;
                  <span className="tok-type">int</span>&gt;&amp; a) {'{'}
                </span>
              </div>
              <div className="preview-code-line is-flagged">
                <span className="preview-ln">12</span>
                <span>
                  {'  '}
                  <span className="tok-std">std::sort</span>(a.begin(), a.end());{' '}
                  <span className="tok-comment">{'// C1: -3 pts'}</span>
                </span>
              </div>
              <div className="preview-code-line">
                <span className="preview-ln">13</span>
                <span>{'}'}</span>
              </div>
            </div>
            <div className="showcase-preview-foot">
              <span className="inline-icon-text">
                <ShieldIcon />
                <span>AST Hard Rule · Line 12 verified · Queued for TA sign-off</span>
              </span>
            </div>
          </div>

          <ul className="showcase-features">
            <li>
              <span className="feature-icon">
                <TerminalIcon />
              </span>
              <div>
                <strong>Hardened C++17 Sandbox</strong>
                <p>
                  No network, read-only rootfs, strict CPU &amp; memory limits with live SSE status.
                </p>
              </div>
            </li>
            <li>
              <span className="feature-icon">
                <SparklesIcon />
              </span>
              <div>
                <strong>Hybrid AST + Guarded AI Analysis</strong>
                <p>
                  PII-stripped code review with verified source lines and G1–G5 safety guardrails.
                </p>
              </div>
            </li>
            <li>
              <span className="feature-icon">
                <CheckCircleIcon />
              </span>
              <div>
                <strong>Human Publish Gate &amp; Transparent Appeals</strong>
                <p>Zero unreviewed AI deductions ever reach students before explicit TA publish.</p>
              </div>
            </li>
          </ul>
        </section>

        {/* Sign-in Card */}
        <main id="main-content" className="login-card">
          <div className="login-brand">
            <div className="brand-mark">
              <BrandIcon />
            </div>
            <div>
              <h1 className="login-title">Sign in to LeeTKOB</h1>
              <p className="brand-sub">Use your course username or institutional email</p>
            </div>
          </div>

          {errorMsg && (
            <div className="status-banner is-error" role="alert">
              <span className="inline-icon-text">
                <AlertCircleIcon />
                <span>{errorMsg}</span>
              </span>
            </div>
          )}

          <form className="login-form" onSubmit={(e) => void handleSubmit(e)}>
            <div className="field-group">
              <label htmlFor="loginIdentifier">Username or email</label>
              <input
                id="loginIdentifier"
                name="identifier"
                type="text"
                autoComplete="username"
                autoFocus
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="e.g. stu1 or stu1@leetkob.local"
                disabled={busy}
              />
            </div>

            <div className="field-group">
              <label htmlFor="loginPassword">Password</label>
              <div className="password-row">
                <input
                  id="loginPassword"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  disabled={busy}
                />
                <button
                  type="button"
                  className="btn btn-sm icon-btn"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((prev) => !prev)}
                  disabled={busy}
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary login-submit" disabled={busy}>
              {busy ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          {isLocalHost && (
            <details className="login-hint">
              <summary>Local development seed accounts</summary>
              <p className="muted login-hint-note">
                Click any seeded account to autofill credentials (passphrase:{' '}
                <code>leetkob123</code>):
              </p>
              <div className="seed-chip-grid">
                {LOCAL_SEED_ACCOUNTS.map((acct) => (
                  <button
                    key={acct.id}
                    type="button"
                    className="seed-chip"
                    onClick={() => fillSeedAccount(acct.id)}
                  >
                    <span className="seed-chip-name">{acct.id}</span>
                    <span className="seed-chip-meta">
                      {acct.role} · {acct.note}
                    </span>
                  </button>
                ))}
              </div>
            </details>
          )}

          {onOpenOpsPortal && (
            <div className="login-portal-row">
              <button
                type="button"
                className="btn btn-ghost btn-sm inline-icon-text"
                onClick={onOpenOpsPortal}
              >
                <ActivityIcon />
                <span>Read-only Operations Telemetry Portal</span>
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
