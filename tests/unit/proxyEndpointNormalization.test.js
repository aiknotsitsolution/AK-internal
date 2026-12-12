import { describe, it, expect } from 'vitest';
import { normalizeProxyEndpoint } from '../../src/shared/validation/proxy.js';
import { ProxyManager } from '../../src/core/proxy-manager/proxyManager.js';

describe('Proxy endpoint normalization', () => {
  it('treats scheme/case/default-port spellings as one endpoint', () => {
    expect(normalizeProxyEndpoint('http://HOST:80')).toBe('http://host');
    expect(normalizeProxyEndpoint('HTTP://host')).toBe('http://host');
    expect(normalizeProxyEndpoint(' host:80 ')).toBe('http://host');
    expect(normalizeProxyEndpoint('https://host:443')).toBe('https://host');
  });

  it('keeps non-default ports and distinct schemes distinct', () => {
    expect(normalizeProxyEndpoint('http://host:3128')).toBe('http://host:3128');
    expect(normalizeProxyEndpoint('http://host:3128')).not.toBe(
      normalizeProxyEndpoint('socks5://host:3128')
    );
    expect(normalizeProxyEndpoint('http://host:3128')).not.toBe(
      normalizeProxyEndpoint('http://host:3129')
    );
  });

  it('blocks equivalent spellings from being assigned to two sessions', async () => {
    const manager = new ProxyManager();
    await manager.configureSessionProxy('s1', {
      providerId: 'manual',
      proxy: { server: 'http://127.0.0.1:3128' },
    });

    await expect(
      manager.configureSessionProxy('s2', {
        providerId: 'manual',
        proxy: { server: 'HTTP://127.0.0.1:3128' },
      })
    ).rejects.toThrow(/already assigned/i);

    // Different port is still allowed without an explicit sharing flag.
    const distinct = await manager.configureSessionProxy('s3', {
      providerId: 'manual',
      proxy: { server: 'http://127.0.0.1:3129' },
    });
    expect(distinct.server).toBe('http://127.0.0.1:3129');
  });
});
