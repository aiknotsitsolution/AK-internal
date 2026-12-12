// Audit sanitized network exposure posture (proxy requirement, fail-closed, DNS, Tor caveats).
// Never accesses credentials or secrets.

import { PROXY_STATUS } from '../../../shared/validation/proxy.js';

export function runNetworkExposureAudit({ binding = null, egressComparison = null, policy = null }) {
  if (!binding || !binding.server) {
    const acknowledged = policy?.directConnectivityAcknowledged === true;
    return {
      check: 'network_exposure',
      status: 'warn',
      providerId: 'direct',
      proxyRequired: false,
      failClosed: false,
      observedIp: null,
      dnsPosture: 'direct_host_dns',
      sharedEgressWithOtherSessions: false,
      directDecision: acknowledged ? 'acknowledged' : 'unacknowledged',
      note: acknowledged
        ? 'Direct connectivity was explicitly chosen for this session; it is not network-isolated.'
        : 'Session is using direct connectivity with no proxy or Tor route and no explicit decision recorded.',
    };
  }

  const failClosed = Boolean(binding.policy?.proxyRequired && !binding.policy?.allowDirectFallback);
  const verified = binding.status === PROXY_STATUS.VERIFIED && Boolean(binding.lastVerifiedIp);
  const unavailable =
    binding.status === PROXY_STATUS.PROXY_UNAVAILABLE ||
    binding.status === PROXY_STATUS.DIRECT_DETECTED;

  const entry = egressComparison?.sessions?.find((s) => s.sessionId === binding.sessionId) || null;
  const sharedCount = entry?.sharedWithSessionIds?.length || 0;

  let status = 'pass_with_limitations';
  if (unavailable || !failClosed) {
    status = 'warn';
  } else if (!verified) {
    status = 'unverified';
  } else if (sharedCount > 0) {
    status = 'warn';
  }

  return {
    check: 'network_exposure',
    status,
    providerId: binding.providerId,
    proxyType: binding.proxyType,
    protocol: binding.protocol,
    proxyRequired: Boolean(binding.policy?.proxyRequired),
    failClosed,
    observedIp: binding.lastVerifiedIp || null,
    sharedEgressWithOtherSessions: sharedCount > 0,
    sharedWithSessionIds: entry?.sharedWithSessionIds || [],
    directDecision: 'not_applicable',
    dnsPosture:
      binding.providerId === 'tor'
        ? 'tor_remote_onion_dns_expected'
        : binding.protocol === 'socks5' || binding.protocol === 'socks4'
          ? 'proxy_remote_dns_expected'
          : 'http_connect_remote_dns_expected',
    note: unavailable
      ? 'Mandatory network route is unavailable or blocked.'
      : sharedCount > 0
        ? `Observed egress IP (${binding.lastVerifiedIp}) matches ${sharedCount} other session(s).`
        : !verified
          ? 'Proxy is configured but egress IP has not been verified yet.'
          : 'Egress IP verified and fail-closed policy enforced (OS DNS canary not run).',
  };
}
