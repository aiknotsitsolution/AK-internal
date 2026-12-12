import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Saved proxy library, connection tests, bulk assignment and health labels.
 */
export function useProxyLibrary() {
  const [library, setLibrary] = useState([]);
  const [healthOverview, setHealthOverview] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [testResult, setTestResult] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const [entries, health] = await Promise.all([
        api.listProxyLibrary(),
        api.getProxyHealthOverview(),
      ]);
      setLibrary(Array.isArray(entries) ? entries : []);
      setHealthOverview(Array.isArray(health) ? health : []);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    let unsubscribe = () => {};
    try {
      unsubscribe = api.onProxyStateChanged(() => {
        refresh();
      });
    } catch {
      // Bridge unavailable in a plain browser preview.
    }
    return () => unsubscribe();
  }, [refresh]);

  const run = useCallback(
    async (action, message) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await action();
        if (message) setNotice(message);
        await refresh();
        return { ok: true, result };
      } catch (err) {
        const msg = errorMessage(err);
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const test = useCallback(async (action) => {
    setBusy(true);
    setError(null);
    setTestResult(null);
    try {
      const result = await action();
      setTestResult(result);
      return result;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    library,
    healthOverview,
    busy,
    error,
    notice,
    testResult,
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
    clearTestResult: () => setTestResult(null),
    refresh,
    createEntry: (payload) =>
      run(() => api.saveProxyLibraryEntry(payload), 'Proxy saved to the library.'),
    updateEntry: (libraryId, patch) =>
      run(() => api.updateProxyLibraryEntry(libraryId, patch), 'Proxy library entry updated.'),
    deleteEntry: (libraryId) =>
      run(() => api.deleteProxyLibraryEntry(libraryId), 'Proxy library entry deleted.'),
    testDraft: (payload) => test(() => api.testProxyConnection(payload)),
    testEntry: (libraryId) => test(() => api.testProxyLibraryEntry(libraryId)),
    assign: (payload) => run(() => api.assignProxyLibrary(payload), 'Proxy assigned to the selected session(s).'),
  };
}
