// Audit WebRTC IP handling policy configuration and the limits of what was verified.
// A browser being available is NOT evidence that the policy mitigated anything;
// only an engine read-back (embedded) or an ICE/STUN probe can support that claim.

import { WEBRTC_POLICIES } from '../privacyPolicy.js';

export function runWebRtcAudit({ policy, runtimeHealth = null, runtimeMode = null }) {
  const configuredPolicy = policy?.webRtcPolicy || WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP;
  const engine = runtimeMode || 'configured';
  const isEmbedded = engine === 'embedded';

  // Only the embedded engine can report the policy the engine actually
  // accepted (webContents.getWebRTCIPHandlingPolicy). The external Playwright
  // engine has no read-back path.
  const readBackPolicy = isEmbedded ? runtimeHealth?.webRtcPolicy || null : null;
  const effectivePolicy = readBackPolicy || configuredPolicy;

  const restricted = effectivePolicy === WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP;
  const partiallyRestricted = effectivePolicy === WEBRTC_POLICIES.PUBLIC_INTERFACE_ONLY;

  // The audit never runs an ICE/STUN probe. Keep that explicit so a "verified"
  // label can only ever refer to policy application, never candidate suppression.
  const iceTested = false;
  const policyReadBack = Boolean(readBackPolicy);

  let mitigationStatus;
  if (!restricted) {
    mitigationStatus = partiallyRestricted ? 'unverified' : 'failed';
  } else if (isEmbedded && readBackPolicy === WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP) {
    // The engine itself confirmed the requested policy. This is policy
    // verification, not ICE verification (see iceTested).
    mitigationStatus = 'verified';
  } else {
    mitigationStatus = 'unverified';
  }

  let status = 'warn';
  if (!restricted) {
    status = partiallyRestricted ? 'warn' : 'fail';
  } else if (mitigationStatus === 'verified') {
    status = 'pass';
  } else {
    status = 'unverified';
  }

  return {
    check: 'webrtc_exposure',
    status,
    configuredPolicy,
    activePolicy: effectivePolicy,
    policyReadBack,
    mitigationStatus,
    verificationBasis: policyReadBack ? 'engine_policy_readback' : 'policy_requested_only',
    iceTested,
    externalMitigationVerified: false,
    runtimeRunning: Boolean(runtimeHealth?.running),
    runtimeMode: engine,
    note: restricted
      ? policyReadBack
        ? 'The embedded engine read back disable_non_proxied_udp. No ICE/STUN probe was run, so candidate suppression is not verified by this audit.'
        : 'disable_non_proxied_udp was requested, but the external engine has no policy read-back and no ICE/STUN probe was run. Mitigation is unverified.'
      : partiallyRestricted
        ? 'Only the public interface is restricted; non-proxied UDP may still bypass the proxy.'
        : 'WebRTC IP handling is unrestricted; local and public interfaces may be exposed to scripts.',
  };
}
