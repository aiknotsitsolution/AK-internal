import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

const DEFAULT_FILTERS = Object.freeze({
  fileName: '',
  level: '',
  search: '',
  since: '',
  until: '',
  limit: 1000,
});

/**
 * Log files, filtered entries, sanitized export/bundle and retention actions.
 */
export function useLogs() {
  const [files, setFiles] = useState([]);
  const [entries, setEntries] = useState([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [filters, setFilters] = useState({ ...DEFAULT_FILTERS });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const buildOptions = useCallback(() => {
    const options = { limit: filters.limit };
    if (filters.fileName) options.fileName = filters.fileName;
    if (filters.level) options.level = filters.level;
    if (filters.search.trim()) options.search = filters.search.trim();
    if (filters.since) options.since = new Date(`${filters.since}T00:00:00`).toISOString();
    if (filters.until) options.until = new Date(`${filters.until}T23:59:59.999`).toISOString();
    return options;
  }, [filters]);

  const refresh = useCallback(async () => {
    try {
      const [fileList, read] = await Promise.all([
        api.listLogFiles(),
        api.readLogs(buildOptions()),
      ]);
      setFiles(Array.isArray(fileList) ? fileList : []);
      setEntries(Array.isArray(read?.entries) ? read.entries : []);
      setTotalMatched(Number(read?.totalMatched) || 0);
      setTruncated(Boolean(read?.truncated));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [buildOptions]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const run = useCallback(
    async (action, message) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await action();
        if (message) setNotice(typeof message === 'function' ? message(result) : message);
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

  return {
    files,
    entries,
    totalMatched,
    truncated,
    filters,
    busy,
    error,
    notice,
    setFilter: (key, value) => setFilters((prev) => ({ ...prev, [key]: value })),
    clearFilters: () => setFilters({ ...DEFAULT_FILTERS }),
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
    refresh,
    exportLogs: () =>
      run(
        () => api.exportLogs(buildOptions()),
        (result) =>
          result?.canceled
            ? null
            : `Exported ${result?.entries ?? 0} redacted log entries to ${result?.filePath}.`
      ),
    bundle: () =>
      run(
        () => api.buildDiagnosticBundle(),
        (result) =>
          result?.canceled
            ? null
            : `Diagnostic bundle created at ${result?.bundleDir} (${result?.files ?? 0} log files).`
      ),
    prune: () =>
      run(
        () => api.pruneLogs(),
        (result) =>
          `Pruned ${result?.removed?.length ?? 0} file(s); ${result?.kept ?? 0} kept, ${result?.totalBytes ?? 0} bytes.`
      ),
    clear: () =>
      run(() => api.clearLogs(), (result) => `Cleared ${result?.removed?.length ?? 0} log file(s).`),
  };
}
