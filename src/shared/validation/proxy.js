// Proxy configuration, policy, and IP validation helpers.
// Keeps proxy credentials out of logs, URLs, persisted metadata, and IPC payloads.

const ALLOWED_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks4:', 'socks5:']);
const ALLOWED_PROXY_TYPES = new Set(['unknown', 'residential', 'datacenter', 'isp', 'tor']);
const ALLOWED_TOR_MODES = new Set(['shared', 'dedicated']);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export const PROXY_STATUS = Object.freeze({
  NOT_CONFIGURED: 'not_configured',
  CONFIGURED: 'configured',
  CONNECTING: 'connecting',
  VERIFYING: 'verifying',
  VERIFIED: 'verified',
  VERIFICATION_FAILED: 'verification_failed',
  PROXY_UNAVAILABLE: 'proxy_unavailable',
  DIRECT_DETECTED: 'direct_detected',
  UNKNOWN: 'unknown',
});

export const PROXY_TYPES = Object.freeze({
  UNKNOWN: 'unknown',
  RESIDENTIAL: 'residential',
  DATACENTER: 'datacenter',
  ISP: 'isp',
  TOR: 'tor',
});

export const TOR_MODES = Object.freeze({
  SHARED: 'shared',
  DEDICATED: 'dedicated',
});

export const DEFAULT_PROXY_POLICY = Object.freeze({
  proxyRequired: true,
  allowDirectFallback: false,
  verifyEgressOnStart: true,
  verifyEgressAfterRotation: true,
});

export const DEFAULT_DIRECT_POLICY = Object.freeze({
  proxyRequired: false,
  allowDirectFallback: true,
  verifyEgressOnStart: false,
  verifyEgressAfterRotation: false,
});

const DEFAULT_PROXY_PORTS = Object.freeze({
  'http:': '80',
  'https:': '443',
  'socks4:': '1080',
  'socks5:': '1080',
  'socks5h:': '1080',
});

/**
 * Build a stable comparison key for a proxy endpoint so equivalent spellings
 * cannot bypass the per-session endpoint uniqueness rule.
 * Different proxy schemes remain distinct on purpose (http vs socks5 to the
 * same host/port are different routes).
 * @param {unknown} server
 * @returns {string}
 */
export function normalizeProxyEndpoint(server) {
  const raw = typeof server === 'string' ? server.trim() : '';
  if (!raw) return '';
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;

  try {
    const parsed = new URL(candidate);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (!host) return raw.toLowerCase();
    const port = parsed.port;
    const portPart = port && port !== DEFAULT_PROXY_PORTS[protocol] ? `:${port}` : '';
    return `${protocol}//${host}${portPart}`;
  } catch {
    return raw.toLowerCase();
  }
}

/**
 * Validate and normalize an optional proxy configuration object.
 * @param {unknown} input
 * @returns {{valid: boolean, value?: {server: string, protocol: string, username: string, password: string, bypass: string} | null, error?: string}}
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
      protocol: parsed.protocol.replace(':', ''),
      username: rawUsername.trim(),
      password: rawPassword,
      bypass: rawBypass,
    },
  };
}

/**
 * Validate a session network policy object.
 * @param {unknown} input
 * @param {object} [basePolicy]
 * @returns {{ valid: boolean, value?: object, error?: string }}
 */
export function validateProxyPolicy(input, basePolicy = DEFAULT_PROXY_POLICY) {
  if (input === undefined || input === null) {
    return { valid: true, value: { ...basePolicy } };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Proxy policy must be an object.' };
  }

  const out = { ...basePolicy };
  for (const key of ['proxyRequired', 'allowDirectFallback', 'verifyEgressOnStart', 'verifyEgressAfterRotation']) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'boolean') {
        return { valid: false, error: `Proxy policy field "${key}" must be a boolean.` };
      }
      out[key] = input[key];
    }
  }

  return { valid: true, value: out };
}

/**
 * Validate a proxy type classification label.
 * @param {unknown} proxyType
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateProxyType(proxyType) {
  if (proxyType === undefined || proxyType === null || proxyType === '') {
    return { valid: true, value: PROXY_TYPES.UNKNOWN };
  }
  if (typeof proxyType !== 'string' || !ALLOWED_PROXY_TYPES.has(proxyType)) {
    return {
      valid: false,
      error: 'Proxy type must be one of: unknown, residential, datacenter, isp, tor.',
    };
  }
  return { valid: true, value: proxyType };
}

/**
 * Validate a reusable proxy library label.
 * @param {unknown} label
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateProxyLibraryLabel(label) {
  if (typeof label !== 'string') {
    return { valid: false, error: 'Proxy library label must be a string.' };
  }
  const trimmed = label.trim();
  if (!trimmed) {
    return { valid: false, error: 'Proxy library label is required.' };
  }
  if (trimmed.length > 60) {
    return { valid: false, error: 'Proxy library label must be 60 characters or fewer.' };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { valid: false, error: 'Proxy library label contains invalid control characters.' };
  }
  return { valid: true, value: trimmed };
}

/**
 * Validate Tor adapter configuration (loopback-only SOCKS5 settings + operating mode).
 * @param {unknown} input
 * @returns {{ valid: boolean, value?: { torMode: string, socksHost: string, socksPort: number, executablePath: string }, error?: string }}
 */
export function validateTorConfig(input = {}) {
  if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input))) {
    return { valid: false, error: 'Tor configuration must be an object.' };
  }
  const src = input || {};
  const torMode = src.torMode === undefined || src.torMode === null ? TOR_MODES.SHARED : src.torMode;
  if (typeof torMode !== 'string' || !ALLOWED_TOR_MODES.has(torMode)) {
    return { valid: false, error: 'Tor operating mode must be "shared" or "dedicated".' };
  }

  const rawHost = src.socksHost === undefined || src.socksHost === null ? '127.0.0.1' : src.socksHost;
  if (typeof rawHost !== 'string' || rawHost.trim() !== '127.0.0.1') {
    return {
      valid: false,
      error: 'Tor SOCKS listener must remain strictly loopback-only (127.0.0.1).',
    };
  }

  const rawPort = src.socksPort === undefined || src.socksPort === null ? 9050 : Number(src.socksPort);
  if (!Number.isInteger(rawPort) || rawPort < 1024 || rawPort > 65535) {
    return {
      valid: false,
      error: 'Tor SOCKS port must be an integer between 1024 and 65535.',
    };
  }

  const rawPath = typeof src.executablePath === 'string' ? src.executablePath.trim() : '';
  if (CONTROL_CHAR_RE.test(rawPath)) {
    return { valid: false, error: 'Tor executable path contains invalid control characters.' };
  }

  return {
    valid: true,
    value: {
      torMode,
      socksHost: '127.0.0.1',
      socksPort: rawPort,
      executablePath: rawPath,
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
