// Tor Network ProxyProvider adapter.
// Implements Mode A (Shared Tor Service with IsolateSOCKSAuth per-session stream isolation)
// and enforces an explicit resource guard for Mode B (Dedicated Tor Instance interface).
// Coordinates a loopback HTTP->SOCKS5h bridge per active Tor session so both Embedded WebContentsView
// and Playwright Chromium send distinct RFC 1929 SOCKS5 identities cleanly without DNS leaks.

import crypto from 'node:crypto';
import { ProxyProvider } from './proxyProvider.js';
import { TorSocksBridge } from './torSocksBridge.js';
import {
  PROXY_STATUS,
  PROXY_TYPES,
  TOR_MODES,
  validateTorConfig,
} from '../../../shared/validation/proxy.js';

export class TorProvider extends ProxyProvider {
  /**
   * @param {{
   *   torService: import('./torService.js').TorService
   * }} deps
   */
  constructor({ torService }) {
    super();
    this._torService = torService;
    this._allocations = new Map();
    this._bridges = new Map();
  }

  getMetadata() {
    return Object.freeze({
      id: 'tor',
      name: 'Tor Network (Shared Service)',
      supportsAllocation: true,
      supportsStickySessions: false,
      supportsRotation: true,
      supportedProtocols: ['socks5'],
      supportedModes: [TOR_MODES.SHARED],
      note:
        'Free onion routing with per-session SOCKS5 stream isolation (IsolateSOCKSAuth). Exit IPs are Tor nodes (not residential), and distinct circuits do not guarantee distinct exit IPs.',
    });
  }

  validateConfiguration(config = {}) {
    const torCheck = validateTorConfig(config.tor || config);
    if (!torCheck.valid) return torCheck;

    if (torCheck.value.torMode === TOR_MODES.DEDICATED) {
      return {
        valid: false,
        error:
          'Dedicated Tor Instance mode (separate daemon per session) is defined in the provider interface for future high-RAM hardware; select Shared Tor Service on this system.',
      };
    }
    return torCheck;
  }

  async allocateProxy(sessionId, options = {}) {
    if (!sessionId || typeof sessionId !== 'string') {
      throw new Error('sessionId is required to allocate a Tor route.');
    }

    const socksPort = options?.tor?.socksPort || this._torService.getConfiguredPort();
    const check = this.validateConfiguration({
      torMode: options?.tor?.torMode || options.torMode || TOR_MODES.SHARED,
      socksHost: '127.0.0.1',
      socksPort,
      executablePath: options?.tor?.executablePath || '',
    });
    if (!check.valid) {
      throw new Error(check.error);
    }

    const suffix = crypto.randomBytes(3).toString('hex');
    const allocationId = options.allocationId || `alloc_tor_${sessionId}_${suffix}`;
    // Current Tor stream-isolation form: the username carries the `<torS0X>`
    // magic prefix and the password is a per-session random isolation string.
    // Legacy (unprefixed) isolation is deprecated; a SocksPort may reject it.
    const socksUsername = '<torS0X>0';
    const socksPassword = crypto.randomBytes(16).toString('hex');

    const allocation = {
      allocationId,
      sessionId,
      providerId: 'tor',
      proxyType: PROXY_TYPES.TOR,
      protocol: 'socks5',
      server: `socks5://127.0.0.1:${check.value.socksPort}`,
      bypass: '',
      hasAuth: true,
      stickySession: false,
      sharedAllowed: true,
      torMode: check.value.torMode,
      status: PROXY_STATUS.CONFIGURED,
    };

    this._allocations.set(allocationId, {
      ...allocation,
      active: true,
    });

    return {
      allocation,
      credentials: {
        username: socksUsername,
        password: socksPassword,
      },
    };
  }

  /**
   * Ensure the Shared Tor service and this session's loopback HTTP->SOCKS5h bridge
   * are running and return Chromium-ready proxy options.
   */
  async connectForSession(sessionId, credentials, allocation = null) {
    if (!credentials || (!credentials.username && !credentials.password)) {
      throw new Error('Missing Tor stream-isolation credentials for session.');
    }

    const runtime = await this._torService.acquireConsumer(sessionId);
    const existingBridge = this._bridges.get(sessionId);
    if (existingBridge) {
      existingBridge.updateCredentials(credentials);
      return existingBridge.getProxyOptions();
    }

    const bridge = new TorSocksBridge({
      socksHost: runtime.socksHost,
      socksPort: runtime.socksPort || (allocation ? Number(new URL(allocation.server).port) : 9050),
      socksCredentials: credentials,
    });
    const proxyOptions = await bridge.start();
    this._bridges.set(sessionId, bridge);
    return proxyOptions;
  }

  async releaseRuntimeForSession(sessionId) {
    const bridge = this._bridges.get(sessionId);
    if (bridge) {
      this._bridges.delete(sessionId);
      await bridge.close().catch(() => {});
    }
    await this._torService.releaseConsumer(sessionId).catch(() => {});
  }

  getActiveBridgeProxy(sessionId) {
    return this._bridges.get(sessionId)?.getProxyOptions() || null;
  }

  async connect(allocationId, options = {}) {
    const entry = this._allocations.get(allocationId);
    const sessionId = entry?.sessionId || options.sessionId;
    if (!sessionId || !options.credentials) {
      return { connected: false, error: 'Tor session credentials are required to connect.' };
    }
    const runtimeProxy = await this.connectForSession(sessionId, options.credentials, entry);
    return { connected: true, runtimeProxy };
  }

  async releaseProxy(allocationId, options = {}) {
    const entry = this._allocations.get(allocationId);
    this._allocations.delete(allocationId);
    const sessionId = entry?.sessionId || options.sessionId;
    if (sessionId) {
      await this.releaseRuntimeForSession(sessionId);
    }
    return { released: Boolean(entry) };
  }

  async getAllocationStatus(allocationId) {
    const entry = this._allocations.get(allocationId);
    if (!entry) {
      return { allocationId, active: false, status: PROXY_STATUS.NOT_CONFIGURED };
    }
    return {
      allocationId,
      active: entry.active,
      status: entry.status,
      torStatus: await this._torService.getStatus(),
    };
  }

  /**
   * Rotate this session's isolated SOCKS5 auth identity so Tor builds a fresh circuit
   * without touching any other session.
   */
  async rotateProxy(allocationId, options = {}) {
    const existing = options.binding || this._allocations.get(allocationId);
    if (!existing) {
      return {
        rotated: false,
        supported: false,
        allocationId,
        reason: 'Tor allocation not found.',
      };
    }

    // Rotate the isolation string only; the `<torS0X>` prefix is fixed.
    const nextCreds = {
      username: '<torS0X>0',
      password: crypto.randomBytes(16).toString('hex'),
    };

    const activeBridge = this._bridges.get(existing.sessionId);
    if (activeBridge) {
      activeBridge.updateCredentials(nextCreds);
    }

    const updatedAllocation = {
      ...existing,
      allocationId,
      status: PROXY_STATUS.CONFIGURED,
    };
    this._allocations.set(allocationId, { ...updatedAllocation, active: true });

    return {
      rotated: true,
      supported: true,
      allocation: updatedAllocation,
      credentials: nextCreds,
    };
  }

  async getRuntimeStatus() {
    return this._torService.getStatus();
  }

  async shutdown() {
    for (const bridge of this._bridges.values()) {
      await bridge.close().catch(() => {});
    }
    this._bridges.clear();
    await this._torService.shutdown();
  }
}
