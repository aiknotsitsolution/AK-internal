// Privacy policy constants and validation helpers for the Browser Privacy Manager.
// Intentionally excludes random fingerprint spoofing: enforces uniform, standards-based privacy defaults.

export const WEBRTC_POLICIES = Object.freeze({
  DISABLE_NON_PROXIED_UDP: 'disable_non_proxied_udp',
  PUBLIC_INTERFACE_ONLY: 'default_public_interface_only',
  DEFAULT: 'default',
});

export const PRIVACY_STATUS = Object.freeze({
  CONFIGURED: 'configured',
  AUDITED_PASS: 'audited_pass',
  AUDITED_PASS_WITH_LIMITATIONS: 'audited_pass_with_limitations',
  AUDITED_WARN: 'audited_warn',
  UNKNOWN: 'unknown',
});

export const DEFAULT_PRIVACY_POLICY = Object.freeze({
  blockPermissions: true,
  restrictDownloads: true,
  isolateStorage: true,
  webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP,
  sendGlobalPrivacyControl: true,
  randomizeFingerprint: false,
  // Explicit operator decision: run this session without a proxy/Tor route.
  // Stored in policy_json; never implies network isolation.
  directConnectivityAcknowledged: false,
});

const ALLOWED_WEBRTC_POLICIES = new Set(Object.values(WEBRTC_POLICIES));

/**
 * Validate and normalize a per-session privacy policy configuration.
 * @param {unknown} input
 * @param {object} [basePolicy]
 * @returns {{ valid: boolean, value?: object, error?: string }}
 */
export function validatePrivacyPolicy(input, basePolicy = DEFAULT_PRIVACY_POLICY) {
  if (input === undefined || input === null) {
    return { valid: true, value: { ...basePolicy } };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Privacy policy must be an object.' };
  }

  const out = { ...basePolicy };

  for (const flag of [
    'blockPermissions',
    'restrictDownloads',
    'isolateStorage',
    'sendGlobalPrivacyControl',
    'directConnectivityAcknowledged',
  ]) {
    if (input[flag] !== undefined) {
      if (typeof input[flag] !== 'boolean') {
        return { valid: false, error: `Privacy policy field "${flag}" must be a boolean.` };
      }
      out[flag] = input[flag];
    }
  }

  if (input.webRtcPolicy !== undefined) {
    if (typeof input.webRtcPolicy !== 'string' || !ALLOWED_WEBRTC_POLICIES.has(input.webRtcPolicy)) {
      return {
        valid: false,
        error: 'webRtcPolicy must be one of: disable_non_proxied_udp, default_public_interface_only, default.',
      };
    }
    out.webRtcPolicy = input.webRtcPolicy;
  }

  if (input.randomizeFingerprint !== undefined) {
    if (input.randomizeFingerprint === true) {
      return {
        valid: false,
        error:
          'Random fingerprint spoofing is intentionally disabled; consistent standard privacy defaults are enforced instead.',
      };
    }
    if (input.randomizeFingerprint !== false) {
      return { valid: false, error: 'randomizeFingerprint must be false.' };
    }
  }

  out.randomizeFingerprint = false;
  return { valid: true, value: out };
}
