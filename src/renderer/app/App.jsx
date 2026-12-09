import { useState } from 'react';
import DashboardLayout from '../layouts/DashboardLayout.jsx';
import { ROUTES, DEFAULT_ROUTE_ID, getRoute } from './routes.jsx';
import { useAppInfo } from '../hooks/useAppInfo.js';

export default function App() {
  const [routeId, setRouteId] = useState(DEFAULT_ROUTE_ID);
  const route = getRoute(routeId);
  const { status } = useAppInfo();

  const statusMap = {
    loading: { status: 'loading', label: 'Bridge connecting...' },
    ready: { status: 'ready', label: 'Bridge connected' },
    error: { status: 'error', label: 'Bridge error' },
  };

  return (
    <DashboardLayout
      routes={ROUTES}
      currentRouteId={route.id}
      onNavigate={setRouteId}
      status={statusMap[status] ?? statusMap.loading}
    >
      <route.Page />
    </DashboardLayout>
  );
}
