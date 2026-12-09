import styles from './DashboardLayout.module.css';
import StatusPill from '../components/StatusPill.jsx';

/**
 * Application shell: sidebar navigation, status indicator and content area.
 * @param {{
 *   routes: Array<{id: string, label: string}>,
 *   currentRouteId: string,
 *   onNavigate: (id: string) => void,
 *   status: {status: string, label: string},
 *   children: React.ReactNode
 * }} props
 */
export default function DashboardLayout({ routes, currentRouteId, onNavigate, status, children }) {
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>AK</span>
          <div>
            <h1 className={styles.brandName}>AK Internal</h1>
            <p className={styles.brandTag}>Multi-Browser Workspace</p>
          </div>
        </div>

        <nav className={styles.nav} aria-label="Main navigation">
          {routes.map((route) => (
            <button
              key={route.id}
              type="button"
              className={`${styles.navItem} ${route.id === currentRouteId ? styles.navItemActive : ''}`}
              onClick={() => onNavigate(route.id)}
            >
              {route.label}
            </button>
          ))}
        </nav>

        <div className={styles.sidebarFooter}>
          <StatusPill status={status.status} label={status.label} />
          <span className={styles.version}>v0.1.0 - foundation</span>
        </div>
      </aside>

      <main className={styles.content}>{children}</main>
    </div>
  );
}
