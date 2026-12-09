// Settings validation helpers shared between main/core and renderer.
import { DEFAULT_MAX_CONCURRENT_SESSIONS } from '../constants/defaults.js';
import { validateStartUrl } from './session.js';

export const MIN_CONCURRENT_SESSIONS = 1;
export const MAX_CONCURRENT_SESSIONS_LIMIT = 20;

export const DEFAULT_SETTINGS = Object.freeze({
  maxConcurrentSessions: DEFAULT_MAX_CONCURRENT_SESSIONS,
  defaultHeadless: false,
  defaultStartUrl: 'about:blank',
});

const ALLOWED_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));

/**
 * Validate a partial or full settings update object.
 * @param {unknown} input
 * @returns {{valid: boolean, value?: object, error?: string}}
 */
export function validateSettingsPatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Settings payload must be an object.' };
  }

  const out = {};
  for (const [key, rawValue] of Object.entries(input)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { valid: false, error: `Unknown setting key "${key}".` };
    }

    if (key === 'maxConcurrentSessions') {
      const num = typeof rawValue === 'number' ? rawValue : Number(rawValue);
      if (
        !Number.isInteger(num) ||
        num < MIN_CONCURRENT_SESSIONS ||
        num > MAX_CONCURRENT_SESSIONS_LIMIT
      ) {
        return {
          valid: false,
          error: `Maximum concurrent sessions must be an integer between ${MIN_CONCURRENT_SESSIONS} and ${MAX_CONCURRENT_SESSIONS_LIMIT}.`,
        };
      }
      out.maxConcurrentSessions = num;
    } else if (key === 'defaultHeadless') {
      if (typeof rawValue !== 'boolean') {
        return { valid: false, error: 'Default headless setting must be a boolean.' };
      }
      out.defaultHeadless = rawValue;
    } else if (key === 'defaultStartUrl') {
      const urlCheck = validateStartUrl(rawValue);
      if (!urlCheck.valid) {
        return { valid: false, error: urlCheck.error };
      }
      out.defaultStartUrl = urlCheck.value;
    }
  }

  if (Object.keys(out).length === 0) {
    return { valid: false, error: 'At least one valid setting must be provided.' };
  }

  return { valid: true, value: out };
}
