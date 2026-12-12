import { useMemo, useState } from 'react';
import { useProxyLibrary } from '../hooks/useProxyLibrary.js';
import { useSessions } from '../hooks/useSessions.js';
import { PROXY_TYPES } from '../../shared/validation/proxy.js';
import styles from './ProxyLibraryPanel.module.css';

const EMPTY_DRAFT = Object.freeze({
  label: '',
  server: '',
  proxyType: PROXY_TYPES.UNKNOWN,
  bypass: '',
  username: '',
  password: '',
});

const HEALTH_TONE = {
  Healthy: 'ok',
  Verified: 'ok',
  'Verified (no live monitor)': 'ok',
  Degraded: 'warn',
  Unreachable: 'bad',
  'Configured, not verified': 'neutral',
  'Not configured': 'neutral',
  Unknown: 'neutral',
};

export default function ProxyLibraryPanel() {
  const libraryApi = useProxyLibrary();
  const { sessions } = useSessions();

  const [draft, setDraft] = useState({ ...EMPTY_DRAFT });
  const [editingId, setEditingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [selectedEntryId, setSelectedEntryId] = useState('');
  const [selectedSessionIds, setSelectedSessionIds] = useState([]);
  const [sharedAllowed, setSharedAllowed] = useState(false);

  const sessionNameById = useMemo(() => {
    const map = new Map();
    for (const session of sessions) map.set(session.id, session.name);
    return map;
  }, [sessions]);

  const stoppedSessions = sessions.filter(
    (session) => session.status === 'stopped' || session.status === 'error'
  );

  function updateDraft(field, value) {
    setDraft((prev) => ({ ...prev, [field]: value }));
  }

  function resetDraft() {
    setDraft({ ...EMPTY_DRAFT });
    setEditingId(null);
    libraryApi.clearTestResult();
  }

  function startEdit(entry) {
    setEditingId(entry.id);
    setDraft({
      label: entry.label,
      server: entry.server,
      proxyType: entry.proxyType,
      bypass: entry.bypass,
      username: '',
      password: '',
    });
    libraryApi.clearTestResult();
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!draft.label.trim() || !draft.server.trim()) return;
    const proxy = {
      server: draft.server,
      bypass: draft.bypass,
      username: draft.username,
      password: draft.password,
    };
    const result = editingId
      ? await libraryApi.updateEntry(editingId, { label: draft.label, proxyType: draft.proxyType, proxy })
      : await libraryApi.createEntry({
          label: draft.label,
          proxyType: draft.proxyType,
          proxy,
        });
    if (result.ok) resetDraft();
  }

  async function handleTestDraft() {
    if (!draft.server.trim()) return;
    await libraryApi.testDraft({
      proxy: {
        server: draft.server,
        bypass: draft.bypass,
        username: draft.username,
        password: draft.password,
      },
    });
  }

  function toggleSession(sessionId) {
    setSelectedSessionIds((prev) =>
      prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : [...prev, sessionId]
    );
  }

  async function handleAssign() {
    if (!selectedEntryId || selectedSessionIds.length === 0) return;
    const result = await libraryApi.assign({
      libraryId: selectedEntryId,
      sessionIds: selectedSessionIds,
      sharedAllowed,
    });
    if (result.ok) {
      setSelectedSessionIds([]);
      setSharedAllowed(false);
    }
  }

  return (
    <section className={styles.panel} aria-label="Proxy library">
      <div className={styles.header}>
        <div>
          <h3 className={styles.title}>Proxy Library</h3>
          <p className={styles.subtitle}>
            Reusable endpoints, pre-save connection tests, bulk assignment and session health.
            Credentials stay in the OS vault and are never displayed.
          </p>
        </div>
        <button type="button" className={styles.secondaryBtn} onClick={libraryApi.refresh}>
          Refresh
        </button>
      </div>

      {libraryApi.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{libraryApi.error}</span>
          <button type="button" className={styles.dismissBtn} onClick={libraryApi.clearError}>
            Dismiss
          </button>
        </div>
      ) : null}
      {libraryApi.notice ? (
        <div className={styles.successBanner} role="status">
          <span>{libraryApi.notice}</span>
          <button type="button" className={styles.dismissBtn} onClick={libraryApi.clearNotice}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className={styles.grid}>
        <form className={styles.form} onSubmit={handleSave}>
          <h4 className={styles.formTitle}>{editingId ? 'Edit library entry' : 'New library entry'}</h4>
          <label className={styles.field}>
            <span>Label *</span>
            <input
              className={styles.input}
              maxLength={60}
              value={draft.label}
              onChange={(e) => updateDraft('label', e.target.value)}
              required
            />
          </label>
          <label className={styles.field}>
            <span>Proxy server URL *</span>
            <input
              className={styles.input}
              placeholder="http://127.0.0.1:8080"
              value={draft.server}
              onChange={(e) => updateDraft('server', e.target.value)}
              required
            />
          </label>
          <div className={styles.row}>
            <label className={styles.field}>
              <span>Type</span>
              <select
                className={styles.input}
                value={draft.proxyType}
                onChange={(e) => updateDraft('proxyType', e.target.value)}
              >
                {Object.values(PROXY_TYPES).map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span>Bypass</span>
              <input
                className={styles.input}
                value={draft.bypass}
                onChange={(e) => updateDraft('bypass', e.target.value)}
                placeholder="<-loopback>"
              />
            </label>
          </div>
          <div className={styles.row}>
            <label className={styles.field}>
              <span>Username</span>
              <input
                className={styles.input}
                autoComplete="off"
                value={draft.username}
                onChange={(e) => updateDraft('username', e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Password</span>
              <input
                className={styles.input}
                type="password"
                autoComplete="new-password"
                value={draft.password}
                onChange={(e) => updateDraft('password', e.target.value)}
              />
            </label>
          </div>

          <div className={styles.actions}>
            <button type="submit" className={styles.primaryBtn} disabled={libraryApi.busy}>
              {editingId ? 'Save changes' : 'Save to library'}
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={libraryApi.busy || !draft.server.trim()}
              onClick={handleTestDraft}
            >
              Test connection
            </button>
            {editingId ? (
              <button type="button" className={styles.secondaryBtn} onClick={resetDraft}>
                Cancel
              </button>
            ) : null}
          </div>

          {libraryApi.testResult ? (
            <div
              className={
                libraryApi.testResult.ok ? styles.testOk : styles.testBad
              }
              role="status"
            >
              {libraryApi.testResult.ok
                ? `Connected in ${libraryApi.testResult.latencyMs} ms (HTTP ${libraryApi.testResult.statusCode || 'OK'}).`
                : `Connection failed: ${libraryApi.testResult.category} - ${libraryApi.testResult.error}`}
            </div>
          ) : null}
        </form>

        <div className={styles.listColumn}>
          <h4 className={styles.formTitle}>Saved endpoints ({libraryApi.library.length})</h4>
          {libraryApi.library.length === 0 ? (
            <p className={styles.empty}>No saved proxies yet.</p>
          ) : (
            libraryApi.library.map((entry) => (
              <article key={entry.id} className={styles.entryCard}>
                <div className={styles.entryTop}>
                  <strong className={styles.entryLabel}>{entry.label}</strong>
                  <span className={styles.badge}>{entry.proxyType}</span>
                  {entry.hasAuth ? <span className={styles.authBadge}>vault: stored</span> : null}
                </div>
                <div className={styles.entryServer}>{entry.server}</div>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={libraryApi.busy}
                    onClick={() => libraryApi.testEntry(entry.id)}
                  >
                    Test
                  </button>
                  <button type="button" className={styles.secondaryBtn} onClick={() => startEdit(entry)}>
                    Edit
                  </button>
                  {confirmDeleteId === entry.id ? (
                    <>
                      <button
                        type="button"
                        className={styles.dangerBtn}
                        disabled={libraryApi.busy}
                        onClick={() => {
                          libraryApi.deleteEntry(entry.id);
                          setConfirmDeleteId(null);
                        }}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      onClick={() => setConfirmDeleteId(entry.id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
            ))
          )}

          <h4 className={styles.formTitle}>Bulk assignment</h4>
          <div className={styles.assignBox}>
            <label className={styles.field}>
              <span>Library entry</span>
              <select
                className={styles.input}
                value={selectedEntryId}
                onChange={(e) => setSelectedEntryId(e.target.value)}
              >
                <option value="">Select a saved proxy…</option>
                {libraryApi.library.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label} ({entry.server})
                  </option>
                ))}
              </select>
            </label>

            <div className={styles.sessionChecks}>
              {stoppedSessions.length === 0 ? (
                <span className={styles.empty}>No stopped sessions available.</span>
              ) : (
                stoppedSessions.map((session) => (
                  <label key={session.id} className={styles.checkItem}>
                    <input
                      type="checkbox"
                      checked={selectedSessionIds.includes(session.id)}
                      onChange={() => toggleSession(session.id)}
                    />
                    {session.name}
                  </label>
                ))
              )}
            </div>

            <label className={styles.checkItem}>
              <input
                type="checkbox"
                checked={sharedAllowed}
                onChange={(e) => setSharedAllowed(e.target.checked)}
              />
              Allow the same endpoint on multiple sessions (explicit sharing)
            </label>

            <button
              type="button"
              className={styles.primaryBtn}
              disabled={
                libraryApi.busy || !selectedEntryId || selectedSessionIds.length === 0
              }
              onClick={handleAssign}
            >
              Assign to {selectedSessionIds.length || 0} session(s)
            </button>
          </div>
        </div>
      </div>

      <div className={styles.healthSection}>
        <h4 className={styles.formTitle}>Session network health</h4>
        {libraryApi.healthOverview.length === 0 ? (
          <p className={styles.empty}>No proxy bindings yet.</p>
        ) : (
          <div className={styles.healthList}>
            {libraryApi.healthOverview.map((item) => (
              <div key={item.sessionId} className={styles.healthRow}>
                <span className={styles.healthSession}>
                  {sessionNameById.get(item.sessionId) || item.sessionId}
                </span>
                <span
                  className={`${styles.healthBadge} ${styles[`tone${HEALTH_TONE[item.label] || 'neutral'}`]}`}
                >
                  {item.label}
                </span>
                <span className={styles.healthServer}>{item.server}</span>
                <span className={styles.healthMeta}>
                  {item.verifiedIp
                    ? `IP ${item.verifiedIp}`
                    : item.staleObservedIp
                      ? 'stale IP ignored'
                      : 'no verified IP'}
                  {item.lastErrorCategory ? ` • ${item.lastErrorCategory}` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
