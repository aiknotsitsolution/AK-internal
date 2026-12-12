// Network leak test runner: checks direct-fallback enforcement, egress route
// comparison, WebRTC IP handling policy, and documents DNS leak limitations honestly.

import { DEFAULT_DIRECT_POLICY, PROXY_STATUS } from '../../../shared/validation/proxy.js';

export class LeakTestRunner {
  /**
   * @param {{ egressVerifier: import('./egressVerifier.js').EgressVerifier }} deps
   */
  constructor({ egressVerifier }) {
    this._egressVerifier = egressVerifier;
  }

  /**
   * Run a structured leak assessment for a single session.
   * @param {{
   *   sessionId: string,
   *   binding: object | null,
   *   credentials?: object | null,
   *   policy?: object,
   *   runtimeMode?: 'external' | 'embedded' | null,
   *   webRtcPolicy?: string | null,
   *   compareDirectIp?: boolean,
   *   primaryUrl?: string,
   *   fallbackUrl?: string,
   *   timeoutMs?: number
   * }} options
   */
  async run({
    sessionId,
    binding = null,
    credentials = null,
    policy = DEFAULT_DIRECT_POLICY,
    runtimeMode = null,
    webRtcPolicy = null,
    compareDirectIp = false,
    primaryUrl,
    fallbackUrl,
    timeoutMs,
  }) {
    const testedAt = new Date().toISOString();
    const limitations = [
      'OS-level DNS packet capture is not performed; local DoH or OS resolver queries cannot be completely ruled out without an external DNS canary.',
      'Observed IP alone does not prove residential ASN provenance.',
    ];

    const effectivePolicy = policy || DEFAULT_DIRECT_POLICY;
    const directFallbackCheck = {
      proxyRequired: Boolean(effectivePolicy.proxyRequired),
      allowDirectFallback: Boolean(effectivePolicy.allowDirectFallback),
      status:
        effectivePolicy.proxyRequired && !effectivePolicy.allowDirectFallback
          ? 'fail_closed_enforced'
          : 'direct_fallback_permitted',
    };

    // Check WebRTC privacy restriction status for the active or target engine.
    const effectiveWebRtcPolicy = webRtcPolicy || 'disable_non_proxied_udp';
    const webrtcCheck = {
      policy: effectiveWebRtcPolicy,
      runtimeMode: runtimeMode || 'configured_for_launch',
      iceTested: false,
      status:
        effectiveWebRtcPolicy === 'disable_non_proxied_udp'
          ? 'policy_requested_not_ice_tested'
          : 'unrestricted',
      note:
        effectiveWebRtcPolicy === 'disable_non_proxied_udp'
          ? 'Non-proxied UDP is disallowed by policy; no ICE/STUN probe was run, so candidate suppression is not verified by the leak test.'
          : 'WebRTC IP handling policy is not restricted.',
    };

    // Never perform an outbound direct check when proxyRequired && !allowDirectFallback unless explicitly requested.
    let directBaselineIp = null;
    if (compareDirectIp && (!effectivePolicy.proxyRequired || effectivePolicy.allowDirectFallback)) {
      directBaselineIp = await this._egressVerifier.checkDirectIp({
        primaryUrl,
        fallbackUrl,
        timeoutMs,
      });
    }

    if (!binding || !binding.server) {
      return {
        sessionId,
        testedAt,
        overallStatus: effectivePolicy.proxyRequired ? 'fail_closed_no_proxy' : 'direct_connection',
        directFallbackCheck,
        egressCheck: {
          status: PROXY_STATUS.NOT_CONFIGURED,
          observedIp: null,
          directBaselineIp,
          sameAsDirectIp: false,
        },
        webrtcCheck,
        dnsCheck: {
          protocol: 'direct',
          status: 'direct_local_dns',
          note: 'No proxy configured; DNS resolves through the host network.',
        },
        limitations,
      };
    }

    const egressResult = await this._egressVerifier.verify({
      sessionId,
      binding,
      credentials,
      primaryUrl,
      fallbackUrl,
      timeoutMs,
      directBaselineIp,
    });

    const isTor = binding.providerId === 'tor';
    const isSocks = binding.protocol === 'socks5' || binding.protocol === 'socks4';
    const dnsCheck = {
      protocol: isTor ? 'tor-socks5h' : binding.protocol,
      leakRisk: isTor || isSocks ? 'low_unverified_canary' : 'moderate_http_header_forwarding',
      status: isTor
        ? 'tor_remote_onion_dns_expected'
        : isSocks
          ? 'proxy_remote_dns_expected'
          : 'http_connect_remote_dns_expected',
      note: isTor
        ? 'Tor traffic passes hostnames via SOCKS5 ATYP 0x03 so Tor resolves DNS remotely through the circuit; OS-level/DoH leaks are still unverified without a DNS canary.'
        : isSocks
          ? 'Chromium routes SOCKS host resolution through the proxy tunnel; OS-level DNS canary check not verified locally.'
          : 'Chromium sends target hostnames in HTTP CONNECT / GET requests to the HTTP(S) proxy; background OS/DoH queries remain unverified without a DNS canary.',
    };

    let overallStatus = 'pass_with_limitations';
    if (egressResult.status === PROXY_STATUS.PROXY_UNAVAILABLE) {
      overallStatus = 'proxy_unavailable';
    } else if (egressResult.status === PROXY_STATUS.VERIFICATION_FAILED) {
      overallStatus = 'egress_unverified';
    } else if (egressResult.sameAsDirectIp) {
      overallStatus = 'warning_matches_direct_ip';
    }

    return {
      sessionId,
      testedAt,
      overallStatus,
      directFallbackCheck,
      egressCheck: {
        status: egressResult.status,
        observedIp: egressResult.observedIp,
        directBaselineIp,
        sameAsDirectIp: egressResult.sameAsDirectIp,
        errorCategory: egressResult.errorCategory,
        error: egressResult.error,
      },
      webrtcCheck,
      dnsCheck,
      limitations,
    };
  }
}
