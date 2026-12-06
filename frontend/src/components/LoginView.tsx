import { useState } from 'react';
import type { FormEvent } from 'react';
import { login } from '../api';
import type { LoginResponse } from '../types';
import { AlertCircleIcon, BrandIcon, EyeIcon, EyeOffIcon } from './Icons';

interface LoginViewProps {
  onSuccess: (session: LoginResponse) => void;
}

export function LoginView({ onSuccess }: LoginViewProps) {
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

  return (
    <div className="login-shell">
      <div className="login-card" role="main">
        <div className="login-brand">
          <div className="brand-mark">
            <BrandIcon />
          </div>
          <div>
            <h1 className="login-title">Sign in to LeeTKOB</h1>
            <p className="brand-sub">C++17 Lab Sandbox &amp; Constraint Review</p>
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
            <p className="muted">
              Seeded accounts on localhost (<code>admin</code>, <code>ta_a</code>, <code>ta_b</code>
              , <code>stu1</code>, <code>stu2</code>, <code>stu3</code>, <code>stu4</code>) use the
              local dev passphrase <code>leetkob123</code>.
            </p>
          </details>
        )}
      </div>
    </div>
  );
}
