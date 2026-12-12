// Egress IP verification: verifies the observed public IP through the session's
// configured proxy route using primary + fallback endpoints and strict validation.

import net from 'node:net';
import { PROXY_STATUS } from '../../../shared/validation/proxy.js';
import {
  DEFAULT_EGRESS_CHECK_URL,
  DEFAULT_EGRESS_FALLBACK_URL,
} from '../../../shared/validation/settings.js';
import { fetchDirect, fetchViaProxy } from './proxyTransport.js';
import { redactString } from '../../logging/redact.js';

const DEFAULT_TIMEOUT_MS = 7000;

/**
 * Parse and validate an IPv4/IPv6 string from JSON or plain text endpoint responses.
 * @param {string} rawBody
 * @returns {string | null}
 */
export function parseObservedIpResponse(rawBody) {
  if (typeof rawBody !== 'string') return null;
  const trimmed = rawBody.trim();
  if (!trimmed) return null;

  let candidate = null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      candidate = parsed?.ip || parsed?.ip_addr || parsed?.query || parsed?.origin || null;
      if (typeof candidate === 'string' && candidate.includes(',')) {
        candidate = candidate.split(',')[0].trim();
      }
    } catch {
      return null;
    }
  } else {
    candidate = trimmed.split(/\s+/)[0];
  }

  if (typeof candidate !== 'string') return null;
  const clean = candidate.trim();
  return net.isIP(clean) !== 0 ? clean : null;
}

export class EgressVerifier {
  /**
   * @param {{
   *   fetchViaProxyFn?: Function,
   *   fetchDirectFn?: Function,
   *   primaryUrl?: string,
   *   fallbackUrl?: string,
   *   timeoutMs?: number
   * }} [deps]
   */
  constructor(deps = {}) {
    this._fetchViaProxy = deps.fetchViaProxyFn || fetchViaProxy;
    this._fetchDirect = deps.fetchDirectFn || fetchDirect;
    this._primaryUrl = deps.primaryUrl || DEFAULT_EGRESS_CHECK_URL;
    this._fallbackUrl = deps.fallbackUrl || DEFAULT_EGRESS_FALLBACK_URL;
    this._timeoutMs = deps.timeoutMs || DEFAULT_TIMEOUT_MS;
  }

  async verify({
    sessionId,
    binding = null,
    credentials = null,
    primaryUrl = this._primaryUrl,
    fallbackUrl = this._fallbackUrl,
    timeoutMs = this._timeoutMs,
    directBaselineIp = null,
  }) {
    const verifiedAt = new Date().toISOString();

    if (!binding || !binding.server) {
      return {
        sessionId,
        providerId: null,
        allocationId: null,
        protocol: 'direct',
        verifiedAt,
        observedIp: null,
        result: 'not_configured',
        status: PROXY_STATUS.NOT_CONFIGURED,
        healthStatus: 'unknown',
        errorCategory: null,
        endpointUsed: null,
        sameAsDirectIp: false,
        error: null,
      };
    }

    const endpoints = [primaryUrl, fallbackUrl].filter(Boolean);
    let lastError = null;
    let lastCategory = 'verification_failed';

    for (const endpoint of endpoints) {
      try {
        const response = await this._fetchViaProxy({
          proxy: { server: binding.server, bypass: binding.bypass },
          credentials,
          targetUrl: endpoint,
          timeoutMs,
        });

        if (response.statusCode < 200 || response.statusCode >= 300) {
          lastCategory = response.statusCode === 407 ? 'auth_failed' : 'endpoint_error';
          lastError = `Egress check endpoint returned HTTP ${response.statusCode}.`;
          if (response.statusCode === 407) break;
          continue;
        }

        const observedIp = parseObservedIpResponse(response.body);
        if (!observedIp) {
          lastCategory = 'invalid_response';
          lastError = 'Egress check endpoint returned an invalid or unrecognized IP response.';
          continue;
        }

        const sameAsDirectIp = Boolean(directBaselineIp && observedIp === directBaselineIp);

        return {
          sessionId,
          providerId: binding.providerId,
          allocationId: binding.allocationId,
          protocol: binding.protocol,
          verifiedAt,
          observedIp,
          result: 'verified',
          status: PROXY_STATUS.VERIFIED,
          healthStatus: 'healthy',
          errorCategory: null,
          endpointUsed: endpoint,
          sameAsDirectIp,
          error: null,
        };
      } catch (err) {
        lastCategory = err?.category || 'endpoint_error';
        lastError = redactString(String((err && err.message) || err));
        if (lastCategory === 'auth_failed' || lastCategory === 'proxy_unreachable') {
          break;
        }
      }
    }

    const isUnavailable = lastCategory === 'auth_failed' || lastCategory === 'proxy_unreachable';
    return {
      sessionId,
      providerId: binding.providerId,
      allocationId: binding.allocationId,
      protocol: binding.protocol,
      verifiedAt,
      observedIp: null,
      result: isUnavailable ? 'proxy_unavailable' : 'verification_failed',
      status: isUnavailable ? PROXY_STATUS.PROXY_UNAVAILABLE : PROXY_STATUS.VERIFICATION_FAILED,
      healthStatus: isUnavailable ? 'unavailable' : 'degraded',
      errorCategory: lastCategory,
      endpointUsed: endpoints[0] || null,
      sameAsDirectIp: false,
      error: lastError || 'Egress verification failed.',
    };
  }

  async checkDirectIp({ primaryUrl = this._primaryUrl, fallbackUrl = this._fallbackUrl, timeoutMs = this._timeoutMs } = {}) {
    const endpoints = [primaryUrl, fallbackUrl].filter(Boolean);
    for (const endpoint of endpoints) {
      try {
        const res = await this._fetchDirect({ targetUrl: endpoint, timeoutMs });
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const ip = parseObservedIpResponse(res.body);
          if (ip) return ip;
        }
      } catch {
        // Try fallback.
      }
    }
    return null;
  }
}
