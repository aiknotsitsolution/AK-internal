import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Manage browser sessions state, live IPC updates, and Start/Stop/Delete actions.
 */
export function useSessions() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyIds, setBusyIds] = useState(() => new Set());

  useEffect(() => {
    let cancelled = false;
    let unsubscribe = () => {};

    api
      .listSessions()
      .then((list) => {
        if (!cancelled) {
          setSessions(Array.isArray(list) ? list : []);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorMessage(err));
          setLoading(false);
        }
      });

    try {
      unsubscribe = api.onSessionsChanged((updated) => {
        if (!cancelled && Array.isArray(updated)) {
          setSessions(updated);
        }
      });
    } catch {
      // Bridge unavailable (e.g. non-Electron preview).
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const setBusy = useCallback((id, active) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const createSession = useCallback(async (payload) => {
    setError(null);
    try {
      const created = await api.createSession(payload);
      return { ok: true, session: created };
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const startSession = useCallback(
    async (sessionId, options) => {
      setError(null);
      setBusy(sessionId, true);
      try {
        await api.startSession(sessionId, options);
        return { ok: true };
      } catch (err) {
        const msg = errorMessage(err);
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setBusy(sessionId, false);
      }
    },
    [setBusy]
  );

  const stopSession = useCallback(
    async (sessionId) => {
      setError(null);
      setBusy(sessionId, true);
      try {
        await api.stopSession(sessionId);
        return { ok: true };
      } catch (err) {
        const msg = errorMessage(err);
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setBusy(sessionId, false);
      }
    },
    [setBusy]
  );

  const deleteSession = useCallback(
    async (sessionId, options) => {
      setError(null);
      setBusy(sessionId, true);
      try {
        const res = await api.deleteSession(sessionId, options);
        return { ok: true, result: res };
      } catch (err) {
        const msg = errorMessage(err);
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setBusy(sessionId, false);
      }
    },
    [setBusy]
  );

  // Live runtime health (downloads blocked, last error, WebRTC policy, ...).
  // Errors are non-fatal: a card simply shows no health details.
  const getSessionHealth = useCallback(async (sessionId) => {
    try {
      return await api.getSessionHealth(sessionId);
    } catch {
      return null;
    }
  }, []);

  return {
    sessions,
    loading,
    error,
    busyIds,
    clearError: () => setError(null),
    createSession,
    startSession,
    stopSession,
    deleteSession,
    getSessionHealth,
  };
}
