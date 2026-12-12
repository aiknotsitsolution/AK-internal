import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { DEFAULT_SETTINGS } from '../../shared/validation/settings.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Load and update persisted SQLite application settings via IPC.
 */
export function useSettings() {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [dataLocations, setDataLocations] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;

    api
      .getSettings()
      .then((loaded) => {
        if (!cancelled && loaded) {
          setSettings(loaded);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorMessage(err));
          setLoading(false);
        }
      });

    api
      .getDataLocations()
      .then((locations) => {
        if (!cancelled) setDataLocations(locations);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  const updateSettings = useCallback(async (patch) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateSettings(patch);
      setSettings(updated);
      return { ok: true, settings: updated };
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      return { ok: false, error: msg };
    } finally {
      setSaving(false);
    }
  }, []);

  const resetSettings = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.resetSettings();
      setSettings(updated);
      return { ok: true, settings: updated };
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      return { ok: false, error: msg };
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    settings,
    dataLocations,
    loading,
    saving,
    error,
    clearError: () => setError(null),
    updateSettings,
    resetSettings,
  };
}
