import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Manage Embedded Browser navigation states and IPC actions across one or multiple
 * concurrent active embedded sessions.
 * @param {string | string[] | null} activeIds
 */
export function useEmbeddedBrowser(activeIds) {
  const sessionIds = useMemo(() => {
    if (Array.isArray(activeIds)) return activeIds.filter(Boolean);
    return activeIds ? [activeIds] : [];
  }, [activeIds]);

  const idsKey = sessionIds.join(',');

  const [navStatesById, setNavStatesById] = useState({});
  const [navErrorsById, setNavErrorsById] = useState({});

  useEffect(() => {
    const activeSet = new Set(idsKey ? idsKey.split(',') : []);

    // Drop stale entries for closed sessions cleanly.
    setNavStatesById((prev) => {
      const next = {};
      for (const id of activeSet) {
        if (prev[id]) next[id] = prev[id];
      }
      return next;
    });
    setNavErrorsById((prev) => {
      const next = {};
      for (const id of activeSet) {
        if (prev[id]) next[id] = prev[id];
      }
      return next;
    });

    if (activeSet.size === 0) return undefined;

    let cancelled = false;
    for (const id of activeSet) {
      api
        .getEmbeddedState(id)
        .then((state) => {
          if (!cancelled && state) {
            setNavStatesById((prev) => ({ ...prev, [id]: state }));
          }
        })
        .catch(() => {});
    }

    let unsubscribe = () => {};
    try {
      unsubscribe = api.onEmbeddedStateChanged((state) => {
        if (!cancelled && state && state.sessionId && activeSet.has(state.sessionId)) {
          setNavStatesById((prev) => ({ ...prev, [state.sessionId]: state }));
        }
      });
    } catch {
      // Bridge unavailable in plain browser preview.
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [idsKey]);

  const setSessionError = useCallback((sessionId, msg) => {
    setNavErrorsById((prev) => ({ ...prev, [sessionId]: msg }));
  }, []);

  const clearNavError = useCallback((sessionId) => {
    if (!sessionId) {
      setNavErrorsById({});
      return;
    }
    setNavErrorsById((prev) => {
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
  }, []);

  const openEmbedded = useCallback(
    async (sessionId, options = {}) => {
      clearNavError(sessionId);
      try {
        await api.openEmbedded(sessionId, options);
        return { ok: true };
      } catch (err) {
        const msg = errorMessage(err);
        setSessionError(sessionId, msg);
        return { ok: false, error: msg };
      }
    },
    [clearNavError, setSessionError]
  );

  const closeEmbedded = useCallback(
    async (sessionId) => {
      clearNavError(sessionId);
      try {
        await api.closeEmbedded(sessionId);
        setNavStatesById((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        return { ok: true };
      } catch (err) {
        const msg = errorMessage(err);
        setSessionError(sessionId, msg);
        return { ok: false, error: msg };
      }
    },
    [clearNavError, setSessionError]
  );

  const navigate = useCallback(
    async (sessionId, url) => {
      clearNavError(sessionId);
      try {
        const updated = await api.navigateEmbedded(sessionId, url);
        if (updated) setNavStatesById((prev) => ({ ...prev, [sessionId]: updated }));
        return { ok: true };
      } catch (err) {
        const msg = errorMessage(err);
        setSessionError(sessionId, msg);
        return { ok: false, error: msg };
      }
    },
    [clearNavError, setSessionError]
  );

  const goBack = useCallback(
    async (sessionId) => {
      clearNavError(sessionId);
      try {
        const updated = await api.embeddedGoBack(sessionId);
        if (updated) setNavStatesById((prev) => ({ ...prev, [sessionId]: updated }));
      } catch (err) {
        setSessionError(sessionId, errorMessage(err));
      }
    },
    [clearNavError, setSessionError]
  );

  const goForward = useCallback(
    async (sessionId) => {
      clearNavError(sessionId);
      try {
        const updated = await api.embeddedGoForward(sessionId);
        if (updated) setNavStatesById((prev) => ({ ...prev, [sessionId]: updated }));
      } catch (err) {
        setSessionError(sessionId, errorMessage(err));
      }
    },
    [clearNavError, setSessionError]
  );

  const reload = useCallback(
    async (sessionId) => {
      clearNavError(sessionId);
      try {
        const updated = await api.embeddedReload(sessionId);
        if (updated) setNavStatesById((prev) => ({ ...prev, [sessionId]: updated }));
      } catch (err) {
        setSessionError(sessionId, errorMessage(err));
      }
    },
    [clearNavError, setSessionError]
  );

  const syncBounds = useCallback(async (sessionId, bounds) => {
    try {
      await api.setEmbeddedBounds(sessionId, bounds);
    } catch {
      // Ignore transient teardown races.
    }
  }, []);

  const setVisible = useCallback(async (sessionId, visible) => {
    try {
      await api.setEmbeddedVisible(sessionId, Boolean(visible));
    } catch {
      // Ignore transient teardown races.
    }
  }, []);

  const openTab = useCallback(
    async (sessionId) => {
      clearNavError(sessionId);
      try {
        const updated = await api.openEmbeddedTab(sessionId);
        if (updated) setNavStatesById((prev) => ({ ...prev, [sessionId]: updated }));
        return { ok: true };
      } catch (err) {
        const msg = errorMessage(err);
        setSessionError(sessionId, msg);
        return { ok: false, error: msg };
      }
    },
    [clearNavError, setSessionError]
  );

  const selectTab = useCallback(
    async (sessionId, tabId) => {
      clearNavError(sessionId);
      try {
        const updated = await api.selectEmbeddedTab(sessionId, tabId);
        if (updated) setNavStatesById((prev) => ({ ...prev, [sessionId]: updated }));
      } catch (err) {
        setSessionError(sessionId, errorMessage(err));
      }
    },
    [clearNavError, setSessionError]
  );

  const closeTab = useCallback(
    async (sessionId, tabId) => {
      clearNavError(sessionId);
      try {
        const updated = await api.closeEmbeddedTab(sessionId, tabId);
        if (updated) setNavStatesById((prev) => ({ ...prev, [sessionId]: updated }));
      } catch (err) {
        setSessionError(sessionId, errorMessage(err));
      }
    },
    [clearNavError, setSessionError]
  );

  const primaryId = sessionIds[0] || null;

  return {
    navStatesById,
    navErrorsById,
    navState: primaryId ? navStatesById[primaryId] || null : null,
    navError: primaryId ? navErrorsById[primaryId] || null : null,
    clearNavError,
    openEmbedded,
    closeEmbedded,
    navigate,
    goBack,
    goForward,
    reload,
    syncBounds,
    setVisible,
    openTab,
    selectTab,
    closeTab,
  };
}
