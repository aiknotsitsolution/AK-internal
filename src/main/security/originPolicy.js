// Shared canonical trusted-origin and navigation URL validation (W-2 / RA-24).
// Kept Electron-independent so every rule is unit-testable across Windows and POSIX.

import path from 'node:path';
import { DEV_SERVER_URL } from '../../shared/constants/defaults.js';

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

function canonicalFilePathname(filePath, platform) {
  if (platform === 'win32') {
    const resolved = path.win32.resolve(filePath).replace(/\\/g, '/');
    return (resolved.startsWith('/') ? resolved : `/${resolved}`).toLowerCase();
  }
  const resolved = path.posix.resolve(filePath);
  return resolved.startsWith('/') ? resolved : `/${resolved}`;
}

/**
 * Check whether a URL is a trusted application renderer origin/file.
 * @param {unknown} rawUrl
 * @param {{
 *   isDev: boolean,
 *   devServerUrl?: string,
 *   rendererPath: string,
 *   platform?: string
 * }} options
 * @returns {boolean}
 */
export function isTrustedAppUrl(rawUrl, options) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || CONTROL_CHAR_RE.test(rawUrl)) {
    return false;
  }
  if (!options || !options.rendererPath) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  // Never trust URLs with embedded credentials.
  if (parsed.username !== '' || parsed.password !== '') {
    return false;
  }

  if (options.isDev) {
    let expectedOrigin;
    try {
      expectedOrigin = new URL(options.devServerUrl || DEV_SERVER_URL).origin;
    } catch {
      return false;
    }
    return parsed.origin === expectedOrigin;
  }

  // Production mode: require exact local file: URL matching renderer index.html.
  if (parsed.protocol !== 'file:' || parsed.hostname !== '' || parsed.search !== '') {
    return false;
  }

  let decodedPathname;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return false;
  }

  const platform = options.platform || process.platform;
  const expectedPathname = canonicalFilePathname(options.rendererPath, platform);
  const actualPathname =
    platform === 'win32'
      ? decodedPathname.replace(/\\/g, '/').toLowerCase()
      : decodedPathname;

  return actualPathname === expectedPathname;
}

/**
 * Validate an Electron IPC sender event: requires top-level frame and trusted URL.
 * @param {{ senderFrame?: { url?: string, parent?: unknown } }} event
 * @param {{
 *   isDev: boolean,
 *   devServerUrl?: string,
 *   rendererPath: string,
 *   platform?: string
 * }} options
 * @returns {boolean}
 */
export function isTrustedIpcEvent(event, options) {
  const frame = event?.senderFrame;
  if (!frame || frame.parent !== null) {
    return false;
  }
  return isTrustedAppUrl(frame.url, options);
}

/**
 * Embedded WebContents navigation policy: http:, https:, or initial about:blank only.
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isAllowedEmbeddedUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || CONTROL_CHAR_RE.test(rawUrl)) {
    return false;
  }
  if (rawUrl === 'about:blank') return true;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Embedded WebContents redirect policy: strictly http: or https: only (blocks about:blank, file:, etc.).
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isAllowedEmbeddedRedirectUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || CONTROL_CHAR_RE.test(rawUrl)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
