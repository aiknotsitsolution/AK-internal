import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Live resource snapshot, per-session history and threshold events.
 */
export function useMonitoring({ pollMs = 3000 } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [selectedSessionId, setSelectedSessionId] = useState(null);
  const [history, setHistory] = useState([]);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);

  const loadOnce = useCallback(
    async (sessionId) => {
      const snap = await api.getMonitoringSnapshot();
      setSnapshot(snap);
      setEvents((await api.getMonitoringEvents(50)) || []);
      if (sessionId) {
        setHistory((await api.getMonitoringHistory(sessionId, 100)) || []);
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (!cancelled) await loadOnce(selectedSessionId);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      }
    };
    load();
    const timer = setInterval(load, pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedSessionId, loadOnce, pollMs]);

  useEffect(() => {
    if (!selectedSessionId) setHistory([]);
  }, [selectedSessionId]);

  const refresh = useCallback(async () => {
    try {
      await loadOnce(selectedSessionId);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [loadOnce, selectedSessionId]);

  return {
    snapshot,
    selectedSessionId,
    setSelectedSessionId,
    history,
    events,
    error,
    clearError: () => setError(null),
    refresh,
  };
}
