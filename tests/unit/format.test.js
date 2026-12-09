import { describe, it, expect } from 'vitest';
import { formatBytes, formatDuration } from '../../src/shared/utils/format.js';

describe('formatBytes', () => {
  it('formats whole bytes without decimals', () => {
    expect(formatBytes(512)).toBe('512 B');
  });

  it('formats kilobytes with one decimal', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
  });

  it('formats megabytes', () => {
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('returns n/a for invalid input', () => {
    expect(formatBytes(-1)).toBe('n/a');
    expect(formatBytes(NaN)).toBe('n/a');
  });
});

describe('formatDuration', () => {
  it('formats milliseconds', () => {
    expect(formatDuration(250)).toBe('250 ms');
  });

  it('formats seconds', () => {
    expect(formatDuration(2500)).toBe('2.5 s');
  });

  it('formats minutes and seconds', () => {
    expect(formatDuration(65_000)).toBe('1m 5s');
  });

  it('returns n/a for invalid input', () => {
    expect(formatDuration(-5)).toBe('n/a');
  });
});
