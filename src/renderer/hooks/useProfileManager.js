import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Profile inspection, export/import and retention actions.
 */
export function useProfileManager() {
  const [summary, setSummary] = useState(null);
  const [inspections, setInspections] = useState({});
  const [retentionPreview, setRetentionPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const refreshSummary = useCallback(async () => {
    try {
      setSummary(await api.getProfileStorageSummary());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    refreshSummary();
  }, [refreshSummary]);

  const inspect = useCallback(async (sessionId) => {
    setBusy(true);
    setError(null);
    try {
      const info = await api.inspectProfile(sessionId);
      setInspections((prev) => ({ ...prev, [sessionId]: info }));
      return info;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  const exportProfile = useCallback(
    async (sessionId) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await api.exportProfile(sessionId);
        if (!result?.canceled) {
          setNotice(`Profile exported to ${result.bundleDir}`);
          await refreshSummary();
        }
        return result;
      } catch (err) {
        setError(errorMessage(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [refreshSummary]
  );

  const importProfile = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.importProfile();
      if (!result?.canceled) {
        setNotice(
          `Profile imported as new session "${result.session?.name || result.sessionId}".`
        );
        await refreshSummary();
      }
      return result;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusy(false);
    }
  }, [refreshSummary]);

  const previewRetention = useCallback(async (olderThanDays) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const candidates = await api.previewProfileRetention({ olderThanDays });
      setRetentionPreview({ olderThanDays, candidates });
      return candidates;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  const applyRetention = useCallback(
    async (olderThanDays, mode) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await api.applyProfileRetention({
          olderThanDays,
          mode,
          confirm: true,
        });
        const succeeded = result.results.filter((entry) => entry.ok).length;
        const failed = result.results.length - succeeded;
        setNotice(
          `Retention ${mode}: ${succeeded} profile(s) processed${failed > 0 ? `, ${failed} failed` : ''}.`
        );
        setRetentionPreview(null);
        await refreshSummary();
        return result;
      } catch (err) {
        setError(errorMessage(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [refreshSummary]
  );

  return {
    summary,
    inspections,
    retentionPreview,
    busy,
    error,
    notice,
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
    refreshSummary,
    inspect,
    exportProfile,
    importProfile,
    previewRetention,
    applyRetention,
  };
}
