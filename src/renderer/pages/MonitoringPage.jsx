import { useMonitoring } from '../hooks/useMonitoring.js';
import { formatBytes } from '../../shared/utils/format.js';
import styles from './MonitoringPage.module.css';

function formatTime(iso) {
  if (!iso) return '-';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString();
}

function metricValue(value, unit) {
  if (value === null || value === undefined) return 'n/a';
  return unit ? `${value}${unit}` : String(value);
}

export default function MonitoringPage() {
  const monitoring = useMonitoring();
  const snapshot = monitoring.snapshot;
  const sessions = snapshot?.sessions || [];
  const warnings = snapshot?.warnings || [];
  const selected = sessions.find((session) => session.sessionId === monitoring.selectedSessionId) || null;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Monitoring</h2>
          <p className={styles.subtitle}>
            Measured per-session CPU, memory and process data with retained history and threshold
            warnings. Values that cannot be measured are shown as n/a with the reason.
          </p>
        </div>
        <button type="button" className={styles.secondaryBtn} onClick={monitoring.refresh}>
          Refresh
        </button>
      </header>

      {monitoring.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{monitoring.error}</span>
          <button type="button" className={styles.dismissBtn} onClick={monitoring.clearError}>
            Dismiss
          </button>
        </div>
      ) : null}

      <section className={styles.card} aria-label="Application resources">
        <h3 className={styles.cardTitle}>Application</h3>
        {snapshot ? (
          <>
            <div className={styles.metricGrid}>
              <div className={styles.metric}>
                <span>CPU</span>
                <strong>{metricValue(snapshot.app.cpuPercent, '%')}</strong>
              </div>
              <div className={styles.metric}>
                <span>Memory</span>
                <strong>{formatBytes(snapshot.app.memoryBytes)}</strong>
              </div>
              <div className={styles.metric}>
                <span>Processes</span>
                <strong>{snapshot.app.processCount}</strong>
              </div>
              <div className={styles.metric}>
                <span>Sample cost</span>
                <strong>{snapshot.durationMs} ms</strong>
              </div>
            </div>
            <p className={styles.note}>
              Sampled {formatTime(snapshot.sampledAt)}. CPU is the sum of Electron per-process
              readings (approximate). Thresholds: app {formatBytes(snapshot.thresholds?.appMemoryBytes)} /{' '}
              {snapshot.thresholds?.appCpuPercent}% CPU, session{' '}
              {formatBytes(snapshot.thresholds?.sessionMemoryBytes)} /{' '}
              {snapshot.thresholds?.sessionCpuPercent}% CPU.
            </p>
            {snapshot.app.warnings.length > 0 ? (
              <ul className={styles.warningList}>
                {snapshot.app.warnings.map((warning) => (
                  <li key={`${warning.metric}-${warning.value}`}>{warning.message}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className={styles.note}>Waiting for the first sample...</p>
        )}
      </section>

      <section className={styles.section} aria-label="Session resources">
        <h3 className={styles.sectionTitle}>Sessions ({sessions.length})</h3>
        {sessions.length === 0 ? (
          <p className={styles.note}>No sessions configured.</p>
        ) : (
          <div className={styles.sessionGrid}>
            {sessions.map((session) => {
              const sessionWarnings = warnings.filter((w) => w.sessionId === session.sessionId);
              return (
                <button
                  key={session.sessionId}
                  type="button"
                  className={`${styles.sessionCard} ${
                    monitoring.selectedSessionId === session.sessionId ? styles.sessionCardActive : ''
                  }`}
                  onClick={() => monitoring.setSelectedSessionId(session.sessionId)}
                >
                  <span className={styles.sessionTop}>
                    <strong className={styles.sessionName}>{session.name}</strong>
                    <span className={styles.badge}>{session.mode || 'idle'}</span>
                    {sessionWarnings.length > 0 ? (
                      <span className={styles.warnBadge}>{sessionWarnings.length} warning(s)</span>
                    ) : null}
                  </span>
                  <span className={styles.sessionMeta}>
                    <span>CPU {metricValue(session.cpuPercent, '%')}</span>
                    <span>RAM {session.memoryBytes === null ? 'n/a' : formatBytes(session.memoryBytes)}</span>
                    <span>Proc {session.processCount === null ? 'n/a' : session.processCount}</span>
                    <span>PID {session.pid || '-'}</span>
                    <span>{session.source}</span>
                  </span>
                  {session.note ? <span className={styles.note}>{session.note}</span> : null}
                </button>
              );
            })}
          </div>
        )}
      </section>

      <div className={styles.twoCol}>
        <section className={styles.card} aria-label="Sample history">
          <h3 className={styles.cardTitle}>History{selected ? ` - ${selected.name}` : ''}</h3>
          {!selected ? (
            <p className={styles.note}>Select a session card to see its stored samples.</p>
          ) : monitoring.history.length === 0 ? (
            <p className={styles.note}>No stored samples for this session yet.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>CPU</th>
                    <th>Memory</th>
                    <th>Proc</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {monitoring.history.map((row) => (
                    <tr key={row.id}>
                      <td>{formatTime(row.sampledAt)}</td>
                      <td>{metricValue(row.cpuPercent, '%')}</td>
                      <td>{row.memoryBytes === null ? 'n/a' : formatBytes(row.memoryBytes)}</td>
                      <td>{row.processCount ?? 'n/a'}</td>
                      <td>{row.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={styles.card} aria-label="Threshold events">
          <h3 className={styles.cardTitle}>Threshold events</h3>
          {monitoring.events.length === 0 ? (
            <p className={styles.note}>No threshold events recorded.</p>
          ) : (
            <ul className={styles.eventList}>
              {monitoring.events.map((event) => (
                <li key={event.id} className={styles.eventRow}>
                  <span className={styles.eventTime}>{formatTime(event.createdAt)}</span>
                  <span>{event.message}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
