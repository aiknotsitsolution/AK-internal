import { describe, it, expect } from 'vitest';
import { redact, redactString } from '../../src/core/logging/redact.js';

describe('redact', () => {
  it('masks sensitive object keys', () => {
    const result = redact({ user: 'alice', password: 'hunter2', token: 'abc' });
    expect(result.user).toBe('alice');
    expect(result.password).toBe('***REDACTED***');
    expect(result.token).toBe('***REDACTED***');
  });

  it('recurses into nested objects and arrays', () => {
    const result = redact({ list: [{ cookie: 'x' }], nested: { secret: 'y' } });
    expect(result.list[0].cookie).toBe('***REDACTED***');
    expect(result.nested.secret).toBe('***REDACTED***');
  });

  it('leaves primitives untouched', () => {
    expect(redact(42)).toBe(42);
    expect(redact(null)).toBe(null);
  });
});

describe('redactString', () => {
  it('masks key=value patterns', () => {
    expect(redactString('login?password=abc123&user=bob')).toContain('password=***REDACTED***');
    expect(redactString('login?password=abc123&user=bob')).toContain('user=bob');
  });

  it('masks credentials embedded in URLs', () => {
    expect(redactString('http://user:pass@proxy.example.com:8080')).toBe(
      'http://user:***REDACTED***@proxy.example.com:8080'
    );
  });

  it('leaves plain text unchanged', () => {
    expect(redactString('Session 3 started')).toBe('Session 3 started');
  });
});
