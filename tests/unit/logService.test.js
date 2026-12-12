import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LogService, parseLogLine } from '../../src/core/logging/logService.js';

const NOW = new Date('2026-12-11T12:00:00.000Z');

function line(timestamp, level, message, meta) {
  return `[${timestamp}] [${level}] ${message}${meta ? ` ${JSON.stringify(meta)}` : ''}`;
}

function writeLog(logsDir, date, lines) {
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, `ak-internal-${date}.log`), `${lines.join('\n')}\n`);
}

describe('LogService', () => {
  let tempRoot;
  let logsDir;
  let service;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-logs-'));
    logsDir = path.join(tempRoot, 'logs');
    service = new LogService({ logsDir, now: () => NOW, retention: { olderThanDays: 7, maxTotalBytes: 1_000_000 } });

    writeLog(logsDir, '2026-12-10', [
      line('2026-12-10T09:00:00.000Z', 'INFO', 'Application started'),
      line('2026-12-10T09:05:00.000Z', 'WARN', 'Proxy became unavailable', { sessionId: 'sess_1' }),
    ]);
    writeLog(logsDir, '2026-12-11', [
      line('2026-12-11T10:00:00.000Z', 'INFO', 'User login succeeded'),
      line('2026-12-11T10:01:00.000Z', 'ERROR', 'Login failed for account'),
      line('2026-12-11T10:02:00.000Z', 'INFO', 'Navigation completed'),
    ]);
    fs.writeFileSync(path.join(logsDir, 'debug.log'), 'unmanaged');
    fs.writeFileSync(path.join(logsDir, 'notes.txt'), 'unmanaged');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('parses logger lines and tolerates junk', () => {
    expect(parseLogLine('[2026-12-11T10:00:00.000Z] [INFO] hello {"a":1}')).toEqual({
      timestamp: '2026-12-11T10:00:00.000Z',
      level: 'info',
      message: 'hello {"a":1}',
      raw: '[2026-12-11T10:00:00.000Z] [INFO] hello {"a":1}',
    });
    expect(parseLogLine('')).toBe(null);
    expect(parseLogLine('plain junk').level).toBe('unknown');
  });

  it('lists only managed log files', () => {
    expect(service.listFiles().map((f) => f.name)).toEqual([
      'ak-internal-2026-12-11.log',
      'ak-internal-2026-12-10.log',
    ]);
  });

  it('filters by level, search, date, file and limit (newest first)', () => {
    expect(service.readLogs({ level: 'error' }).entries.map((e) => e.message)).toEqual([
      'Login failed for account',
    ]);
    expect(service.readLogs({ search: 'login' }).entries).toHaveLength(2);
    expect(service.readLogs({ since: '2026-12-11T00:00:00.000Z' }).entries).toHaveLength(3);
    expect(
      service.readLogs({ since: '2026-12-10T09:00:00.000Z', until: '2026-12-10T09:05:00.000Z' }).entries
    ).toHaveLength(2);
    expect(service.readLogs({ fileName: 'ak-internal-2026-12-10.log' }).entries).toHaveLength(2);
    const limited = service.readLogs({ limit: 1 });
    expect(limited.entries).toHaveLength(1);
    expect(limited.entries[0].message).toBe('Navigation completed');
    expect(limited.truncated).toBe(true);
  });

  it('rejects invalid levels, oversized searches and traversal names', () => {
    expect(() => service.readLogs({ level: 'trace' })).toThrow(/level/i);
    expect(() => service.readLogs({ search: 'x'.repeat(201) })).toThrow(/200/);
    expect(() => service.readLogs({ fileName: '../../secret.log' })).toThrow(/invalid log file/i);
    expect(() => service.readLogs({ fileName: 'debug.log' })).toThrow(/invalid log file/i);
    expect(() => service.readLogs({ fileName: 'ak-internal-2026-12-11.log/../x' })).toThrow(
      /invalid log file/i
    );
  });

  it('reads the tail of an oversized file and marks it truncated', () => {
    const bigLines = [];
    const pad = 'x'.repeat(180);
    for (let i = 0; i < 32000; i += 1) {
      bigLines.push(line('2026-12-11T11:00:00.000Z', 'INFO', `big ${i} ${pad}`));
    }
    writeLog(logsDir, '2026-12-09', bigLines);

    const read = service.readLogs({ fileName: 'ak-internal-2026-12-09.log', limit: 5 });
    expect(read.truncated).toBe(true);
    expect(read.entries).toHaveLength(5);
    expect(read.entries[0].message).toMatch(/^big 31999 /);
  });

  it('exports sanitized JSON and refuses unsafe targets', () => {
    writeLog(logsDir, '2026-12-08', [
      line('2026-12-08T08:00:00.000Z', 'ERROR', 'legacy line password=supersecret123'),
    ]);

    const target = path.join(tempRoot, 'exports', 'logs.json');
    const result = service.exportLogs(target);
    const payload = JSON.parse(fs.readFileSync(target, 'utf8'));
    expect(result.entries).toBeGreaterThan(0);
    expect(payload.format).toBe('ak-logs-export');
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('supersecret123');
    expect(serialized).toContain('***REDACTED***');

    expect(() => service.exportLogs(path.join(logsDir, 'inside.json'))).toThrow(/outside/i);
    expect(() => service.exportLogs(path.join(tempRoot, 'logs.txt'))).toThrow(/json/i);
  });

  it('prunes by age and size without touching unmanaged files', () => {
    writeLog(logsDir, '2026-12-01', [line('2026-12-01T00:00:00.000Z', 'INFO', 'old entry')]);

    const pruned = service.pruneLogs({ olderThanDays: 7 });
    expect(pruned.removed).toContain('ak-internal-2026-12-01.log');
    expect(fs.existsSync(path.join(logsDir, 'ak-internal-2026-12-01.log'))).toBe(false);
    expect(fs.existsSync(path.join(logsDir, 'debug.log'))).toBe(true);

    const bySize = service.pruneLogs({ olderThanDays: 365, maxTotalBytes: 10 });
    expect(bySize.removed.length).toBeGreaterThan(0);
    expect(bySize.totalBytes).toBeLessThanOrEqual(10);
  });

  it('clears only managed log files', () => {
    const cleared = service.clearLogs();
    expect(cleared.removed).toHaveLength(2);
    expect(service.listFiles()).toEqual([]);
    expect(fs.existsSync(path.join(logsDir, 'debug.log'))).toBe(true);
    expect(fs.existsSync(path.join(logsDir, 'notes.txt'))).toBe(true);
  });

  it('builds a sanitized diagnostic bundle', () => {
    writeLog(logsDir, '2026-12-07', [
      line('2026-12-07T07:00:00.000Z', 'INFO', 'token=abcdef123456 was used'),
    ]);
    const target = path.join(tempRoot, 'bundle-target');
    fs.mkdirSync(target);

    const bundle = service.buildDiagnosticBundle(target, {
      appInfo: { name: 'AK Internal', version: '0.1.0', password: 'never-export' },
      summary: { sessions: 2, secret: 'never-export' },
    });

    expect(bundle.files).toBeGreaterThan(0);
    const manifest = JSON.parse(fs.readFileSync(path.join(bundle.bundleDir, 'manifest.json'), 'utf8'));
    expect(manifest.format).toBe('ak-diagnostics-bundle');
    expect(manifest.appInfo.name).toBe('AK Internal');
    expect(JSON.stringify(manifest)).not.toContain('never-export');

    const summary = fs.readFileSync(path.join(bundle.bundleDir, 'summary.json'), 'utf8');
    expect(summary).not.toContain('never-export');

    const copiedLogs = fs
      .readdirSync(path.join(bundle.bundleDir, 'logs'))
      .map((name) => fs.readFileSync(path.join(bundle.bundleDir, 'logs', name), 'utf8'))
      .join('\n');
    expect(copiedLogs).not.toContain('abcdef123456');
    expect(copiedLogs).toContain('***REDACTED***');

    expect(() => service.buildDiagnosticBundle(logsDir)).toThrow(/outside/i);
    expect(() => service.buildDiagnosticBundle(path.join(tempRoot, 'missing'))).toThrow(/does not exist/i);
  });
});
