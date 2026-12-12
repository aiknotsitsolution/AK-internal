import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Account metadata, the optional OS-vault credential status and session links.
 * Credential values are write-only: this hook never receives or stores them.
 */
export function useAccounts() {
  const [accounts, setAccounts] = useState([]);
  const [groups, setGroups] = useState([]);
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const [list, groupList] = await Promise.all([
        api.listAccounts({ search, group: groupFilter }),
        api.listAccountGroups(),
      ]);
      setAccounts(Array.isArray(list) ? list : []);
      setGroups(Array.isArray(groupList) ? groupList : []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [search, groupFilter]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    let unsubscribe = () => {};
    try {
      unsubscribe = api.onAccountsChanged(() => {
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
        const text = typeof message === 'function' ? message(result) : message;
        if (text) setNotice(text);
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
    accounts,
    groups,
    search,
    setSearch,
    groupFilter,
    setGroupFilter,
    loading,
    busy,
    error,
    notice,
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
    refresh,
    createAccount: (payload) => run(() => api.createAccount(payload), 'Account created.'),
    updateAccount: (accountId, patch) =>
      run(() => api.updateAccount(accountId, patch), 'Account updated.'),
    deleteAccount: (accountId) =>
      run(() => api.deleteAccount(accountId), 'Account deleted and session links cleared.'),
    setCredential: (accountId, secret) =>
      run(
        () => api.setAccountCredential(accountId, secret),
        'Credential stored in the OS-encrypted vault.'
      ),
    clearCredential: (accountId) =>
      run(() => api.clearAccountCredential(accountId), 'Credential removed from the vault.'),
    linkSession: (accountId, sessionId) =>
      run(() => api.linkAccountSession(accountId, sessionId), 'Session linked.'),
    unlinkSession: (sessionId) =>
      run(() => api.unlinkAccountSession(sessionId), 'Session unlinked.'),
    exportAccounts: () =>
      run(
        () => api.exportAccounts(),
        (result) =>
          result?.canceled
            ? null
            : `Exported ${result?.accountCount ?? 0} account(s) (metadata only, no credentials).`
      ),
    importAccounts: () =>
      run(
        () => api.importAccounts(),
        (result) =>
          result?.canceled
            ? null
            : `Imported ${result?.imported ?? 0}, skipped ${result?.skipped ?? 0}${
                result?.errors?.length ? `, ${result.errors.length} row error(s)` : ''
              }.`
      ),
  };
}
