import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  DEFAULT_PROXY_POLICY,
  PROXY_STATUS,
  PROXY_TYPES,
  validateProxyPolicy,
  validateProxyType,
} from '../../src/shared/validation/proxy.js';
import { ManualProxyProvider } from '../../src/core/proxy-manager/providers/manualProxyProvider.js';
import { ProxyProvider } from '../../src/core/proxy-manager/providers/proxyProvider.js';
import {
  EgressVerifier,
  parseObservedIpResponse,
} from '../../src/core/proxy-manager/verification/egressVerifier.js';
import { ProxyTransportError } from '../../src/core/proxy-manager/verification/proxyTransport.js';
import { LeakTestRunner } from '../../src/core/proxy-manager/verification/leakTestRunner.js';
import { ProxyHealthMonitor } from '../../src/core/proxy-manager/proxyHealthMonitor.js';
import { ProxyManager } from '../../src/core/proxy-manager/proxyManager.js';

describe('Proxy policy, type, and IP validation', () => {
  it('validates proxy policy and proxy type', () => {
    expect(validateProxyPolicy(null).value).toEqual(DEFAULT_PROXY_POLICY);
    expect(
      validateProxyPolicy({ proxyRequired: true, allowDirectFallback: false }).valid
    ).toBe(true);
    expect(validateProxyPolicy({ proxyRequired: 'yes' }).valid).toBe(false);
    expect(validateProxyPolicy('bad').valid).toBe(false);

    expect(validateProxyType(PROXY_TYPES.RESIDENTIAL)).toEqual({
      valid: true,
      value: 'residential',
    });
    expect(validateProxyType('tor_magic').valid).toBe(false);
  });

  it('parses IPv4/IPv6 from JSON and plain text responses safely', () => {
    expect(parseObservedIpResponse('{"ip":"203.0.113.45"}')).toBe('203.0.113.45');
    expect(parseObservedIpResponse('2001:db8::1\n')).toBe('2001:db8::1');
    expect(parseObservedIpResponse('<html>not an ip</html>')).toBe(null);
    expect(parseObservedIpResponse('999.999.999.999')).toBe(null);
  });
});

describe('ManualProxyProvider & ProxyProvider contract', () => {
  it('throws on unimplemented base contract methods', async () => {
    const base = new ProxyProvider();
    expect(() => base.getMetadata()).toThrow();
    await expect(base.allocateProxy('s1', {})).rejects.toThrow();
    await expect(base.releaseProxy('a1')).rejects.toThrow();
    await expect(base.getAllocationStatus('a1')).rejects.toThrow();
    await expect(base.rotateProxy('a1')).rejects.toThrow();
  });

  it('allocates, tracks, releases, and reports unsupported rotation', async () => {
    const provider = new ManualProxyProvider();
    const { allocation, credentials } = await provider.allocateProxy('sess_1', {
      proxy: { server: 'socks5://127.0.0.1:1080', username: 'u', password: 'secret' },
      proxyType: 'datacenter',
    });

    expect(allocation.providerId).toBe('manual');
    expect(allocation.protocol).toBe('socks5');
    expect(allocation.hasAuth).toBe(true);
    expect(JSON.stringify(allocation)).not.toContain('secret');
    expect(credentials.password).toBe('secret');

    const status = await provider.getAllocationStatus(allocation.allocationId);
    expect(status.active).toBe(true);

    const rot = await provider.rotateProxy(allocation.allocationId);
    expect(rot.supported).toBe(false);
    expect(rot.rotated).toBe(false);

    expect((await provider.releaseProxy(allocation.allocationId)).released).toBe(true);
    expect((await provider.getAllocationStatus(allocation.allocationId)).active).toBe(false);
  });
});

describe('EgressVerifier & LeakTestRunner', () => {
  it('falls back to secondary endpoint and classifies auth/unreachable errors cleanly', async () => {
    let calls = 0;
    const verifier = new EgressVerifier({
      fetchViaProxyFn: async ({ targetUrl }) => {
        calls += 1;
        if (targetUrl.includes('primary')) {
          throw new ProxyTransportError('endpoint_error', 'Primary offline');
        }
        return { statusCode: 200, body: '{"ip":"198.51.100.77"}' };
      },
      primaryUrl: 'https://primary.test/ip',
      fallbackUrl: 'https://fallback.test/ip',
    });

    const okRes = await verifier.verify({
      sessionId: 's1',
      binding: {
        providerId: 'manual',
        allocationId: 'a1',
        protocol: 'http',
        server: 'http://127.0.0.1:8080',
      },
      directBaselineIp: '198.51.100.77',
    });

    expect(calls).toBe(2);
    expect(okRes.status).toBe(PROXY_STATUS.VERIFIED);
    expect(okRes.observedIp).toBe('198.51.100.77');
    expect(okRes.sameAsDirectIp).toBe(true);

    const authFailVerifier = new EgressVerifier({
      fetchViaProxyFn: async () => {
        throw new ProxyTransportError('auth_failed', 'HTTP 407');
      },
    });
    const failRes = await authFailVerifier.verify({
      sessionId: 's1',
      binding: {
        providerId: 'manual',
        allocationId: 'a1',
        protocol: 'http',
        server: 'http://127.0.0.1:8080',
      },
    });
    expect(failRes.status).toBe(PROXY_STATUS.PROXY_UNAVAILABLE);
    expect(failRes.errorCategory).toBe('auth_failed');
  });

  it('classifies leak tests honestly including WebRTC and DNS limitations', async () => {
    const verifier = new EgressVerifier({
      fetchViaProxyFn: async () => ({ statusCode: 200, body: '203.0.113.10' }),
    });
    const runner = new LeakTestRunner({ egressVerifier: verifier });

    const summary = await runner.run({
      sessionId: 's1',
      binding: {
        providerId: 'manual',
        allocationId: 'a1',
        protocol: 'socks5',
        server: 'socks5://127.0.0.1:1080',
      },
      policy: DEFAULT_PROXY_POLICY,
      runtimeMode: 'embedded',
      webRtcPolicy: 'disable_non_proxied_udp',
    });

    expect(summary.overallStatus).toBe('pass_with_limitations');
    expect(summary.directFallbackCheck.status).toBe('fail_closed_enforced');
    expect(summary.webrtcCheck.status).toBe('policy_requested_not_ice_tested');
    expect(summary.webrtcCheck.iceTested).toBe(false);
    expect(summary.dnsCheck.status).toBe('proxy_remote_dns_expected');
    expect(summary.limitations.length).toBeGreaterThan(0);
  });
});

describe('ProxyHealthMonitor & ProxyManager isolation/rotation', () => {
  const monitors = [];
  afterEach(() => {
    for (const m of monitors) m.stopAll();
    monitors.length = 0;
  });

  it('transitions health status and stops timers cleanly on stop()', async () => {
    const monitor = new ProxyHealthMonitor({ intervalMs: 25, maxFailures: 2 });
    monitors.push(monitor);

    const statuses = [];
    monitor.start(
      'sess_h1',
      async () => ({ ok: false, errorCategory: 'proxy_unreachable', error: 'Down' }),
      (ev) => statuses.push(ev.healthStatus)
    );

    await new Promise((r) => setTimeout(r, 90));
    expect(statuses).toContain('degraded');
    expect(statuses).toContain('unavailable');
    expect(monitor.isMonitoring('sess_h1')).toBe(true);

    monitor.stop('sess_h1');
    expect(monitor.isMonitoring('sess_h1')).toBe(false);
  });

  it('enforces session-wise isolation, fail-closed launch, coalescing, and isolated rotation', async () => {
    let ipCounter = 1;
    const egressVerifier = new EgressVerifier({
      fetchViaProxyFn: vi.fn(async () => ({
        statusCode: 200,
        body: `203.0.113.${ipCounter}`,
      })),
    });

    const manager = new ProxyManager({ egressVerifier });

    // Register a mock rotatable provider for testing per-session rotation.
    manager.registerProvider({
      getMetadata: () => ({ id: 'rotatable-mock', name: 'Mock', supportsRotation: true }),
      allocateProxy: async (sessionId, opts) => ({
        allocation: {
          allocationId: `rot_${sessionId}`,
          sessionId,
          providerId: 'rotatable-mock',
          proxyType: 'residential',
          protocol: 'http',
          server: opts.proxy.server,
          bypass: '',
          hasAuth: false,
          stickySession: true,
          sharedAllowed: false,
          status: PROXY_STATUS.CONFIGURED,
        },
        credentials: null,
      }),
      releaseProxy: async () => ({ released: true }),
      getAllocationStatus: async (id) => ({ allocationId: id, active: true, status: 'configured' }),
      rotateProxy: async (allocationId) => {
        ipCounter += 1;
        return {
          rotated: true,
          supported: true,
          allocation: { allocationId, server: `http://127.0.0.1:900${ipCounter}` },
        };
      },
    });

    await manager.configureSessionProxy('s1', {
      proxy: { server: 'http://127.0.0.1:8081', username: 'u', password: 'secret-password-1' },
    });

    // Reject assigning same endpoint to s2 without sharedAllowed.
    await expect(
      manager.configureSessionProxy('s2', {
        proxy: { server: 'http://127.0.0.1:8081' },
      })
    ).rejects.toThrow(/already assigned/);

    // Allow s2 with its own endpoint on rotatable provider.
    await manager.configureSessionProxy('s2', {
      providerId: 'rotatable-mock',
      proxy: { server: 'http://127.0.0.1:9001' },
    });

    // Coalesce concurrent verify calls for s1.
    const [v1, v2] = await Promise.all([
      manager.verifySessionEgress('s1'),
      manager.verifySessionEgress('s1'),
    ]);
    expect(v1.observedIp).toBe('203.0.113.1');
    expect(v2.observedIp).toBe('203.0.113.1');

    // Rotate s2 only; s1 binding stays untouched.
    await manager.verifySessionEgress('s2');
    const rot = await manager.rotateSessionProxy('s2');
    expect(rot.rotated).toBe(true);
    expect(rot.ipChanged).toBe(true);
    expect(rot.newIp).toBe('203.0.113.2');
    expect(manager.getBinding('s1').server).toBe('http://127.0.0.1:8081');

    // Fail-closed when proxy becomes unreachable on prepareForLaunch.
    const failVerifier = new EgressVerifier({
      fetchViaProxyFn: async () => {
        throw new ProxyTransportError('proxy_unreachable', 'Connection refused');
      },
    });
    const failManager = new ProxyManager({ egressVerifier: failVerifier });
    await failManager.configureSessionProxy('s3', {
      proxy: { server: 'http://127.0.0.1:59999' },
      policy: { proxyRequired: true, allowDirectFallback: false, verifyEgressOnStart: true },
    });
    await expect(failManager.prepareForLaunch('s3')).rejects.toThrow(/Mandatory proxy check failed/);
  });
});
