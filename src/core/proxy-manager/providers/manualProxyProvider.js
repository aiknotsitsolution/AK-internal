// Manual/static proxy provider: validates user-supplied HTTP, HTTPS, SOCKS4, or
// SOCKS5 endpoints and binds them per session without commercial API dependencies.

import crypto from 'node:crypto';
import { ProxyProvider } from './proxyProvider.js';
import {
  PROXY_STATUS,
  PROXY_TYPES,
  validateProxyConfig,
  validateProxyType,
} from '../../../shared/validation/proxy.js';

export class ManualProxyProvider extends ProxyProvider {
  constructor() {
    super();
    this._allocations = new Map();
  }

  getMetadata() {
    return Object.freeze({
      id: 'manual',
      name: 'Manual / Static Proxy',
      supportsAllocation: true,
      supportsStickySessions: false,
      supportsRotation: false,
      supportedProtocols: ['http', 'https', 'socks4', 'socks5'],
      note: 'User-configured static endpoint (BYO proxy or local test server). Rotation is not supported on static endpoints.',
    });
  }

  validateConfiguration(config = {}) {
    const proxyCheck = validateProxyConfig(config.proxy);
    if (!proxyCheck.valid || !proxyCheck.value) {
      return { valid: false, error: proxyCheck.error || 'A valid proxy server URL is required.' };
    }
    const typeCheck = validateProxyType(config.proxyType);
    if (!typeCheck.valid) {
      return { valid: false, error: typeCheck.error };
    }
    return { valid: true, value: { proxy: proxyCheck.value, proxyType: typeCheck.value } };
  }

  async connect(allocationId) {
    const entry = this._allocations.get(allocationId);
    if (!entry) {
      return { connected: false, error: 'Manual proxy allocation not found.' };
    }
    return { connected: true, server: entry.server, protocol: entry.protocol };
  }

  async allocateProxy(sessionId, options = {}) {
    if (!sessionId || typeof sessionId !== 'string') {
      throw new Error('sessionId is required to allocate a manual proxy.');
    }

    const proxyCheck = validateProxyConfig(options.proxy);
    if (!proxyCheck.valid || !proxyCheck.value) {
      throw new Error(proxyCheck.error || 'A valid proxy server URL is required.');
    }

    const typeCheck = validateProxyType(options.proxyType);
    if (!typeCheck.valid) {
      throw new Error(typeCheck.error);
    }

    const { server, protocol, username, password, bypass } = proxyCheck.value;
    const suffix = crypto.randomBytes(3).toString('hex');
    const allocationId = options.allocationId || `alloc_${sessionId}_${suffix}`;

    const allocation = {
      allocationId,
      sessionId,
      providerId: 'manual',
      proxyType: typeCheck.value || PROXY_TYPES.UNKNOWN,
      protocol,
      server,
      bypass,
      hasAuth: Boolean(username || password),
      stickySession: Boolean(options.stickySession),
      sharedAllowed: Boolean(options.sharedAllowed),
      status: PROXY_STATUS.CONFIGURED,
    };

    this._allocations.set(allocationId, {
      ...allocation,
      active: true,
    });

    // Return sanitized allocation + transient credentials for main-process secretStore only.
    return {
      allocation,
      credentials:
        username || password ? { username: username || '', password: password || '' } : null,
    };
  }

  async releaseProxy(allocationId) {
    const existed = this._allocations.delete(allocationId);
    return { released: existed };
  }

  async getAllocationStatus(allocationId) {
    const entry = this._allocations.get(allocationId);
    if (!entry) {
      return { allocationId, active: false, status: PROXY_STATUS.NOT_CONFIGURED };
    }
    return { allocationId, active: entry.active, status: entry.status };
  }

  async rotateProxy(allocationId) {
    return {
      rotated: false,
      supported: false,
      allocationId,
      reason:
        'Automatic IP rotation is not supported by the Manual / Static provider. Configure a new endpoint or connect a rotatable provider.',
    };
  }
}
