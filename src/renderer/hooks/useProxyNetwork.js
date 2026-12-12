import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Manage session network bindings (Manual/Tor), provider list, Tor status,
 * egress comparison, leak tests, rotation, and Browser Privacy Manager profiles/audits.
 */
export function useProxyNetwork() {
  const [bindings, setBindings] = useState([]);
  const [providers, setProviders] = useState([]);
  const [privacyProfiles, setPrivacyProfiles] = useState([]);
  const [torStatus, setTorStatus] = useState(null);
  const [egressComparison, setEgressComparison] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyIds, setBusyIds] = useState(() => new Set());

  const refreshSummaries = useCallback(async () => {
    try {
      const [tor, cmp] = await Promise.all([api.getTorStatus(), api.compareEgressIps()]);
      setTorStatus(tor || null);
      setEgressComparison(cmp || null);
    } catch {
      // Non-fatal in preview mode.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unsubProxy = () => {};
    let unsubPrivacy = () => {};

    Promise.all([
      api.listProxyBindings(),
      api.listProxyProviders(),
      api.listPrivacyStates(),
      api.getTorStatus(),
      api.compareEgressIps(),
    ])
      .then(([loadedBindings, loadedProviders, loadedPrivacy, loadedTor, loadedCmp]) => {
        if (!cancelled) {
          setBindings(Array.isArray(loadedBindings) ? loadedBindings : []);
          setProviders(Array.isArray(loadedProviders) ? loadedProviders : []);
          setPrivacyProfiles(Array.isArray(loadedPrivacy) ? loadedPrivacy : []);
          setTorStatus(loadedTor || null);
          setEgressComparison(loadedCmp || null);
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
      unsubProxy = api.onProxyStateChanged((updated) => {
        if (!cancelled && Array.isArray(updated)) {
          setBindings(updated);
          refreshSummaries();
        }
      });
    } catch {
      // Bridge unavailable in plain browser preview.
    }

    try {
      unsubPrivacy = api.onPrivacyStateChanged((updated) => {
        if (!cancelled && Array.isArray(updated)) {
          setPrivacyProfiles(updated);
        }
      });
    } catch {
      // Bridge unavailable in plain browser preview.
    }

    return () => {
      cancelled = true;
      unsubProxy();
      unsubPrivacy();
    };
  }, [refreshSummaries]);

  const setBusy = useCallback((id, active) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const runAction = useCallback(
    async (sessionId, fn) => {
      setError(null);
      setBusy(sessionId, true);
      try {
        const result = await fn();
        await refreshSummaries();
        return { ok: true, result };
      } catch (err) {
        const msg = errorMessage(err);
        setError(msg);
        await refreshSummaries();
        return { ok: false, error: msg };
      } finally {
        setBusy(sessionId, false);
      }
    },
    [setBusy, refreshSummaries]
  );

  return {
    bindings,
    providers,
    privacyProfiles,
    torStatus,
    egressComparison,
    loading,
    error,
    busyIds,
    clearError: () => setError(null),
    refreshSummaries,
    configureProxy: (sessionId, payload) =>
      runAction(sessionId, () => api.configureProxy(sessionId, payload)),
    disconnectProxy: (sessionId) => runAction(sessionId, () => api.disconnectProxy(sessionId)),
    verifyEgress: (sessionId) => runAction(sessionId, () => api.verifyProxyEgress(sessionId)),
    runLeakTest: (sessionId) => runAction(sessionId, () => api.runLeakTest(sessionId)),
    rotateProxy: (sessionId) => runAction(sessionId, () => api.rotateProxy(sessionId)),
    configurePrivacy: (sessionId, payload) =>
      runAction(sessionId, () => api.configurePrivacy(sessionId, payload)),
    runPrivacyAudit: (sessionId) => runAction(sessionId, () => api.runPrivacyAudit(sessionId)),
  };
}
