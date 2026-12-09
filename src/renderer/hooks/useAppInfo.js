import { useEffect, useState } from 'react';
import { api } from '../services/api.js';

/**
 * Load application/environment information once on mount.
 * @returns {{status: 'loading'|'ready'|'error', info: object|null, error: string|null}}
 */
export function useAppInfo() {
  const [state, setState] = useState({ status: 'loading', info: null, error: null });

  useEffect(() => {
    let cancelled = false;
    api
      .getAppInfo()
      .then((info) => {
        if (!cancelled) setState({ status: 'ready', info, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setState({ status: 'error', info: null, error: String((err && err.message) || err) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
