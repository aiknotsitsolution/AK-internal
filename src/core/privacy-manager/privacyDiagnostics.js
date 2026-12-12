// Privacy diagnostics orchestrator: combines permissions, storage isolation,
// WebRTC, network exposure, and honest fingerprint-surface reporting.

import { runPermissionAudit } from './checks/permissionAudit.js';
import { runStorageIsolationAudit } from './checks/storageIsolationAudit.js';
import { runWebRtcAudit } from './checks/webrtcAudit.js';
import { runNetworkExposureAudit } from './checks/networkExposureAudit.js';

const FINGERPRINT_SURFACES = Object.freeze([
  { surface: 'WebRTC', status: 'policy_configured_not_ice_tested', note: 'IP handling policy is requested; the audit runs no ICE/STUN probe, so candidate suppression is not verified here.' },
  { surface: 'Canvas', status: 'standard_unmodified', note: 'Native Chromium rendering preserved; no synthetic noise injection.' },
  { surface: 'WebGL', status: 'standard_unmodified', note: 'Native WebGL adapter behavior preserved to avoid anomalous fingerprint entropy.' },
  { surface: 'Audio', status: 'standard_unmodified', note: 'Native WebAudio behavior preserved (no random jitter spoofing).' },
  { surface: 'Fonts', status: 'standard_os_fonts', note: 'Host OS font enumeration unchanged across standard desktop sessions.' },
  { surface: 'Screen', status: 'window_dependent', note: 'Reflects active window / WebContentsView container viewport bounds.' },
  { surface: 'Timezone', status: 'host_locale_standard', note: 'Matches host OS timezone unless changed cleanly per explicit future profile option.' },
  { surface: 'Language', status: 'host_locale_standard', note: 'Standard browser Accept-Language / navigator.language behavior.' },
  { surface: 'Capabilities / GPC', status: 'standard_gpc_header', note: 'Optional Sec-GPC: 1 header sent when enabled; navigator.globalPrivacyControl is not overridden.' },
]);

export function runPrivacyDiagnostics({
  session,
  allSessions = [],
  profilesDir,
  embeddedProfilesDir,
  policy,
  runtimeMode = null,
  runtimeHealth = null,
  proxyBinding = null,
  egressComparison = null,
}) {
  const auditedAt = new Date().toISOString();

  const permissionAudit = runPermissionAudit({ policy, runtimeMode });
  const storageIsolation = runStorageIsolationAudit({
    session,
    allSessions,
    profilesDir,
    embeddedProfilesDir,
  });
  const webrtcAudit = runWebRtcAudit({ policy, runtimeHealth, runtimeMode });
  const networkExposure = runNetworkExposureAudit({
    binding: proxyBinding,
    egressComparison,
    policy,
  });

  const checks = [permissionAudit, storageIsolation, webrtcAudit, networkExposure];
  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarnOrUnverified = checks.some(
    (c) => c.status === 'warn' || c.status === 'unverified'
  );

  const overallStatus = hasFail
    ? 'action_required'
    : hasWarnOrUnverified
      ? 'pass_with_warnings'
      : 'pass_with_limitations';

  return {
    sessionId: session.id,
    auditedAt,
    overallStatus,
    randomizeFingerprint: false,
    sendGlobalPrivacyControl: Boolean(policy?.sendGlobalPrivacyControl ?? true),
    checks: {
      permissions: permissionAudit,
      storageIsolation,
      webrtc: webrtcAudit,
      networkExposure,
    },
    fingerprintSurfaces: FINGERPRINT_SURFACES,
    limitations: [
      'IP separation does not isolate Canvas/WebGL/Audio/Font fingerprints; random spoofing is deliberately avoided.',
      'Sessions remain identifiable if host locale, OS fonts, or screen geometry are probed by scripts.',
      'OS-level DNS packet capture is outside app-level scope without an external DNS canary.',
    ],
  };
}
