import { useState } from 'react';
import StatusPill from '../components/StatusPill.jsx';
import EmbeddedBrowserPanel from '../components/EmbeddedBrowserPanel.jsx';
import { useSessions } from '../hooks/useSessions.js';
import { useEmbeddedBrowser } from '../hooks/useEmbeddedBrowser.js';
import { SESSION_STATUS } from '../../shared/validation/session.js';
import styles from './SessionsPage.module.css';

const PILL_STATE_MAP = {
  [SESSION_STATUS.RUNNING]: { status: 'ready', label: 'Running' },
  [SESSION_STATUS.STARTING]: { status: 'loading', label: 'Starting' },
  [SESSION_STATUS.STOPPING]: { status: 'loading', label: 'Stopping' },
  [SESSION_STATUS.ERROR]: { status: 'error', label: 'Error' },
  [SESSION_STATUS.STOPPED]: { status: 'idle', label: 'Stopped' },
};

function formatTimestamp(iso) {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleString();
}

export default function SessionsPage() {
  const {
    sessions,
    loading,
    error,
    busyIds,
    clearError,
    createSession,
    startSession,
    stopSession,
    deleteSession,
  } = useSessions();

  const activeEmbeddedSession =
    sessions.find(
      (s) =>
        s.runtimeMode === 'embedded' &&
        (s.status === SESSION_STATUS.RUNNING || s.status === SESSION_STATUS.STARTING)
    ) || null;

  const {
    navState,
    navError,
    clearNavError,
    openEmbedded,
    closeEmbedded,
    navigate,
    goBack,
    goForward,
    reload,
    syncBounds,
    setVisible,
  } = useEmbeddedBrowser(activeEmbeddedSession ? activeEmbeddedSession.id : null);

  const [name, setName] = useState('');
  const [startUrl, setStartUrl] = useState('');
  const [proxyServer, setProxyServer] = useState('');
  const [proxyUsername, setProxyUsername] = useState('');
  const [proxyPassword, setProxyPassword] = useState('');
  const [proxyBypass, setProxyBypass] = useState('');
  const [creating, setCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);

  const runningCount = sessions.filter((s) => s.status === SESSION_STATUS.RUNNING).length;

  async function handleCreate() {
    if (creating) return;
    setCreating(true);
    clearError();
    setSuccessMessage(null);

    const hasProxyFields =
      proxyServer.trim() || proxyUsername.trim() || proxyPassword || proxyBypass.trim();

    const payload = {
      name,
      startUrl: startUrl.trim() || undefined,
      proxy: hasProxyFields
        ? {
            server: proxyServer,
            username: proxyUsername,
            password: proxyPassword,
            bypass: proxyBypass,
          }
        : null,
    };

    const result = await createSession(payload);
    // Clear sensitive input state promptly once handed to main process.
    setProxyPassword('');
    if (result.ok) {
      setName('');
      setStartUrl('');
      setProxyServer('');
      setProxyUsername('');
      setProxyBypass('');
      setSuccessMessage(`Session "${result.session.name}" created.`);
    }
    setCreating(false);
  }

  async function handleConfirmDelete(session) {
    setSuccessMessage(null);
    clearError();
    const res = await deleteSession(session.id);
    if (res.ok) {
      setConfirmDeleteId(null);
      setSuccessMessage(
        `Session "${session.name}" deleted from database. Browser profile directory "${session.profileId}" was preserved.`
      );
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Browser Sessions</h2>
          <p className={styles.subtitle}>
            Create and launch isolated Chromium sessions with SQLite persistence, persistent profiles, and optional per-session proxies.
          </p>
        </div>
        <div className={styles.summary}>
          <span>{sessions.length} configured</span>
          <span>•</span>
          <span>{runningCount} running</span>
        </div>
      </header>

      {error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.dismissBtn} onClick={clearError}>
            Dismiss
          </button>
        </div>
      ) : null}

      {successMessage ? (
        <div className={styles.successBanner} role="status">
          <span>{successMessage}</span>
          <button
            type="button"
            className={styles.dismissSuccessBtn}
            onClick={() => setSuccessMessage(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {activeEmbeddedSession ? (
        <EmbeddedBrowserPanel
          session={activeEmbeddedSession}
          navState={navState}
          navError={navError}
          onClearError={clearNavError}
          onClose={closeEmbedded}
          onNavigate={navigate}
          onBack={goBack}
          onForward={goForward}
          onReload={reload}
          onSyncBounds={syncBounds}
          onSetVisible={setVisible}
        />
      ) : null}

      <section className={styles.panel}>
        <h3 className={styles.panelTitle}>New Browser Session</h3>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.label}>Session Name *</span>
            <input
              type="text"
              className={styles.input}
              placeholder="e.g. QA Profile 1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Start URL (optional)</span>
            <input
              type="text"
              className={styles.input}
              placeholder="https://example.com"
              value={startUrl}
              onChange={(e) => setStartUrl(e.target.value)}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Proxy Server (optional)</span>
            <input
              type="text"
              className={styles.input}
              placeholder="http://127.0.0.1:8080 or socks5://host:1080"
              value={proxyServer}
              onChange={(e) => setProxyServer(e.target.value)}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Proxy Bypass (optional)</span>
            <input
              type="text"
              className={styles.input}
              placeholder="localhost,127.0.0.1"
              value={proxyBypass}
              onChange={(e) => setProxyBypass(e.target.value)}
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Proxy Username (optional)</span>
            <input
              type="text"
              className={styles.input}
              placeholder="Never exposed after save"
              value={proxyUsername}
              onChange={(e) => setProxyUsername(e.target.value)}
              autoComplete="off"
            />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Proxy Password (optional)</span>
            <input
              type="password"
              className={styles.input}
              placeholder="Encrypted in OS vault"
              value={proxyPassword}
              onChange={(e) => setProxyPassword(e.target.value)}
              autoComplete="new-password"
            />
          </label>
        </div>

        <div className={styles.formActions}>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={handleCreate}
            disabled={creating || !name.trim()}
          >
            {creating ? 'Creating...' : 'Create Session'}
          </button>
        </div>
      </section>

      <section>
        <h3 className={styles.sectionTitle}>Configured Sessions</h3>
        {loading ? (
          <p className={styles.emptyState}>Loading sessions...</p>
        ) : sessions.length === 0 ? (
          <p className={styles.emptyState}>
            No sessions configured yet. Create a session above to initialize a persistent profile.
          </p>
        ) : (
          <div className={styles.sessionList}>
            {sessions.map((session) => {
              const pill = PILL_STATE_MAP[session.status] || PILL_STATE_MAP[SESSION_STATUS.STOPPED];
              const isBusy = busyIds.has(session.id);
              const isActive =
                session.status === SESSION_STATUS.RUNNING ||
                session.status === SESSION_STATUS.STARTING ||
                session.status === SESSION_STATUS.STOPPING;
              const canStart =
                !isBusy &&
                (session.status === SESSION_STATUS.STOPPED ||
                  session.status === SESSION_STATUS.ERROR);
              const canStop = !isBusy && isActive;
              const canDelete = canStart;
              const isConfirmingDelete = confirmDeleteId === session.id;

              return (
                <article key={session.id} className={styles.sessionRow}>
                  <div className={styles.sessionMain}>
                    <div className={styles.sessionInfo}>
                      <div className={styles.sessionHeading}>
                        <h4 className={styles.sessionName}>{session.name}</h4>
                        <StatusPill status={pill.status} label={pill.label} />
                        {session.runtimeMode ? (
                          <span className={styles.modeTag}>
                            {session.runtimeMode === 'embedded' ? 'Embedded' : 'External'}
                          </span>
                        ) : null}
                      </div>
                      <div className={styles.metaRow}>
                        <span>ID: {session.id}</span>
                        <span>Profile: {session.profileId}</span>
                        {session.pid ? <span>PID: {session.pid}</span> : null}
                        {session.proxy ? (
                          <span>
                            Proxy: {session.proxy.server}
                            {session.proxy.hasAuth ? ' (auth)' : ''}
                          </span>
                        ) : (
                          <span>Direct connection</span>
                        )}
                      </div>
                      <div className={styles.metaRow}>
                        <span>Start URL: {session.startUrl || 'about:blank'}</span>
                        <span>Last used: {formatTimestamp(session.lastUsedAt)}</span>
                      </div>
                      {session.lastError ? (
                        <p className={styles.rowError}>{session.lastError}</p>
                      ) : null}
                    </div>

                    <div className={styles.rowActions}>
                      {canStart ? (
                        <>
                          <button
                            type="button"
                            className={styles.primaryBtn}
                            onClick={() => {
                              setSuccessMessage(null);
                              setConfirmDeleteId(null);
                              startSession(session.id);
                            }}
                          >
                            Start
                          </button>
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            disabled={Boolean(activeEmbeddedSession)}
                            title={
                              activeEmbeddedSession
                                ? 'Close the current embedded view before opening another'
                                : 'Open inside AK Internal (Embedded POC)'
                            }
                            onClick={() => {
                              setSuccessMessage(null);
                              setConfirmDeleteId(null);
                              clearError();
                              openEmbedded(session.id);
                            }}
                          >
                            Open Embedded
                          </button>
                        </>
                      ) : null}
                      {canStop ? (
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          onClick={() => {
                            setSuccessMessage(null);
                            stopSession(session.id);
                          }}
                        >
                          Stop
                        </button>
                      ) : null}
                      {canDelete && !isConfirmingDelete ? (
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => {
                            clearError();
                            setSuccessMessage(null);
                            setConfirmDeleteId(session.id);
                          }}
                        >
                          Delete
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {isConfirmingDelete ? (
                    <div className={styles.confirmBar} role="region" aria-label="Confirm deletion">
                      <span className={styles.confirmText}>
                        Delete session &ldquo;{session.name}&rdquo;? Profile directory{' '}
                        <code>{session.profileId}</code> remains preserved on disk.
                      </span>
                      <div className={styles.confirmActions}>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={isBusy}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          onClick={() => handleConfirmDelete(session)}
                          disabled={isBusy}
                        >
                          {isBusy ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
