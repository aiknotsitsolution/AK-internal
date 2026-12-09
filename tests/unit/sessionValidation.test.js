import { describe, it, expect } from 'vitest';
import {
  generateSessionId,
  validateSessionName,
  validateStartUrl,
} from '../../src/shared/validation/session.js';

describe('generateSessionId', () => {
  it('generates unique filesystem-safe ASCII IDs', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateSessionId()));
    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id).toMatch(/^sess_[a-z0-9]+_[0-9a-f]{6}$/);
    }
  });
});

describe('validateSessionName', () => {
  it('trims valid names and rejects blank or overly long names', () => {
    expect(validateSessionName('  QA Session 1  ')).toEqual({
      valid: true,
      value: 'QA Session 1',
    });
    expect(validateSessionName('   ').valid).toBe(false);
    expect(validateSessionName('a'.repeat(61)).valid).toBe(false);
    expect(validateSessionName('bad\nname').valid).toBe(false);
  });
});

describe('validateStartUrl', () => {
  it('defaults blank inputs to about:blank and accepts http/https URLs', () => {
    expect(validateStartUrl(undefined)).toEqual({ valid: true, value: 'about:blank' });
    expect(validateStartUrl('')).toEqual({ valid: true, value: 'about:blank' });
    expect(validateStartUrl('https://example.com')).toEqual({
      valid: true,
      value: 'https://example.com/',
    });
    expect(validateStartUrl('http://127.0.0.1:3000/test')).toEqual({
      valid: true,
      value: 'http://127.0.0.1:3000/test',
    });
  });

  it('rejects non-http protocols like file:, javascript:, and chrome:', () => {
    expect(validateStartUrl('file:///C:/Windows/System32').valid).toBe(false);
    expect(validateStartUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateStartUrl('chrome://settings').valid).toBe(false);
  });
});
