import { useState } from 'react';
import { useSessions } from '../hooks/useSessions.js';
import { PROXY_TYPES } from '../../shared/validation/proxy.js';
import styles from './SessionsPage.module.css';

export default function NewSessionPage({ onNavigate }) {
  const { error, clearError, createSession } = useSessions();

  const [name, setName] = useState('');
  const [startUrl, setStartUrl] = useState('');
  const [proxyServer, setProxyServer] = useState('');
  const [proxyType, setProxyType] = useState(PROXY_TYPES.UNKNOWN);
  const [proxyBypass, setProxyBypass] = useState('');
  const [proxyUsername, setProxyUsername] = useState('');
  const [proxyPassword, setProxyPassword] = useState('');
  const [proxyRequired, setProxyRequired] = useState(true);
  const [allowDirectFallback, setAllowDirectFallback] = useState(false);
  const [verifyEgressOnStart, setVerifyEgressOnStart] = useState(true);
  const [sharedAllowed, setSharedAllowed] = useState(false);
  const [directConnectivityAcknowledged, setDirectConnectivityAcknowledged] = useState(false);

  const [creating, setCreating] = useState(false);
  const [createdSession, setCreatedSession] = useState(null);

  const hasProxyServer = Boolean(proxyServer.trim());
  const hasAnyProxyField =
    hasProxyServer || proxyUsername.trim() || proxyPassword || proxyBypass.trim();

  async function handleCreate(e) {
    e.preventDefault();
    if (creating || !name.trim()) return;

    setCreating(true);
    clearError();
    setCreatedSession(null);

    const payload = {
      name,
      startUrl: startUrl.trim() || undefined,
      proxy: hasAnyProxyField
        ? {
            server: proxyServer,
            username: proxyUsername,
            password: proxyPassword,
            bypass: proxyBypass,
          }
        : null,
      ...(hasProxyServer
        ? {
            proxyType,
            sharedAllowed,
            proxyPolicy: {
              proxyRequired,
              allowDirectFallback,
              verifyEgressOnStart,
              verifyEgressAfterRotation: true,
            },
          }
        : {
            // Explicit operator decision to run without a proxy/Tor route.
            directConnectivityAcknowledged,
          }),
    };

    const result = await createSession(payload);
    // Clear sensitive input state promptly once handed to main process.
    setProxyPassword('');

    if (result.ok) {
      setName('');
      setStartUrl('');
      setProxyServer('');
      setProxyType(PROXY_TYPES.UNKNOWN);
      setProxyBypass('');
      setProxyUsername('');
      setProxyRequired(true);
      setAllowDirectFallback(false);
      setVerifyEgressOnStart(true);
      setSharedAllowed(false);
      setDirectConnectivityAcknowledged(false);
      setCreatedSession(result.session);
    }
    setCreating(false);
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>New Session</h2>
          <p className={styles.subtitle}>
            Create an isolated browser profile with optional per-session proxy allocation and
            fail-closed network policy.
          </p>
        </div>
        {onNavigate ? (
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => onNavigate('sessions')}
          >
            View All Browser Sessions
          </button>
        ) : null}
      </header>

      {error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.dismissBtn} onClick={clearError}>
            Dismiss
          </button>
        </div>
      ) : null}

      {createdSession ? (
        <div className={styles.successBanner} role="status">
          <span>
            Session &ldquo;{createdSession.name}&rdquo; created ({createdSession.id}).
          </span>
          <div className={styles.inlineActions}>
            {onNavigate ? (
              <>
                <button
                  type="button"
                  className={styles.dismissSuccessBtn}
                  onClick={() => onNavigate('sessions')}
                >
                  Open All Browser Sessions
                </button>
                {createdSession.proxy ? (
                  <button
                    type="button"
                    className={styles.dismissSuccessBtn}
                    onClick={() => onNavigate('network')}
                  >
                    Open Network &amp; Proxies
                  </button>
                ) : null}
              </>
            ) : null}
            <button
              type="button"
              className={styles.dismissSuccessBtn}
              onClick={() => setCreatedSession(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <form className={styles.panel} onSubmit={handleCreate}>
        <h3 className={styles.panelTitle}>Session Details</h3>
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
              required
            />
            <span className={styles.fieldHint}>
              Required unique display label for this browser profile.
            </span>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Start URL (optional)</span>
            <input
              type="text"
              className={styles.input}
              placeholder="https://example.com (defaults to Settings value)"
              value={startUrl}
              onChange={(e) => setStartUrl(e.target.value)}
            />
            <span className={styles.fieldHint}>
              Only http://, https://, or about:blank URLs are permitted.
            </span>
          </label>
        </div>

        <h3 className={`${styles.panelTitle} ${styles.panelSectionHeading}`}>
          Per-Session Proxy Configuration (Optional)
        </h3>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.label}>Proxy Server</span>
            <input
              type="text"
              className={styles.input}
              placeholder="http://127.0.0.1:8080 or socks5://host:1080"
              value={proxyServer}
              onChange={(e) => setProxyServer(e.target.value)}
            />
            <span className={styles.fieldHint}>Supports http://, https://, socks4://, socks5://</span>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Proxy Type</span>
            <select
              className={styles.input}
              value={proxyType}
              onChange={(e) => setProxyType(e.target.value)}
              disabled={!hasProxyServer}
            >
              <option value={PROXY_TYPES.UNKNOWN}>Unknown / Custom</option>
              <option value={PROXY_TYPES.RESIDENTIAL}>Residential</option>
              <option value={PROXY_TYPES.ISP}>ISP</option>
              <option value={PROXY_TYPES.DATACENTER}>Datacenter</option>
            </select>
            <span className={styles.fieldHint}>Metadata classification for isolation tracking.</span>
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
              placeholder="Encrypted in OS safeStorage"
              value={proxyPassword}
              onChange={(e) => setProxyPassword(e.target.value)}
              autoComplete="new-password"
            />
          </label>
        </div>

        {hasProxyServer ? (
          <div className={styles.policyChecks}>
            <label className={styles.checkItem}>
              <input
                type="checkbox"
                checked={proxyRequired}
                onChange={(e) => {
                  setProxyRequired(e.target.checked);
                  if (e.target.checked) setAllowDirectFallback(false);
                }}
              />
              <span>Require proxy (fail-closed; block launch/navigation on proxy error)</span>
            </label>

            <label className={styles.checkItem}>
              <input
                type="checkbox"
                checked={allowDirectFallback}
                onChange={(e) => setAllowDirectFallback(e.target.checked)}
              />
              <span>Allow direct fallback if proxy is unavailable</span>
            </label>

            <label className={styles.checkItem}>
              <input
                type="checkbox"
                checked={verifyEgressOnStart}
                onChange={(e) => setVerifyEgressOnStart(e.target.checked)}
              />
              <span>Verify egress IP before launching browser window</span>
            </label>

            <label className={styles.checkItem}>
              <input
                type="checkbox"
                checked={sharedAllowed}
                onChange={(e) => setSharedAllowed(e.target.checked)}
              />
              <span>Allow sharing this proxy endpoint with other sessions</span>
            </label>
          </div>
        ) : (
          <div className={styles.policyChecks}>
            <label className={styles.checkItem}>
              <input
                type="checkbox"
                checked={directConnectivityAcknowledged}
                onChange={(e) => setDirectConnectivityAcknowledged(e.target.checked)}
              />
              <span>
                Run this session with direct connectivity (no proxy/Tor). I understand it is not
                network-isolated.
              </span>
            </label>
            {!directConnectivityAcknowledged ? (
              <p className={styles.fieldHint}>
                No route is configured. This session will use your normal connection until a
                proxy or Tor route is added in Network.
              </p>
            ) : null}
          </div>
        )}

        <div className={styles.formActions}>
          <button
            type="submit"
            className={styles.primaryBtn}
            disabled={creating || !name.trim()}
          >
            {creating ? 'Creating...' : 'Create Session'}
          </button>
        </div>
      </form>
    </div>
  );
}
