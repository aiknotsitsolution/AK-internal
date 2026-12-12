import OverviewPage from '../pages/OverviewPage.jsx';
import AccountsPage from '../pages/AccountsPage.jsx';
import TasksPage from '../pages/TasksPage.jsx';
import MonitoringPage from '../pages/MonitoringPage.jsx';
import LogsPage from '../pages/LogsPage.jsx';
import NewSessionPage from '../pages/NewSessionPage.jsx';
import SessionsPage from '../pages/SessionsPage.jsx';
import RunningSessionsPage from '../pages/RunningSessionsPage.jsx';
import NetworkPage from '../pages/NetworkPage.jsx';
import SettingsPage from '../pages/SettingsPage.jsx';

// Lightweight route registry - no router dependency in the foundation.
export const ROUTES = Object.freeze([
  { id: 'overview', label: 'Overview', Page: OverviewPage },
  { id: 'new-session', label: 'New Session', Page: NewSessionPage },
  { id: 'accounts', label: 'Accounts', Page: AccountsPage },
  { id: 'tasks', label: 'Automation Tasks', Page: TasksPage },
  { id: 'sessions', label: 'All Browser Sessions', Page: SessionsPage },
  { id: 'running-sessions', label: 'Running Sessions', Page: RunningSessionsPage },
  { id: 'network', label: 'Network & Proxies', Page: NetworkPage },
  { id: 'monitoring', label: 'Monitoring', Page: MonitoringPage },
  { id: 'logs', label: 'Logs & Diagnostics', Page: LogsPage },
  { id: 'settings', label: 'Settings', Page: SettingsPage },
]);

export const DEFAULT_ROUTE_ID = 'overview';

export function getRoute(id) {
  return ROUTES.find((route) => route.id === id) ?? ROUTES[0];
}
