export const SESSION_STATUS = Object.freeze({
  STOPPED: 'stopped',
  STARTING: 'starting',
  RUNNING: 'running',
  STOPPING: 'stopping',
  ERROR: 'error',
});

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const MAX_SESSION_NAME_LENGTH = 60;

/**
 * Generate a short, cross-platform filesystem-safe session ID.
 * Uses Web Crypto API (available in both Node.js 24 and browser contexts).
 * @returns {string}
 */
export function generateSessionId() {
  const ts = Date.now().toString(36);
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `sess_${ts}_${rand}`;
}

/**
 * Validate a user-provided session display name.
 * @param {unknown} name
 * @returns {{valid: boolean, value?: string, error?: string}}
 */
export function validateSessionName(name) {
  if (typeof name !== 'string') {
    return { valid: false, error: 'Session name must be a string.' };
  }
  const trimmed = name.trim();
  if (!trimmed) {
    return { valid: false, error: 'Session name is required.' };
  }
  if (trimmed.length > MAX_SESSION_NAME_LENGTH) {
    return {
      valid: false,
      error: `Session name must be ${MAX_SESSION_NAME_LENGTH} characters or fewer.`,
    };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { valid: false, error: 'Session name contains invalid control characters.' };
  }
  return { valid: true, value: trimmed };
}

/**
 * Validate an optional initial URL for a browser session.
 * Only http:, https:, or about:blank are allowed.
 * @param {unknown} url
 * @returns {{valid: boolean, value?: string, error?: string}}
 */
export function validateStartUrl(url) {
  if (url === undefined || url === null) {
    return { valid: true, value: 'about:blank' };
  }
  if (typeof url !== 'string') {
    return { valid: false, error: 'Start URL must be a string.' };
  }
  const trimmed = url.trim();
  if (!trimmed || trimmed === 'about:blank') {
    return { valid: true, value: 'about:blank' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Start URL must be a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only http://, https://, or about:blank start URLs are allowed.' };
  }
  return { valid: true, value: parsed.toString() };
}
