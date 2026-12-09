import { useAppInfo } from '../hooks/useAppInfo.js';
import { useSessions } from '../hooks/useSessions.js';
import { SESSION_STATUS } from '../../shared/validation/session.js';
import { formatBytes } from '../../shared/utils/format.js';
import styles from './OverviewPage.module.css';

const MODULE_STATUS = [
  {
    name: 'Browser Sessions',
    phase: 'Phase 1B',
    note: 'Isolated visible Chromium sessions, persistent profiles, and Start/Stop controls are active.',
  },
  { name: 'Network & Proxies', phase: 'Phase 4', note: 'Per-session proxy configuration is supported on launch; egress checks arrive in Phase 4.' },
  { name: 'Automation & Tasks', phase: 'Phase 5', note: 'Authorized workflows and scheduling are not implemented yet.' },
  { name: 'Monitoring & Logs', phase: 'Phase 3+', note: 'Live resource monitoring UI is not implemented yet.' },
];

export default function OverviewPage() {
  const { status, info, error } = useAppInfo();
  const { sessions } = useSessions();
  const runningSessions = sessions.filter((s) => s.status === SESSION_STATUS.RUNNING).length;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h2 className={styles.title}>Overview</h2>
        <p className={styles.subtitle}>
          Electron + React + Vite workspace with isolated Chromium session management.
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
            <dt>Sample size helper</dt>
            <dd>{formatBytes(1536)}</dd>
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
              <span className={styles.phaseTag}>{module.phase}</span>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
