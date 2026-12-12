import { useLogs } from '../hooks/useLogs.js';
import { formatBytes } from '../../shared/utils/format.js';
import styles from './LogsPage.module.css';

const LEVELS = ['debug', 'info', 'warn', 'error'];

const LEVEL_TONE = {
  error: 'levelError',
  warn: 'levelWarn',
  info: 'levelInfo',
  debug: 'levelDebug',
};

function formatTime(timestamp) {
  if (!timestamp) return '-';
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleString();
}

export default function LogsPage() {
  const logs = useLogs();

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Logs &amp; Diagnostics</h2>
          <p className={styles.subtitle}>
            Redacted application logs with level, date and text filters, a sanitized export and a
            support bundle. Retention defaults to 14 days / 50 MB.
          </p>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.secondaryBtn} disabled={logs.busy} onClick={logs.exportLogs}>
            Export JSON
          </button>
          <button type="button" className={styles.secondaryBtn} disabled={logs.busy} onClick={logs.bundle}>
            Diagnostic bundle
          </button>
          <button type="button" className={styles.secondaryBtn} disabled={logs.busy} onClick={logs.prune}>
            Prune
          </button>
          <button
            type="button"
            className={styles.dangerBtn}
            disabled={logs.busy}
            onClick={() => {
              if (window.confirm('Delete all application log files? This cannot be undone.')) {
                logs.clear();
              }
            }}
          >
            Clear
          </button>
        </div>
      </header>

      {logs.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{logs.error}</span>
          <button type="button" className={styles.dismissBtn} onClick={logs.clearError}>
            Dismiss
          </button>
        </div>
      ) : null}
      {logs.notice ? (
        <div className={styles.successBanner} role="status">
          <span>{logs.notice}</span>
          <button type="button" className={styles.dismissBtn} onClick={logs.clearNotice}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className={styles.filters}>
        <select
          className={styles.input}
          value={logs.filters.fileName}
          onChange={(e) => logs.setFilter('fileName', e.target.value)}
          aria-label="Log file"
        >
          <option value="">All log files</option>
          {logs.files.map((file) => (
            <option key={file.name} value={file.name}>
              {file.name} ({formatBytes(file.sizeBytes)})
            </option>
          ))}
        </select>
        <select
          className={styles.input}
          value={logs.filters.level}
          onChange={(e) => logs.setFilter('level', e.target.value)}
          aria-label="Log level"
        >
          <option value="">All levels</option>
          {LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
        <input
          type="search"
          className={styles.input}
          placeholder="Search log text"
          value={logs.filters.search}
          onChange={(e) => logs.setFilter('search', e.target.value)}
          aria-label="Search logs"
        />
        <input
          type="date"
          className={styles.input}
          value={logs.filters.since}
          onChange={(e) => logs.setFilter('since', e.target.value)}
          aria-label="From date"
        />
        <input
          type="date"
          className={styles.input}
          value={logs.filters.until}
          onChange={(e) => logs.setFilter('until', e.target.value)}
          aria-label="To date"
        />
        <select
          className={styles.input}
          value={logs.filters.limit}
          onChange={(e) => logs.setFilter('limit', Number(e.target.value))}
          aria-label="Entry limit"
        >
          {[100, 500, 1000, 5000].map((limit) => (
            <option key={limit} value={limit}>
              {limit} entries
            </option>
          ))}
        </select>
        <button type="button" className={styles.secondaryBtn} onClick={logs.clearFilters}>
          Clear filters
        </button>
      </div>

      <div className={styles.metaRow}>
        <span>
          {logs.entries.length} shown of {logs.totalMatched} matched
          {logs.truncated ? ' (truncated)' : ''}
        </span>
        <span>{logs.files.length} log file(s)</span>
      </div>

      <section className={styles.logList} aria-label="Log entries">
        {logs.entries.length === 0 ? (
          <p className={styles.empty}>No log entries match the filters.</p>
        ) : (
          logs.entries.map((entry, index) => (
            <article key={`${entry.fileName}-${index}`} className={styles.logRow}>
              <span className={styles.logTime}>{formatTime(entry.timestamp)}</span>
              <span className={`${styles.level} ${styles[LEVEL_TONE[entry.level] || 'levelDebug']}`}>
                {entry.level}
              </span>
              <span className={styles.logMessage}>{entry.message}</span>
              <span className={styles.logFile}>{entry.fileName}</span>
            </article>
          ))
        )}
      </section>
    </div>
  );
}
