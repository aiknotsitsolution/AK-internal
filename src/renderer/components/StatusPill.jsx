import styles from './StatusPill.module.css';

/**
 * Small presentational status indicator.
 * @param {{status?: 'loading'|'ready'|'error'|'idle', label: string}} props
 */
export default function StatusPill({ status = 'idle', label }) {
  return (
    <span className={`${styles.pill} ${styles[status] || styles.idle}`}>
      <span className={styles.dot} aria-hidden="true" />
      {label}
    </span>
  );
}
