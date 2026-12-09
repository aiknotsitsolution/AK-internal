// Secret redaction for log output. Every log line passes through here before it
// is written to disk so proxy passwords, tokens and cookies never leak into logs.

const SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'cookie',
  'cookies',
  'authorization',
  'proxyPassword',
  'apiKey',
  'session',
]);

const MASK = '***REDACTED***';

/**
 * Redact sensitive values from an arbitrary value (string, object, array).
 * @param {unknown} value
 * @returns {unknown}
 */
export function redact(value) {
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SENSITIVE_KEYS.has(key) ? MASK : redact(item);
    }
    return out;
  }
  return value;
}

/**
 * Redact common inline patterns in free text:
 *  - key=value pairs for sensitive keys (password=..., token=..., cookie=...)
 *  - credentials embedded in URLs (http://user:pass@host)
 * @param {string} text
 * @returns {string}
 */
export function redactString(text) {
  return text
    .replace(/((?:password|passwd|token|secret|cookie|api[_-]?key)=)([^&\s]+)/gi, `$1${MASK}`)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, `$1$2:${MASK}@`);
}
