import { useEffect, useMemo, useState } from 'react';
import StatusPill from '../components/StatusPill.jsx';
import { useSessions } from '../hooks/useSessions.js';
import { useProxyNetwork } from '../hooks/useProxyNetwork.js';
import ProxyLibraryPanel from '../components/ProxyLibraryPanel.jsx';
import { PROXY_STATUS, PROXY_TYPES, TOR_MODES } from '../../shared/validation/proxy.js';
import { SESSION_STATUS } from '../../shared/validation/session.js';
import { DEFAULT_CARD_PAGE_SIZE, paginateItems } from '../../shared/utils/gridLayout.js';
import {
  DEFAULT_PRIVACY_POLICY,
  PRIVACY_STATUS,
  WEBRTC_POLICIES,
} from '../../core/privacy-manager/privacyPolicy.js';
import styles from './NetworkPage.module.css';

const PAGE_SIZE = DEFAULT_CARD_PAGE_SIZE;

const PROXY_STATUS_PILL = {
  [PROXY_STATUS.VERIFIED]: { status: 'ready', label: 'Verified' },
  [PROXY_STATUS.CONFIGURED]: { status: 'loading', label: 'Configured (Unverified)' },
  [PROXY_STATUS.CONNECTING]: { status: 'loading', label: 'Connecting' },
  [PROXY_STATUS.VERIFYING]: { status: 'loading', label: 'Verifying' },
  [PROXY_STATUS.VERIFICATION_FAILED]: { status: 'error', label: 'Verification failed' },
  [PROXY_STATUS.PROXY_UNAVAILABLE]: { status: 'error', label: 'Proxy unavailable' },
  [PROXY_STATUS.DIRECT_DETECTED]: { status: 'error', label: 'Direct detected' },
  [PROXY_STATUS.NOT_CONFIGURED]: { status: 'idle', label: 'Not configured' },
  [PROXY_STATUS.UNKNOWN]: { status: 'idle', label: 'Unknown' },
};

function formatTime(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Never' : d.toLocaleString();
}

function formatTorBanner(torStatus) {
  if (!torStatus) return { label: 'Tor: Checking...', tone: 'neutral' };
  if (torStatus.state === 'running') {
    return {
      label: `Tor Shared Service: Running (127.0.0.1:${torStatus.socksPort})`,
      tone: 'ready',
    };
  }
  if (torStatus.state === 'external') {
    return {
      label: `Tor Local Daemon Detected (127.0.0.1:${torStatus.socksPort})`,
      tone: 'ready',
    };
  }
  if (torStatus.state === 'not_installed') {
    return {
      label: `Tor Runtime: Not Installed (set Tor path in Settings or run loopback daemon on :${torStatus.socksPort})`,
      tone: 'warn',
    };
  }
  if (torStatus.state === 'error') {
    return { label: `Tor Error: ${torStatus.error || 'Unavailable'}`, tone: 'error' };
  }
  return { label: `Tor Shared Service: Stopped (:${torStatus.socksPort})`, tone: 'neutral' };
}

export default function NetworkPage() {
  const { sessions, loading: sessionsLoading } = useSessions();
  const {
    bindings,
    providers,
    privacyProfiles,
    torStatus,
    egressComparison,
    loading: bindingsLoading,
    error,
    busyIds,
    clearError,
    configureProxy,
    disconnectProxy,
    verifyEgress,
    runLeakTest,
    rotateProxy,
    configurePrivacy,
    runPrivacyAudit,
  } = useProxyNetwork();

  const [editingSessionId, setEditingSessionId] = useState(null);
  const [diagnosticsSessionId, setDiagnosticsSessionId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [providerId, setProviderId] = useState('manual');
  const [torMode, setTorMode] = useState(TOR_MODES.SHARED);
  const [server, setServer] = useState('');
  const [proxyType, setProxyType] = useState(PROXY_TYPES.UNKNOWN);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [bypass, setBypass] = useState('');
  const [proxyRequired, setProxyRequired] = useState(true);
  const [allowDirectFallback, setAllowDirectFallback] = useState(false);
  const [verifyEgressOnStart, setVerifyEgressOnStart] = useState(true);
  const [sharedAllowed, setSharedAllowed] = useState(false);

  const [webRtcPolicy, setWebRtcPolicy] = useState(WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP);
  const [blockPermissions, setBlockPermissions] = useState(true);
  const [restrictDownloads, setRestrictDownloads] = useState(true);
  const [sendGlobalPrivacyControl, setSendGlobalPrivacyControl] = useState(true);

  const {
    items: pagedSessions,
    safePage,
    totalPages,
    rangeStart,
    rangeEnd,
    pageNumbers,
  } = useMemo(() => paginateItems(sessions, currentPage, PAGE_SIZE), [sessions, currentPage]);

  useEffect(() => {
    if (currentPage !== safePage) {
      setCurrentPage(safePage);
    }
  }, [currentPage, safePage]);

  const bindingBySession = useMemo(() => {
    const map = new Map();
    for (const b of bindings) map.set(b.sessionId, b);
    return map;
  }, [bindings]);

  const privacyBySession = useMemo(() => {
    const map = new Map();
    for (const p of privacyProfiles) map.set(p.sessionId, p);
    return map;
  }, [privacyProfiles]);

  const providerById = useMemo(() => {
    const map = new Map();
    for (const p of providers) map.set(p.id, p);
    return map;
  }, [providers]);

  // Detect verified public IPs shared across multiple sessions so the UI reports it clearly.
  const ipCounts = useMemo(() => {
    const counts = new Map();
    for (const b of bindings) {
      if (b.lastVerifiedIp && b.status === PROXY_STATUS.VERIFIED) {
        counts.set(b.lastVerifiedIp, (counts.get(b.lastVerifiedIp) || 0) + 1);
      }
    }
    return counts;
  }, [bindings]);

  function openConfigureForm(session, existing, existingPrivacy) {
    clearError();
    setNotice(null);
    setEditingSessionId(session.id);
    const activeProvider = existing?.providerId === 'tor' ? 'tor' : 'manual';
    setProviderId(activeProvider);
    setTorMode(existing?.torMode || TOR_MODES.SHARED);
    setServer(activeProvider === 'manual' ? existing?.server || '' : '');
    setProxyType(existing?.proxyType || PROXY_TYPES.UNKNOWN);
    setUsername('');
    setPassword('');
    setBypass(existing?.bypass || '');
    setProxyRequired(existing?.policy ? Boolean(existing.policy.proxyRequired) : true);
    setAllowDirectFallback(existing?.policy ? Boolean(existing.policy.allowDirectFallback) : false);
    setVerifyEgressOnStart(existing?.policy ? Boolean(existing.policy.verifyEgressOnStart) : true);
    setSharedAllowed(Boolean(existing?.sharedAllowed));

    const p = existingPrivacy?.policy || DEFAULT_PRIVACY_POLICY;
    setWebRtcPolicy(p.webRtcPolicy || WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP);
    setBlockPermissions(p.blockPermissions !== false);
    setRestrictDownloads(p.restrictDownloads !== false);
    setSendGlobalPrivacyControl(p.sendGlobalPrivacyControl !== false);
  }

  async function handleSaveNetworkAndPrivacy(sessionId) {
    setNotice(null);
    const networkPayload =
      providerId === 'tor'
        ? {
            providerId: 'tor',
            proxyType: PROXY_TYPES.TOR,
            sharedAllowed: true,
            tor: {
              torMode,
            },
            policy: {
              proxyRequired,
              allowDirectFallback,
              verifyEgressOnStart,
              verifyEgressAfterRotation: true,
            },
          }
        : {
            providerId: 'manual',
            proxyType,
            sharedAllowed,
            proxy: {
              server,
              username,
              password,
              bypass,
            },
            policy: {
              proxyRequired,
              allowDirectFallback,
              verifyEgressOnStart,
              verifyEgressAfterRotation: true,
            },
          };

    const res = await configureProxy(sessionId, networkPayload);
    // Clear password from React state immediately.
    setPassword('');
    if (!res.ok) return;

    const privRes = await configurePrivacy(sessionId, {
      webRtcPolicy,
      blockPermissions,
      restrictDownloads,
      sendGlobalPrivacyControl,
    });
    if (!privRes.ok) return;

    setUsername('');
    setEditingSessionId(null);
    setNotice(
      providerId === 'tor'
        ? 'Tor Shared Service binding & privacy settings saved. Click Verify Egress IP to test onion routing.'
        : 'Manual proxy binding & privacy settings saved. Click Verify Egress IP to confirm egress IP.'
    );
  }

  async function handleSavePrivacyOnly(sessionId) {
    setNotice(null);
    const privRes = await configurePrivacy(sessionId, {
      webRtcPolicy,
      blockPermissions,
      restrictDownloads,
      sendGlobalPrivacyControl,
    });
    if (privRes.ok) {
      setEditingSessionId(null);
      setNotice('Browser privacy policy updated (direct connectivity retained).');
    }
  }

  async function handleVerify(session) {
    setNotice(null);
    const res = await verifyEgress(session.id);
    if (res.ok) {
      const r = res.result;
      if (r.status === PROXY_STATUS.VERIFIED) {
        setNotice(`Session "${session.name}" verified egress IP: ${r.observedIp}`);
      } else {
        setNotice(`Egress verification for "${session.name}": ${r.result} (${r.error || 'failed'})`);
      }
    }
  }

  async function handleLeakTest(session) {
    setNotice(null);
    const res = await runLeakTest(session.id);
    if (res.ok) {
      setDiagnosticsSessionId(session.id);
      setNotice(`Network leak check for "${session.name}": ${res.result.overallStatus}`);
    }
  }

  async function handlePrivacyAudit(session) {
    setNotice(null);
    const res = await runPrivacyAudit(session.id);
    if (res.ok) {
      setDiagnosticsSessionId(session.id);
      setNotice(`Privacy audit completed for "${session.name}": ${res.result.overallStatus}`);
    }
  }

  async function handleRotate(session) {
    setNotice(null);
    const res = await rotateProxy(session.id);
    if (res.ok) {
      const r = res.result;
      if (!r.supported) {
        setNotice(r.reason);
      } else if (r.rotated) {
        setNotice(
          r.ipChanged
            ? `Rotated "${session.name}" IP from ${r.previousIp} to ${r.newIp}.`
            : `Circuit identity rotated for "${session.name}", but observed exit IP remained ${r.newIp || 'unchanged'}.`
        );
      }
    }
  }

  const loading = sessionsLoading || bindingsLoading;
  const torBanner = formatTorBanner(torStatus);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Network &amp; Privacy</h2>
          <p className={styles.subtitle}>
            Per-session proxy &amp; Tor routing, cross-session egress IP verification, fail-closed policy, DNS/WebRTC leak tests, and Browser Privacy Manager.
          </p>
        </div>
        <div className={styles.providerBadges}>
          {providers.map((p) => (
            <span key={p.id} className={styles.providerPill} title={p.note}>
              Provider: {p.name}
            </span>
          ))}
        </div>
      </header>

      <ProxyLibraryPanel />

      <div className={styles.statusStrip}>
        <span
          className={`${styles.stripItem} ${
            torBanner.tone === 'ready'
              ? styles.stripReady
              : torBanner.tone === 'warn'
                ? styles.stripWarn
                : torBanner.tone === 'error'
                  ? styles.stripError
                  : ''
          }`}
        >
          {torBanner.label}
        </span>

        {egressComparison ? (
          <span
            className={`${styles.stripItem} ${
              egressComparison.separationVerified
                ? styles.stripReady
                : egressComparison.sharedIpGroups?.length > 0
                  ? styles.stripWarn
                  : ''
            }`}
          >
            {egressComparison.separationVerified
              ? `Egress Separation Verified (${egressComparison.uniqueVerifiedIps} distinct IPs across ${egressComparison.verifiedCount} sessions)`
              : egressComparison.sharedIpGroups?.length > 0
                ? `Shared Egress Detected: ${egressComparison.sharedIpGroups
                    .map((g) => `${g.ip} (${g.sessionIds.length} sessions)`)
                    .join(', ')}`
                : `Egress Comparison: ${egressComparison.verifiedCount} of ${egressComparison.totalBindings} configured bindings verified`}
          </span>
        ) : null}
      </div>

      {error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.dismissBtn} onClick={clearError}>
            Dismiss
          </button>
        </div>
      ) : null}

      {notice ? (
        <div className={styles.noticeBanner} role="status">
          <span>{notice}</span>
          <button type="button" className={styles.dismissNoticeBtn} onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      {loading ? (
        <p className={styles.empty}>Loading sessions, network allocations, and privacy profiles...</p>
      ) : sessions.length === 0 ? (
        <p className={styles.empty}>
          No sessions configured yet. Create a session on the New Session tab first.
        </p>
      ) : (
        <section className={styles.cardsSection}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>Session Network &amp; Privacy Profiles</h3>
            <span className={styles.pageCountInfo}>
              Showing {rangeStart}–{rangeEnd} of {sessions.length} ({PAGE_SIZE} per page)
            </span>
          </div>

          <div className={styles.list}>
            {pagedSessions.map((session) => {
              const binding = bindingBySession.get(session.id) || null;
              const privProfile = privacyBySession.get(session.id) || {
                policy: DEFAULT_PRIVACY_POLICY,
                status: PRIVACY_STATUS.CONFIGURED,
                lastAudit: null,
              };
              const statusKey = binding?.status || PROXY_STATUS.NOT_CONFIGURED;
              const pill = PROXY_STATUS_PILL[statusKey] || PROXY_STATUS_PILL[PROXY_STATUS.UNKNOWN];
              const providerMeta = binding ? providerById.get(binding.providerId) : null;
              const supportsRotation = Boolean(providerMeta?.supportsRotation);
              const isBusy = busyIds.has(session.id);
              const isRunning =
                session.status === SESSION_STATUS.RUNNING ||
                session.status === SESSION_STATUS.STARTING ||
                session.status === SESSION_STATUS.STOPPING;
              const browserModeLabel =
                session.runtimeMode === 'embedded'
                  ? 'Embedded'
                  : session.runtimeMode === 'external'
                    ? 'External'
                    : 'Stopped';
              const directAllowed =
                !binding || !binding.policy?.proxyRequired || binding.policy?.allowDirectFallback;
              const sharedIpDuplicate =
                binding?.lastVerifiedIp && (ipCounts.get(binding.lastVerifiedIp) || 0) > 1;
              const isEditing = editingSessionId === session.id;
              const showDiagnostics = diagnosticsSessionId === session.id;
              const webRtcEffective =
                privProfile.lastAudit?.checks?.webrtc?.activePolicy ||
                binding?.leakSummary?.webrtcCheck?.policy ||
                privProfile.policy?.webRtcPolicy ||
                WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP;

              return (
                <article key={session.id} className={styles.card}>
                  <div className={styles.cardTop}>
                    <div className={styles.headingGroup}>
                      <h3 className={styles.sessionName}>{session.name}</h3>
                      <StatusPill status={pill.status} label={pill.label} />
                      <span className={styles.tag}>Mode: {browserModeLabel}</span>
                      {directAllowed ? (
                        <span className={styles.warnTag}>Direct permitted</span>
                      ) : (
                        <span className={styles.secureTag}>Fail-closed</span>
                      )}
                      {sharedIpDuplicate ? (
                        <span className={styles.warnTag}>Shared egress IP</span>
                      ) : null}
                      <span className={styles.tag}>
                        Privacy: {privProfile.lastAudit?.overallStatus || privProfile.status || 'configured'}
                      </span>
                    </div>

                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={isBusy || isRunning}
                        title={
                          isRunning
                            ? 'Stop session before changing network or privacy settings'
                            : 'Configure proxy, Tor, and privacy rules'
                        }
                        onClick={() =>
                          isEditing
                            ? setEditingSessionId(null)
                            : openConfigureForm(session, binding, privProfile)
                        }
                      >
                        {isEditing ? 'Cancel Edit' : 'Configure Network'}
                      </button>
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={isBusy || !binding}
                        onClick={() => handleVerify(session)}
                      >
                        Verify Egress IP
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={isBusy}
                        onClick={() => handleLeakTest(session)}
                      >
                        Run Leak Test
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={isBusy}
                        onClick={() => handlePrivacyAudit(session)}
                      >
                        Run Privacy Audit
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={isBusy || !binding || !supportsRotation}
                        title={
                          !binding
                            ? 'Configure network binding first'
                            : supportsRotation
                              ? 'Rotate session circuit/IP'
                              : 'Rotation unsupported on Manual static endpoints'
                        }
                        onClick={() => handleRotate(session)}
                      >
                        Rotate IP
                      </button>
                      {binding ? (
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          disabled={isBusy || isRunning}
                          title={
                            isRunning
                              ? 'Stop session before disconnecting network'
                              : 'Disconnect proxy/Tor route'
                          }
                          onClick={() => disconnectProxy(session.id)}
                        >
                          Disconnect
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() =>
                          setDiagnosticsSessionId(showDiagnostics ? null : session.id)
                        }
                      >
                        {showDiagnostics ? 'Hide Diagnostics' : 'View Diagnostics'}
                      </button>
                    </div>
                  </div>

                  <dl className={styles.metaGrid}>
                    <div>
                      <dt>Network Provider</dt>
                      <dd>{binding?.providerId || 'Direct'}</dd>
                    </div>
                    <div>
                      <dt>Route Type / Protocol</dt>
                      <dd>{binding ? `${binding.proxyType} (${binding.protocol})` : 'Direct'}</dd>
                    </div>
                    <div>
                      <dt>Endpoint / Tor Status</dt>
                      <dd>
                        {binding?.providerId === 'tor'
                          ? `Tor Shared (${binding.server} • ${torStatus?.state || 'stopped'})`
                          : binding
                            ? `${binding.server}${binding.hasAuth ? ' (auth)' : ''}`
                            : 'Direct connection'}
                      </dd>
                    </div>
                    <div>
                      <dt>Observed Public IP</dt>
                      <dd>{binding?.lastVerifiedIp || 'Unverified'}</dd>
                    </div>
                    <div>
                      <dt>DNS Exposure</dt>
                      <dd>{binding?.leakSummary?.dnsCheck?.status || 'Not tested'}</dd>
                    </div>
                    <div>
                      <dt>WebRTC Policy</dt>
                      <dd>{webRtcEffective}</dd>
                    </div>
                    <div>
                      <dt>Privacy Status</dt>
                      <dd>{privProfile.lastAudit?.overallStatus || privProfile.status}</dd>
                    </div>
                    <div>
                      <dt>Last Verification</dt>
                      <dd>{formatTime(binding?.lastVerifiedAt || privProfile.lastAuditAt)}</dd>
                    </div>
                  </dl>

                  {isEditing ? (
                    <div className={styles.editPanel}>
                      <h4 className={styles.subTitle}>Configure Session Network &amp; Privacy</h4>
                      <div className={styles.formGrid}>
                        <label className={styles.field}>
                          <span>Network Provider</span>
                          <select value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                            <option value="manual">Manual / Static Proxy (HTTP/HTTPS/SOCKS)</option>
                            <option value="tor">Tor Network (Free Shared Service)</option>
                          </select>
                        </label>

                        {providerId === 'tor' ? (
                          <label className={styles.field}>
                            <span>Tor Isolation Mode</span>
                            <select value={torMode} onChange={(e) => setTorMode(e.target.value)}>
                              <option value={TOR_MODES.SHARED}>
                                Shared Tor Service (IsolateSOCKSAuth)
                              </option>
                              <option value={TOR_MODES.DEDICATED} disabled>
                                Dedicated Tor Instance (Future High-RAM Hardware)
                              </option>
                            </select>
                          </label>
                        ) : (
                          <>
                            <label className={styles.field}>
                              <span>Proxy Server URL *</span>
                              <input
                                type="text"
                                value={server}
                                onChange={(e) => setServer(e.target.value)}
                                placeholder="http://127.0.0.1:8080 or socks5://host:1080"
                              />
                            </label>
                            <label className={styles.field}>
                              <span>Declared Proxy Type</span>
                              <select
                                value={proxyType}
                                onChange={(e) => setProxyType(e.target.value)}
                              >
                                <option value={PROXY_TYPES.UNKNOWN}>Unknown / Unclassified</option>
                                <option value={PROXY_TYPES.RESIDENTIAL}>Residential (BYO)</option>
                                <option value={PROXY_TYPES.ISP}>ISP / Static Residential</option>
                                <option value={PROXY_TYPES.DATACENTER}>Datacenter</option>
                              </select>
                            </label>
                            <label className={styles.field}>
                              <span>Username (optional)</span>
                              <input
                                type="text"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                placeholder="Encrypted via safeStorage"
                                autoComplete="off"
                              />
                            </label>
                            <label className={styles.field}>
                              <span>Password (optional)</span>
                              <input
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder="Never exposed to UI/logs"
                                autoComplete="new-password"
                              />
                            </label>
                            <label className={styles.field}>
                              <span>Bypass Rules (optional)</span>
                              <input
                                type="text"
                                value={bypass}
                                onChange={(e) => setBypass(e.target.value)}
                                placeholder="localhost,127.0.0.1"
                              />
                            </label>
                          </>
                        )}

                        <label className={styles.field}>
                          <span>WebRTC IP Handling (Privacy)</span>
                          <select
                            value={webRtcPolicy}
                            onChange={(e) => setWebRtcPolicy(e.target.value)}
                          >
                            <option value={WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP}>
                              Disable Non-Proxied UDP (Recommended)
                            </option>
                            <option value={WEBRTC_POLICIES.PUBLIC_INTERFACE_ONLY}>
                              Public Interface Only
                            </option>
                            <option value={WEBRTC_POLICIES.DEFAULT}>Default (Unrestricted)</option>
                          </select>
                        </label>
                      </div>

                      <div className={styles.checks}>
                        <label>
                          <input
                            type="checkbox"
                            checked={proxyRequired}
                            onChange={(e) => setProxyRequired(e.target.checked)}
                          />
                          Require proxy/Tor (fail closed)
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={allowDirectFallback}
                            onChange={(e) => setAllowDirectFallback(e.target.checked)}
                          />
                          Allow direct fallback on failure
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={verifyEgressOnStart}
                            onChange={(e) => setVerifyEgressOnStart(e.target.checked)}
                          />
                          Verify egress IP on start
                        </label>
                        {providerId === 'manual' ? (
                          <label>
                            <input
                              type="checkbox"
                              checked={sharedAllowed}
                              onChange={(e) => setSharedAllowed(e.target.checked)}
                            />
                            Allow sharing endpoint
                          </label>
                        ) : null}
                        <label>
                          <input
                            type="checkbox"
                            checked={blockPermissions}
                            onChange={(e) => setBlockPermissions(e.target.checked)}
                          />
                          Restrict permissions by default (embedded denies; external auto-denies prompts)
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={restrictDownloads}
                            onChange={(e) => setRestrictDownloads(e.target.checked)}
                          />
                          Block automatic downloads
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={sendGlobalPrivacyControl}
                            onChange={(e) => setSendGlobalPrivacyControl(e.target.checked)}
                          />
                          Send Sec-GPC: 1 header (header only; navigator property not overridden)
                        </label>
                      </div>

                      <div className={styles.formActions}>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={isBusy}
                          onClick={() => handleSavePrivacyOnly(session.id)}
                        >
                          Save Privacy Only
                        </button>
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          disabled={isBusy || (providerId === 'manual' && !server.trim())}
                          onClick={() => handleSaveNetworkAndPrivacy(session.id)}
                        >
                          {providerId === 'tor' ? 'Save Tor & Privacy' : 'Save Network & Privacy'}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {showDiagnostics ? (
                    <div className={styles.diagnosticsPanel}>
                      <h4 className={styles.subTitle}>Sanitized Network &amp; Privacy Diagnostics</h4>
                      <pre className={styles.diagPre}>
                        {JSON.stringify(
                          {
                            sessionId: session.id,
                            providerId: binding?.providerId || 'direct',
                            networkStatus: statusKey,
                            observedIp: binding?.lastVerifiedIp || null,
                            errorCategory: binding?.lastErrorCategory || null,
                            policy: binding?.policy || null,
                            leakSummary: binding?.leakSummary || null,
                            privacyPolicy: privProfile.policy,
                            privacyAudit: privProfile.lastAudit || null,
                          },
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>

          {totalPages > 1 ? (
            <nav className={styles.pagination} aria-label="Network sessions pagination">
              <button
                type="button"
                className={styles.pageBtn}
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>

              <div className={styles.pageNumbers}>
                {pageNumbers.map((num) => (
                  <button
                    key={num}
                    type="button"
                    className={`${styles.pageNumBtn} ${num === safePage ? styles.pageNumBtnActive : ''}`}
                    onClick={() => setCurrentPage(num)}
                    aria-current={num === safePage ? 'page' : undefined}
                  >
                    {num}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={styles.pageBtn}
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </button>
            </nav>
          ) : null}
        </section>
      )}
    </div>
  );
}
