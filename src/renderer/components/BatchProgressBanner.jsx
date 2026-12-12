import styles from './BatchProgressBanner.module.css';

/**
 * Reusable live progress indicator banner with progress bar + Cancel action
 * used during staggered batch Start All / Stop All session operations.
 */
export default function BatchProgressBanner({ progress, onCancel, testId = 'batch-progress-banner' }) {
  if (!progress) return null;

  const total = Math.max(1, Number(progress.total) || 1);
  const current = Math.min(total, Math.max(1, Number(progress.current) || 1));
  const percent = Math.round((current / total) * 100);

  return (
    <div className={styles.banner} role="status" aria-live="polite" data-testid={testId}>
      <div className={styles.topRow}>
        <div className={styles.labelGroup}>
          <span className={styles.spinner} aria-hidden="true" />
          <span className={styles.message}>
            {progress.action} session {current} of {total}
            {progress.itemName ? `: ${progress.itemName}` : ''}...
          </span>
        </div>

        <div className={styles.rightControls}>
          <span className={styles.counter}>
            {current} / {total} ({percent}%)
          </span>
          {typeof onCancel === 'function' ? (
            <button type="button" className={styles.cancelBtn} onClick={onCancel}>
              Cancel
            </button>
          ) : null}
        </div>
      </div>

      <div className={styles.track} aria-hidden="true">
        <div className={styles.fill} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
