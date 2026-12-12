import { useAppInfo } from '../hooks/useAppInfo.js';
import { useSessions } from '../hooks/useSessions.js';
import { useProxyNetwork } from '../hooks/useProxyNetwork.js';
import { SESSION_STATUS } from '../../shared/validation/session.js';
import { PROXY_STATUS } from '../../shared/validation/proxy.js';
import styles from './OverviewPage.module.css';

const MODULE_STATUS = [
  {
    name: 'Browser Sessions & Embedded View',
    phase: 'Active · Phase 1B–3B',
    active: true,
    note: 'External Playwright Chromium windows and Embedded WebContentsView sessions with isolated persistent profiles and Start/Stop controls.',
  },
  {
    name: 'SQLite Storage & Credentials',
    phase: 'Active · Phase 2 + W-2',
    active: true,
    note: 'Versioned node:sqlite persistence (v2), safeStorage-encrypted proxy secrets, and hardened canonical origin/IPC validation.',
  },
  {
    name: 'Network & Proxies',
    phase: 'Active · Phase 4',
    active: true,
    note: 'Provider-independent proxy allocation, egress IP verification, fail-closed policy, WebRTC UDP mitigation, and leak diagnostics.',
  },
  {
    name: 'Privacy & Fingerprint Audit',
    phase: 'Planned · Phase 5',
    active: false,
    note: 'Fingerprint exposure checks, DNS canary verification, and session-wise privacy audit dashboard.',
  },
  {
    name: 'Hybrid Browser & Automation',
    phase: 'Planned · Phase 6+',
    active: false,
    note: 'Unified Embedded/External mode switching, multi-tab controls, live resource monitoring, and authorized task scheduling.',
  },
];

export default function OverviewPage() {
  const { status, info, error } = useAppInfo();
  const { sessions } = useSessions();
  const { bindings } = useProxyNetwork();
  const runningSessions = sessions.filter((s) => s.status === SESSION_STATUS.RUNNING).length;
  const verifiedProxies = bindings.filter((b) => b.status === PROXY_STATUS.VERIFIED).length;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h2 className={styles.title}>Overview</h2>
        <p className={styles.subtitle}>
          Multi-browser workspace with SQLite persistence, Embedded WebContentsView, Playwright
          sessions, and proxy isolation.
        </p>
      </header>

      <section className={styles.cardGrid}>
        <article className={styles.card}>
          <h3 className={styles.cardTitle}>Application</h3>
          <dl className={styles.kv}>
            <dt>Name</dt>
            <dd>{info?.name ?? '-'}</dd>
            <dt>Version</dt>
            <dd>{info?.version ?? '-'}</dd>
            <dt>Platform</dt>
            <dd>{info ? `${info.platform} (${info.arch})` : '-'}</dd>
          </dl>
        </article>

        <article className={styles.card}>
          <h3 className={styles.cardTitle}>Runtime</h3>
          <dl className={styles.kv}>
            <dt>Electron</dt>
            <dd>{info?.electron ?? '-'}</dd>
            <dt>Chromium</dt>
            <dd>{info?.chrome ?? '-'}</dd>
            <dt>Node.js</dt>
            <dd>{info?.node ?? '-'}</dd>
          </dl>
        </article>

        <article className={styles.card}>
          <h3 className={styles.cardTitle}>Bridge & Sessions</h3>
          <dl className={styles.kv}>
            <dt>Preload API</dt>
            <dd>{status === 'ready' ? 'Connected' : status}</dd>
            <dt>Configured sessions</dt>
            <dd>{sessions.length}</dd>
            <dt>Running sessions</dt>
            <dd>{runningSessions}</dd>
            <dt>Proxy bindings</dt>
            <dd>
              {bindings.length} ({verifiedProxies} verified)
            </dd>
          </dl>
          {error ? <p className={styles.error}>{error}</p> : null}
        </article>
      </section>

      <section>
        <h3 className={styles.sectionTitle}>Module Status</h3>
        <div className={styles.moduleList}>
          {MODULE_STATUS.map((module) => (
            <article key={module.name} className={styles.moduleRow}>
              <div>
                <h4 className={styles.moduleName}>{module.name}</h4>
                <p className={styles.moduleNote}>{module.note}</p>
              </div>
              <span
                className={`${styles.phaseTag} ${module.active ? styles.phaseTagActive : styles.phaseTagPlanned}`}
              >
                {module.phase}
              </span>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
