import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Manage Embedded Browser POC navigation state and IPC actions for the active embedded session.
 * @param {string | null} activeSessionId
 */
export function useEmbeddedBrowser(activeSessionId) {
  const [navState, setNavState] = useState(null);
  const [navError, setNavError] = useState(null);

  useEffect(() => {
    if (!activeSessionId) {
      setNavState(null);
      return undefined;
    }

    let cancelled = false;
    api
      .getEmbeddedState(activeSessionId)
      .then((state) => {
        if (!cancelled && state) setNavState(state);
      })
      .catch(() => {});

    let unsubscribe = () => {};
    try {
      unsubscribe = api.onEmbeddedStateChanged((state) => {
        if (!cancelled && state && state.sessionId === activeSessionId) {
          setNavState(state);
        }
      });
    } catch {
      // Bridge unavailable in plain browser preview.
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeSessionId]);

  const openEmbedded = useCallback(async (sessionId, options = {}) => {
    setNavError(null);
    try {
      await api.openEmbedded(sessionId, options);
      return { ok: true };
    } catch (err) {
      const msg = errorMessage(err);
      setNavError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const closeEmbedded = useCallback(async (sessionId) => {
    setNavError(null);
    try {
      await api.closeEmbedded(sessionId);
      setNavState(null);
      return { ok: true };
    } catch (err) {
      const msg = errorMessage(err);
      setNavError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const navigate = useCallback(async (sessionId, url) => {
    setNavError(null);
    try {
      const updated = await api.navigateEmbedded(sessionId, url);
      if (updated) setNavState(updated);
      return { ok: true };
    } catch (err) {
      const msg = errorMessage(err);
      setNavError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const goBack = useCallback(async (sessionId) => {
    setNavError(null);
    try {
      const updated = await api.embeddedGoBack(sessionId);
      if (updated) setNavState(updated);
    } catch (err) {
      setNavError(errorMessage(err));
    }
  }, []);

  const goForward = useCallback(async (sessionId) => {
    setNavError(null);
    try {
      const updated = await api.embeddedGoForward(sessionId);
      if (updated) setNavState(updated);
    } catch (err) {
      setNavError(errorMessage(err));
    }
  }, []);

  const reload = useCallback(async (sessionId) => {
    setNavError(null);
    try {
      const updated = await api.embeddedReload(sessionId);
      if (updated) setNavState(updated);
    } catch (err) {
      setNavError(errorMessage(err));
    }
  }, []);

  const syncBounds = useCallback(async (sessionId, bounds) => {
    try {
      await api.setEmbeddedBounds(sessionId, bounds);
    } catch {
      // Ignore transient teardown races.
    }
  }, []);

  const setVisible = useCallback(async (sessionId, visible) => {
    try {
      await api.setEmbeddedVisible(sessionId, visible);
    } catch {
      // Ignore transient teardown races.
    }
  }, []);

  return {
    navState,
    navError,
    clearNavError: () => setNavError(null),
    openEmbedded,
    closeEmbedded,
    navigate,
    goBack,
    goForward,
    reload,
    syncBounds,
    setVisible,
  };
}
