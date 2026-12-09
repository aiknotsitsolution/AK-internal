// Validation helpers for Embedded Browser POC URLs and viewport bounds.

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Validate a navigation URL for the Embedded Browser.
 * Only http:// and https:// URLs are permitted for untrusted web navigation.
 * @param {unknown} input
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateEmbeddedUrl(input) {
  if (typeof input !== 'string') {
    return { valid: false, error: 'Navigation URL must be a string.' };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter an http:// or https:// URL to navigate.' };
  }

  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { valid: false, error: 'Navigation URL contains invalid control characters.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL. Enter a full http:// or https:// URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: 'Only http:// and https:// URLs are allowed in the embedded browser.',
    };
  }

  if (!parsed.hostname) {
    return { valid: false, error: 'Navigation URL must include a valid hostname.' };
  }

  return { valid: true, value: parsed.toString() };
}

/**
 * Validate WebContentsView bounds rectangle in device-independent pixels.
 * @param {unknown} bounds
 * @returns {{ valid: boolean, value?: { x: number, y: number, width: number, height: number }, error?: string }}
 */
export function validateEmbeddedBounds(bounds) {
  if (!bounds || typeof bounds !== 'object' || Array.isArray(bounds)) {
    return { valid: false, error: 'Embedded browser bounds must be an object.' };
  }

  const x = Math.round(Number(bounds.x));
  const y = Math.round(Number(bounds.y));
  const width = Math.round(Number(bounds.width));
  const height = Math.round(Number(bounds.height));

  if (![x, y, width, height].every((n) => Number.isFinite(n) && n >= 0)) {
    return { valid: false, error: 'Embedded browser bounds must be non-negative integers.' };
  }

  return {
    valid: true,
    value: { x, y, width, height },
  };
}
