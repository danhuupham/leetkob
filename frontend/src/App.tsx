import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  apiFetch,
  clearStoredToken,
  fetchOpsMetrics,
  fetchVersion,
  getStoredOpsToken,
  getStoredToken,
  logout,
  setStoredOpsToken,
  setStoredToken,
} from './api';
import type {
  EvidenceLine,
  LabDetail,
  LabSummary,
  LoginResponse,
  MeResponse,
  QueueItem,
  QueueResponse,
  VersionInfo,
} from './types';
import { AdminWorkspace } from './components/AdminWorkspace';
import { CreateLabView } from './components/CreateLabView';
import { Header, type TopSection } from './components/Header';
import { LabHeader } from './components/LabHeader';
import { LoginView } from './components/LoginView';
import { OpsDashboard } from './components/OpsDashboard';
import { Sidebar } from './components/Sidebar';
import { StudentWorkspace } from './components/StudentWorkspace';
import { TaWorkspace } from './components/TaWorkspace';
import { WelcomeView } from './components/WelcomeView';

interface StatusBanner {
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface ParsedRoute {
  section: TopSection | 'login';
  view: 'welcome' | 'lab' | 'create';
  labId: number | null;
}

function parsePathname(pathname: string): ParsedRoute {
  if (pathname === '/login') {
    return { section: 'login', view: 'welcome', labId: null };
  }
  if (pathname === '/admin') {
    return { section: 'admin', view: 'welcome', labId: null };
  }
  if (pathname === '/ops') {
    return { section: 'ops', view: 'welcome', labId: null };
  }
  if (pathname === '/labs/new') {
    return { section: 'labs', view: 'create', labId: null };
  }
  const m = /^\/labs\/([1-9]\d*)$/.exec(pathname);
  if (m) {
    return { section: 'labs', view: 'lab', labId: Number(m[1]) };
  }
  return { section: 'labs', view: 'welcome', labId: null };
}

function buildPath(route: ParsedRoute): string {
  if (route.section === 'login') return '/login';
  if (route.section === 'admin') return '/admin';
  if (route.section === 'ops') return '/ops';
  if (route.view === 'create') return '/labs/new';
  if (route.view === 'lab' && route.labId) return `/labs/${route.labId}`;
  return '/';
}

export function App() {
  const [token, setToken] = useState<string>(() => getStoredToken());
  const [opsReadOnlyToken, setOpsReadOnlyToken] = useState<string>(() => getStoredOpsToken());
  const [opsTokenDraft, setOpsTokenDraft] = useState('');
  const [opsAuthBusy, setOpsAuthBusy] = useState(false);
  const [opsAuthError, setOpsAuthError] = useState<string | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [bootstrapping, setBootstrapping] = useState<boolean>(() => Boolean(getStoredToken()));
  const [route, setRoute] = useState<ParsedRoute>(() => parsePathname(window.location.pathname));

  const [labs, setLabs] = useState<LabSummary[]>([]);
  const [loadingLabs, setLoadingLabs] = useState(false);

  const [activeLab, setActiveLab] = useState<LabDetail | null>(null);
  const [queue, setQueue] = useState<QueueResponse | null>(null);
  const [loadingLab, setLoadingLab] = useState(false);
  const [liveCostSpentUsd, setLiveCostSpentUsd] = useState<number | undefined>(undefined);

  const [status, setStatus] = useState<StatusBanner | null>(null);
  const [version, setVersion] = useState<VersionInfo | null>(null);

  const reportStatus = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      setStatus({ message, tone });
    },
    [],
  );

  const navigate = useCallback((next: ParsedRoute, replace = false) => {
    setRoute(next);
    const target = buildPath(next);
    if (window.location.pathname !== target) {
      if (replace) {
        window.history.replaceState(null, '', target);
      } else {
        window.history.pushState(null, '', target);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(parsePathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    void fetchVersion()
      .then((v) => setVersion(v))
      .catch(() => {
        // Footer stays graceful if version fetch fails.
      });
  }, []);

  const handleSessionExpired = useCallback(() => {
    clearStoredToken();
    setToken('');
    setMe(null);
    setLabs([]);
    setActiveLab(null);
    setLiveCostSpentUsd(undefined);
    navigate({ section: 'login', view: 'welcome', labId: null }, true);
  }, [navigate]);

  const loadWorkspace = useCallback(
    async (authToken: string) => {
      setLoadingLabs(true);
      try {
        const [meData, labsData] = await Promise.all([
          apiFetch<MeResponse>(authToken, 'GET', '/api/me'),
          apiFetch<{ labs: LabSummary[] }>(authToken, 'GET', '/api/labs'),
        ]);
        setMe(meData);
        setLabs(labsData.labs);
        return { meData, labsData };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          reportStatus('Your session has expired. Please sign in again.', 'info');
          return null;
        }
        reportStatus(err instanceof Error ? err.message : 'Failed to load profile', 'error');
        return null;
      } finally {
        setLoadingLabs(false);
      }
    },
    [handleSessionExpired, reportStatus],
  );

  useEffect(() => {
    if (!token) {
      setBootstrapping(false);
      if (route.section !== 'login' && route.section !== 'ops') {
        navigate({ section: 'login', view: 'welcome', labId: null }, true);
      }
      return;
    }

    let cancelled = false;
    setBootstrapping(true);
    void loadWorkspace(token).then((loaded) => {
      if (cancelled) return;
      setBootstrapping(false);
      if (loaded && route.section === 'login') {
        const firstLab = loaded.labsData.labs[0]?.id ?? null;
        navigate(
          firstLab
            ? { section: 'labs', view: 'lab', labId: firstLab }
            : { section: 'labs', view: 'welcome', labId: null },
          true,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const loadLabDetail = useCallback(
    async (authToken: string, labId: number, role: MeResponse['role']) => {
      setLoadingLab(true);
      try {
        const [detail, qData] = await Promise.all([
          apiFetch<LabDetail>(authToken, 'GET', `/api/labs/${labId}`),
          role !== 'student'
            ? apiFetch<QueueResponse>(authToken, 'GET', `/api/labs/${labId}/queue`)
            : Promise.resolve(null),
        ]);
        setActiveLab(detail);
        setQueue(qData);
        setLiveCostSpentUsd(qData?.costSpentUsd ?? detail.costSpentUsd);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        setActiveLab(null);
        setQueue(null);
        reportStatus(
          err instanceof Error ? err.message : `Lab #${labId} could not be loaded.`,
          'error',
        );
      } finally {
        setLoadingLab(false);
      }
    },
    [handleSessionExpired, reportStatus],
  );

  useEffect(() => {
    if (!token || !me || route.section !== 'labs' || route.view !== 'lab' || !route.labId) {
      if (route.view !== 'lab') {
        setActiveLab(null);
        setQueue(null);
        setLiveCostSpentUsd(undefined);
      }
      return;
    }
    void loadLabDetail(token, route.labId, me.role);
  }, [loadLabDetail, me, route.labId, route.section, route.view, token]);

  async function refreshLabsList() {
    if (!token) return;
    try {
      const labsData = await apiFetch<{ labs: LabSummary[] }>(token, 'GET', '/api/labs');
      setLabs(labsData.labs);
    } catch {
      // Non-fatal sidebar count refresh.
    }
  }

  function handleLoginSuccess(session: LoginResponse) {
    setStoredToken(session.token);
    setToken(session.token);
    setMe(session.user);
    setStatus(null);
    navigate({ section: 'labs', view: 'welcome', labId: null }, true);
  }

  async function handleSignOut() {
    const activeToken = token;
    clearStoredToken();
    setToken('');
    setMe(null);
    setLabs([]);
    setActiveLab(null);
    setLiveCostSpentUsd(undefined);
    setStatus(null);
    navigate({ section: 'login', view: 'welcome', labId: null });
    await logout(activeToken);
  }

  function handleSelectLab(labId: number) {
    setStatus(null);
    navigate({ section: 'labs', view: 'lab', labId });
  }

  function handleOpenCreate() {
    setStatus(null);
    navigate({ section: 'labs', view: 'create', labId: null });
  }

  function handleNavigateSection(section: TopSection) {
    setStatus(null);
    if (section === 'labs') {
      navigate(
        activeLab
          ? { section: 'labs', view: 'lab', labId: activeLab.id }
          : { section: 'labs', view: 'welcome', labId: null },
      );
      return;
    }
    navigate({ section, view: 'welcome', labId: null });
  }

  async function handleLabCreated(labId: number) {
    await refreshLabsList();
    navigate({ section: 'labs', view: 'lab', labId });
  }

  async function handleRefreshQueue() {
    if (!token || !me || me.role === 'student' || !activeLab) return;
    try {
      const [qData] = await Promise.all([
        apiFetch<QueueResponse>(token, 'GET', `/api/labs/${activeLab.id}/queue`),
        refreshLabsList(),
      ]);
      setQueue(qData);
      setLiveCostSpentUsd(qData.costSpentUsd);
    } catch (err) {
      reportStatus(err instanceof Error ? err.message : 'Failed to refresh queue', 'error');
    }
  }

  async function handleConfirmLegacy(item: QueueItem) {
    try {
      await apiFetch(token, 'POST', `/api/submissions/${item.id}/review`, {
        decision: 'confirm',
      });
      reportStatus(`Reviewed submission ${item.id}`, 'success');
      await handleRefreshQueue();
    } catch (err) {
      reportStatus(err instanceof Error ? err.message : 'Review failed', 'error');
    }
  }

  async function handleReviewVerdict(
    verdictId: number,
    decision: 'pass' | 'violation',
    evidence?: EvidenceLine[],
  ) {
    try {
      await apiFetch(token, 'POST', `/api/verdicts/${verdictId}/review`, {
        taDecision: decision,
        ...(decision === 'violation' ? { evidence } : {}),
      });
      reportStatus(`Reviewed verdict ${verdictId}: ${decision}`, 'success');
      await handleRefreshQueue();
    } catch (err) {
      reportStatus(err instanceof Error ? err.message : 'Review failed', 'error');
    }
  }

  async function handlePublish() {
    if (!activeLab || !me) return;
    try {
      const result = await apiFetch<{ lab: number; publishedAt: string }>(
        token,
        'POST',
        `/api/labs/${activeLab.id}/publish`,
      );
      await Promise.all([loadLabDetail(token, activeLab.id, me.role), refreshLabsList()]);
      reportStatus(`Published at ${result.publishedAt}`, 'success');
    } catch (err) {
      reportStatus(err instanceof Error ? err.message : 'Publish refused', 'error');
    }
  }

  async function handleOpsReadOnlyLogin(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = opsTokenDraft.trim();
    if (!trimmed) {
      setOpsAuthError('Enter the read-only operations token from ACCESS.md.');
      return;
    }
    setOpsAuthBusy(true);
    setOpsAuthError(null);
    try {
      await fetchOpsMetrics(trimmed);
      setStoredOpsToken(trimmed);
      setOpsReadOnlyToken(trimmed);
      setOpsTokenDraft('');
    } catch (err) {
      setOpsAuthError(err instanceof Error ? err.message : 'Invalid read-only operations token.');
    } finally {
      setOpsAuthBusy(false);
    }
  }

  function handleExitOpsReadOnly() {
    setStoredOpsToken('');
    setOpsReadOnlyToken('');
    setOpsAuthError(null);
  }

  const effectiveSection: TopSection = route.section === 'login' ? 'labs' : route.section;
  const isOpsReadOnlyView = (!token || !me) && route.section === 'ops';

  return (
    <div className="app-shell">
      <Header
        me={me}
        section={effectiveSection}
        onNavigateSection={handleNavigateSection}
        onSignOut={() => void handleSignOut()}
      />

      {bootstrapping ? (
        <main className="main-panel container-centered">
          <section className="card">
            <p className="muted">Restoring your session...</p>
          </section>
        </main>
      ) : isOpsReadOnlyView ? (
        opsReadOnlyToken ? (
          <div className="workspace-shell workspace-single">
            <main className="main-panel">
              {status && (
                <div
                  id="status"
                  className={`status-banner ${status.tone === 'error' ? 'is-error' : status.tone === 'success' ? 'is-success' : 'is-info'}`}
                  role="status"
                >
                  <span>{status.message}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setStatus(null)}
                    aria-label="Dismiss status message"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              <OpsDashboard
                token={opsReadOnlyToken}
                readOnlyMode
                onExitReadOnly={handleExitOpsReadOnly}
                onStatus={reportStatus}
              />
            </main>
          </div>
        ) : (
          <div className="login-shell">
            <div className="login-card" role="main">
              <div className="login-brand">
                <div>
                  <h1 className="login-title">Operations Dashboard (Read-Only)</h1>
                  <p className="brand-sub">
                    Authenticate with the read-only operations token to view logs, traces, metrics,
                    and SLO alerts.
                  </p>
                </div>
              </div>
              {opsAuthError && (
                <div className="status-banner is-error" role="alert">
                  <span>{opsAuthError}</span>
                </div>
              )}
              <form className="login-form" onSubmit={(e) => void handleOpsReadOnlyLogin(e)}>
                <div className="field-group">
                  <label htmlFor="opsReadOnlyToken">Read-only Ops Token</label>
                  <input
                    id="opsReadOnlyToken"
                    type="password"
                    value={opsTokenDraft}
                    onChange={(e) => setOpsTokenDraft(e.target.value)}
                    placeholder="Paste OPS_READONLY_TOKEN"
                    disabled={opsAuthBusy}
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary login-submit"
                  disabled={opsAuthBusy}
                >
                  {opsAuthBusy ? 'Verifying token...' : 'Open Read-Only Dashboard'}
                </button>
              </form>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigate({ section: 'login', view: 'welcome', labId: null })}
              >
                Back to standard sign in
              </button>
            </div>
          </div>
        )
      ) : !token || !me ? (
        <LoginView onSuccess={handleLoginSuccess} />
      ) : (
        <div
          className={
            effectiveSection === 'labs' ? 'workspace-shell' : 'workspace-shell workspace-single'
          }
        >
          {effectiveSection === 'labs' && (
            <Sidebar
              me={me}
              labs={labs}
              activeLabId={route.labId}
              activeView={route.view === 'create' ? 'create' : 'lab'}
              loadingLabs={loadingLabs}
              onSelectLab={handleSelectLab}
              onOpenCreate={handleOpenCreate}
            />
          )}

          <main className="main-panel">
            {status && (
              <div
                id="status"
                className={`status-banner ${status.tone === 'error' ? 'is-error' : status.tone === 'success' ? 'is-success' : 'is-info'}`}
                role="status"
              >
                <span>{status.message}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setStatus(null)}
                  aria-label="Dismiss status message"
                >
                  Dismiss
                </button>
              </div>
            )}

            {effectiveSection === 'admin' && me.role === 'admin' ? (
              <AdminWorkspace
                token={token}
                onStatus={reportStatus}
                onClassesUpdated={async () => {
                  await loadWorkspace(token);
                }}
              />
            ) : effectiveSection === 'ops' && me.role === 'admin' ? (
              <OpsDashboard token={token} onStatus={reportStatus} />
            ) : route.view === 'create' && me.role !== 'student' ? (
              <CreateLabView
                token={token}
                me={me}
                onCreated={handleLabCreated}
                onCancel={() =>
                  navigate(
                    labs[0]
                      ? { section: 'labs', view: 'lab', labId: labs[0].id }
                      : { section: 'labs', view: 'welcome', labId: null },
                  )
                }
                onStatus={reportStatus}
              />
            ) : route.view !== 'lab' || !route.labId ? (
              <WelcomeView
                me={me}
                labs={labs}
                onSelectLab={handleSelectLab}
                onCreateLab={handleOpenCreate}
                onOpenAdmin={me.role === 'admin' ? () => handleNavigateSection('admin') : undefined}
              />
            ) : loadingLab && !activeLab ? (
              <section className="card">
                <p className="muted">Loading Lab #{route.labId}...</p>
              </section>
            ) : !activeLab ? (
              <section className="card">
                <h2 className="card-title">Lab Unavailable</h2>
                <p className="muted">
                  Lab #{route.labId} was not found or belongs to a class you do not have access to.
                </p>
              </section>
            ) : (
              <div className="workspace-stack">
                <LabHeader lab={activeLab} role={me.role} costSpentUsd={liveCostSpentUsd} />
                {me.role === 'student' ? (
                  <StudentWorkspace
                    token={token}
                    lab={activeLab}
                    onStatus={reportStatus}
                    onSubmissionSettled={refreshLabsList}
                  />
                ) : (
                  <TaWorkspace
                    token={token}
                    lab={activeLab}
                    queue={queue}
                    onRefreshQueue={handleRefreshQueue}
                    onConfirmLegacy={handleConfirmLegacy}
                    onReviewVerdict={handleReviewVerdict}
                    onPublish={handlePublish}
                    onError={(msg) => reportStatus(msg, 'error')}
                  />
                )}
              </div>
            )}
          </main>
        </div>
      )}

      <footer className="app-footer">
        <div className="app-footer-inner muted">
          <span>LeeTKOB C++17 Automated Lab Sandbox &amp; Constraint Review</span>
          <span>{version ? `v${version.version} · ${version.commit}` : 'v1.0.0'}</span>
        </div>
      </footer>
    </div>
  );
}
