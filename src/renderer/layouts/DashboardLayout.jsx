import styles from "./DashboardLayout.module.css";
import StatusPill from "../components/StatusPill.jsx";
import appLogo from "../assets/Ak-internal-icon.png";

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
export default function DashboardLayout({
  routes,
  currentRouteId,
  onNavigate,
  status,
  runningCount = 0,
  children,
}) {
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <img
            src={appLogo}
            alt="AK Internal logo"
            className={styles.brandLogo}
          />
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
              className={`${styles.navItem} ${route.id === currentRouteId ? styles.navItemActive : ""}`}
              onClick={() => onNavigate(route.id)}
            >
              <span>{route.label}</span>
              {route.id === "running-sessions" && runningCount > 0 ? (
                <span className={styles.navCount}>{runningCount}</span>
              ) : null}
            </button>
          ))}
        </nav>

        <div className={styles.sidebarFooter}>
          <StatusPill status={status.status} label={status.label} />
          <span className={styles.version}>v0.1.0 - Phase 4</span>
        </div>
      </aside>

      <main className={styles.content}>{children}</main>
    </div>
  );
}
