// Proxy configuration validation and sanitization helpers.
// Keeps proxy credentials out of logs, URLs, persisted JSON metadata, and IPC payloads.

const ALLOWED_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks4:', 'socks5:']);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Validate and normalize an optional proxy configuration object.
 * @param {unknown} input
 * @returns {{valid: boolean, value?: {server: string, username: string, password: string, bypass: string} | null, error?: string}}
 */
export function validateProxyConfig(input) {
  if (input === undefined || input === null) {
    return { valid: true, value: null };
  }

  if (typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Proxy configuration must be an object.' };
  }

  const rawServer = typeof input.server === 'string' ? input.server.trim() : '';
  const rawUsername = typeof input.username === 'string' ? input.username : '';
  const rawPassword = typeof input.password === 'string' ? input.password : '';
  const rawBypass = typeof input.bypass === 'string' ? input.bypass.trim() : '';

  if (!rawServer) {
    if (rawUsername || rawPassword || rawBypass) {
      return { valid: false, error: 'Proxy server URL is required when proxy options are set.' };
    }
    return { valid: true, value: null };
  }

  if (CONTROL_CHAR_RE.test(rawServer) || CONTROL_CHAR_RE.test(rawBypass)) {
    return { valid: false, error: 'Proxy configuration contains invalid control characters.' };
  }

  let parsed;
  try {
    parsed = new URL(rawServer);
  } catch {
    return {
      valid: false,
      error: 'Proxy server must be a valid URL (for example, http://127.0.0.1:8080).',
    };
  }

  if (!ALLOWED_PROXY_PROTOCOLS.has(parsed.protocol)) {
    return {
      valid: false,
      error: 'Unsupported proxy protocol. Use http://, https://, socks4://, or socks5://.',
    };
  }

  if (!parsed.hostname) {
    return { valid: false, error: 'Proxy server URL must include a valid hostname or IP address.' };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: 'Enter proxy credentials in the username/password fields instead of the server URL.',
    };
  }

  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    return {
      valid: false,
      error: 'Proxy server URL must not include a path, query string, or hash.',
    };
  }

  if (rawPassword && !rawUsername.trim()) {
    return {
      valid: false,
      error: 'Proxy username is required when a proxy password is provided.',
    };
  }

  return {
    valid: true,
    value: {
      server: `${parsed.protocol}//${parsed.host}`,
      username: rawUsername.trim(),
      password: rawPassword,
      bypass: rawBypass,
    },
  };
}

/**
 * Strip secret fields from a proxy configuration before persistence or IPC emission.
 * @param {{server?: string, username?: string, password?: string, hasAuth?: boolean, bypass?: string} | null | undefined} proxy
 * @returns {{server: string, hasAuth: boolean, bypass: string} | null}
 */
export function sanitizeProxyConfig(proxy) {
  if (!proxy || !proxy.server) return null;
  return {
    server: proxy.server,
    hasAuth: Boolean(proxy.hasAuth || proxy.username || proxy.password),
    bypass: proxy.bypass || '',
  };
}
