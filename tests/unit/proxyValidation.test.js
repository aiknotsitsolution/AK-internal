import { describe, it, expect } from 'vitest';
import { sanitizeProxyConfig, validateProxyConfig } from '../../src/shared/validation/proxy.js';

describe('validateProxyConfig', () => {
  it('accepts null, undefined, or empty proxy object as direct connection', () => {
    expect(validateProxyConfig(null)).toEqual({ valid: true, value: null });
    expect(validateProxyConfig(undefined)).toEqual({ valid: true, value: null });
    expect(validateProxyConfig({ server: '' })).toEqual({ valid: true, value: null });
  });

  it('normalizes valid http, https, socks4, and socks5 proxy URLs', () => {
    const res = validateProxyConfig({
      server: '  http://127.0.0.1:8080/  ',
      username: 'alice',
      password: 'secret-value',
      bypass: 'localhost,127.0.0.1',
    });
    expect(res.valid).toBe(true);
    expect(res.value).toEqual({
      protocol: 'http',
      server: 'http://127.0.0.1:8080',
      username: 'alice',
      password: 'secret-value',
      bypass: 'localhost,127.0.0.1',
    });

    expect(validateProxyConfig({ server: 'socks5://proxy.local:1080' }).valid).toBe(true);
    expect(validateProxyConfig({ server: 'socks4://proxy.local:1080' }).valid).toBe(true);
    expect(validateProxyConfig({ server: 'https://proxy.local:8443' }).valid).toBe(true);
  });

  it('rejects unsupported protocols or malformed URLs', () => {
    expect(validateProxyConfig({ server: 'ftp://proxy.local:21' }).valid).toBe(false);
    expect(validateProxyConfig({ server: 'not-a-url' }).valid).toBe(false);
    expect(validateProxyConfig({ server: 'http://127.0.0.1:8080/extra' }).valid).toBe(false);
  });

  it('rejects credentials embedded directly inside the proxy server URL', () => {
    const res = validateProxyConfig({ server: 'http://alice:secret@127.0.0.1:8080' });
    expect(res.valid).toBe(false);
    expect(res.error).toContain('username/password');
  });

  it('requires proxy server when credentials are provided, and username when password is set', () => {
    expect(validateProxyConfig({ server: '', username: 'alice' }).valid).toBe(false);
    expect(validateProxyConfig({ server: 'http://127.0.0.1:8080', password: 'secret' }).valid).toBe(
      false
    );
  });
});

describe('sanitizeProxyConfig', () => {
  it('strips username and password while preserving safe display metadata', () => {
    const sanitized = sanitizeProxyConfig({
      server: 'http://127.0.0.1:8080',
      username: 'alice',
      password: 'super-secret-password',
      bypass: 'localhost',
    });

    expect(sanitized).toEqual({
      server: 'http://127.0.0.1:8080',
      hasAuth: true,
      bypass: 'localhost',
    });
    expect(JSON.stringify(sanitized)).not.toContain('alice');
    expect(JSON.stringify(sanitized)).not.toContain('super-secret-password');
  });

  it('returns null when proxy is empty', () => {
    expect(sanitizeProxyConfig(null)).toBe(null);
    expect(sanitizeProxyConfig({})).toBe(null);
  });
});
