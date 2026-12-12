// LogService: bounded log reading, filtering, sanitized export, retention/clear
// and diagnostic bundles.
//
// Logs are daily files written by the existing logger. Every value leaving this
// service is redacted again (defense in depth), file names are allow-listed
// (no traversal) and reads are bounded in bytes and entries.

import fs from 'node:fs';
import path from 'node:path';
import { redact, redactString } from './redact.js';

const LOG_FILE_RE = /^ak-internal-(\d{4}-\d{2}-\d{2})\.log$/;
const MAX_READ_BYTES_PER_FILE = 5 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const DEFAULT_RETENTION_DAYS = 14;
const DEFAULT_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_BUNDLE_FILES = 20;
const LINE_RE = /^\[([^\]]+)\] \[([A-Z]+)\] (.*)$/;

export const LOG_LEVELS = Object.freeze(['debug', 'info', 'warn', 'error']);

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function timestampSuffix(date = new Date()) {
  return date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/**
 * Parse one logger line. Returns null for blank or unparseable lines.
 * @param {string} line
 */
export function parseLogLine(line) {
  if (typeof line !== 'string' || !line.trim()) return null;
  const match = line.match(LINE_RE);
  if (!match) return { timestamp: null, level: 'unknown', message: line, raw: line };
  return {
    timestamp: match[1],
    level: match[2].toLowerCase(),
    message: match[3],
    raw: line,
  };
}

export class LogService {
  /**
   * @param {{
   *   logsDir: string,
   *   retention?: { olderThanDays?: number, maxTotalBytes?: number },
   *   now?: () => Date,
   *   logger?: object,
   * }} options
   */
  constructor(options = {}) {
    if (!options.logsDir) throw new Error('LogService requires logsDir.');
    this._logsDir = path.resolve(options.logsDir);
    this._olderThanDays = options.retention?.olderThanDays ?? DEFAULT_RETENTION_DAYS;
    this._maxTotalBytes = options.retention?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
    this._now = options.now || (() => new Date());
    this._logger = options.logger || null;
  }

  get retention() {
    return { olderThanDays: this._olderThanDays, maxTotalBytes: this._maxTotalBytes };
  }

  _listFiles() {
    if (!fs.existsSync(this._logsDir)) return [];
    return fs
      .readdirSync(this._logsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && LOG_FILE_RE.test(entry.name))
      .map((entry) => {
        const fullPath = path.join(this._logsDir, entry.name);
        const stat = fs.lstatSync(fullPath);
        if (stat.isSymbolicLink() || !stat.isFile()) return null;
        const date = entry.name.match(LOG_FILE_RE)[1];
        return { name: entry.name, path: fullPath, date, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
      })
      .filter(Boolean)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  listFiles() {
    return this._listFiles().map(({ name, date, sizeBytes, modifiedAt }) => ({
      name,
      date,
      sizeBytes,
      modifiedAt,
    }));
  }

  _resolveLogFile(name) {
    const safeName = path.basename(String(name || ''));
    if (!LOG_FILE_RE.test(safeName)) {
      throw new Error('Invalid log file name.');
    }
    const fullPath = path.join(this._logsDir, safeName);
    if (path.dirname(path.resolve(fullPath)) !== this._logsDir) {
      throw new Error('Log file path escapes the log directory.');
    }
    return fullPath;
  }

  _readFileBounded(filePath) {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error('Log path is not a regular file.');
    }
    if (stat.size <= MAX_READ_BYTES_PER_FILE) {
      return { text: fs.readFileSync(filePath, 'utf8'), truncated: false };
    }
    // Read the newest tail of a large file and drop the first partial line.
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(MAX_READ_BYTES_PER_FILE);
      fs.readSync(fd, buffer, 0, MAX_READ_BYTES_PER_FILE, stat.size - MAX_READ_BYTES_PER_FILE);
      let text = buffer.toString('utf8');
      const firstNewline = text.indexOf('\n');
      if (firstNewline >= 0) text = text.slice(firstNewline + 1);
      return { text, truncated: true };
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * Read and filter log entries, newest first.
   * @param {{
   *   fileName?: string|null,
   *   level?: string,
   *   search?: string,
   *   since?: string|null,
   *   until?: string|null,
   *   limit?: number,
   * }} [options]
   */
  readLogs(options = {}) {
    const level = String(options.level || '').toLowerCase();
    if (level && !LOG_LEVELS.includes(level)) {
      throw new Error(`Log level must be one of: ${LOG_LEVELS.join(', ')}.`);
    }
    const search = String(options.search || '').trim().toLowerCase();
    if (search.length > 200) throw new Error('Log search is limited to 200 characters.');

    const since = options.since ? Date.parse(options.since) : null;
    const until = options.until ? Date.parse(options.until) : null;
    if ((since !== null && !Number.isFinite(since)) || (until !== null && !Number.isFinite(until))) {
      throw new Error('Date filters must be valid ISO timestamps.');
    }

    const limit = Math.min(Math.max(Number(options.limit) || 1000, 1), MAX_ENTRIES);
    const files = options.fileName
      ? [{ name: path.basename(options.fileName), path: this._resolveLogFile(options.fileName) }]
      : this._listFiles();

    const entries = [];
    let truncated = false;
    let sequence = 0;
    for (const file of files) {
      const read = this._readFileBounded(file.path);
      if (read.truncated) truncated = true;
      for (const rawLine of read.text.split(/\r?\n/)) {
        const entry = parseLogLine(rawLine);
        if (!entry) continue;
        if (level && entry.level !== level) continue;
        if (search && !entry.raw.toLowerCase().includes(search)) continue;
        const stamp = entry.timestamp ? Date.parse(entry.timestamp) : NaN;
        if (since !== null && (!Number.isFinite(stamp) || stamp < since)) continue;
        if (until !== null && (!Number.isFinite(stamp) || stamp > until)) continue;
        sequence += 1;
        entries.push({ ...entry, fileName: file.name, _sequence: sequence });
      }
    }

    // Newest first; identical timestamps keep the newest file line first.
    entries.sort(
      (a, b) =>
        String(b.timestamp || '').localeCompare(String(a.timestamp || '')) ||
        b._sequence - a._sequence
    );
    return {
      entries: entries.slice(0, limit).map(({ _sequence, ...entry }) => ({
        ...entry,
        raw: redactString(entry.raw),
        message: redactString(entry.message),
      })),
      totalMatched: entries.length,
      filesScanned: files.length,
      truncated: truncated || entries.length > limit,
    };
  }

  /**
   * Write a sanitized JSON export. The target must be a .json file outside the
   * managed log directory.
   * @param {string} targetPath
   * @param {object} [options] same filters as readLogs
   */
  exportLogs(targetPath, options = {}) {
    const target = path.resolve(String(targetPath || ''));
    if (!target || path.extname(target).toLowerCase() !== '.json') {
      throw new Error('Log export target must be a .json file.');
    }
    if (isInside(this._logsDir, target)) {
      throw new Error('Log export target must be outside the log directory.');
    }

    const read = this.readLogs({ ...options, limit: Math.min(Number(options.limit) || MAX_ENTRIES, MAX_ENTRIES) });
    const payload = {
      format: 'ak-logs-export',
      version: 1,
      exportedAt: this._now().toISOString(),
      filters: {
        fileName: options.fileName || null,
        level: options.level || '',
        search: options.search || '',
        since: options.since || null,
        until: options.until || null,
      },
      filesScanned: read.filesScanned,
      truncated: read.truncated,
      entries: read.entries,
    };

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    return { filePath: target, entries: read.entries.length, truncated: read.truncated };
  }

  /**
   * Prune managed log files by age and total size. Never touches other files.
   * @param {{ olderThanDays?: number, maxTotalBytes?: number }} [options]
   */
  pruneLogs(options = {}) {
    const olderThanDays = options.olderThanDays ?? this._olderThanDays;
    const maxTotalBytes = options.maxTotalBytes ?? this._maxTotalBytes;
    const cutoff = this._now().getTime() - olderThanDays * 24 * 60 * 60 * 1000;
    const removed = [];

    for (const file of this._listFiles()) {
      if (Date.parse(`${file.date}T00:00:00Z`) < cutoff) {
        fs.rmSync(file.path, { force: true });
        removed.push(file.name);
      }
    }

    let remaining = this._listFiles();
    let totalBytes = remaining.reduce((sum, file) => sum + file.sizeBytes, 0);
    for (const file of [...remaining].reverse()) {
      if (totalBytes <= maxTotalBytes) break;
      fs.rmSync(file.path, { force: true });
      totalBytes -= file.sizeBytes;
      removed.push(file.name);
    }

    remaining = this._listFiles();
    return {
      removed,
      kept: remaining.length,
      totalBytes: remaining.reduce((sum, file) => sum + file.sizeBytes, 0),
      olderThanDays,
      maxTotalBytes,
    };
  }

  /**
   * Delete every managed log file (UI asks for confirmation).
   */
  clearLogs() {
    const files = this._listFiles();
    for (const file of files) fs.rmSync(file.path, { force: true });
    return { removed: files.map((file) => file.name), kept: 0 };
  }

  /**
   * Create a diagnostic bundle directory with a manifest, a sanitized summary
   * and sanitized copies of recent log files.
   * @param {string} targetRoot existing directory
   * @param {{ appInfo?: object, summary?: object }} [context]
   */
  buildDiagnosticBundle(targetRoot, context = {}) {
    const root = path.resolve(String(targetRoot || ''));
    let stat;
    try {
      stat = fs.statSync(root);
    } catch {
      throw new Error('Bundle target folder does not exist.');
    }
    if (!stat.isDirectory()) throw new Error('Bundle target must be a directory.');
    if (isInside(this._logsDir, root)) {
      throw new Error('Bundle target must be outside the log directory.');
    }

    let bundleDir = path.join(root, `ak-diagnostics-${timestampSuffix(this._now())}`);
    let counter = 2;
    while (fs.existsSync(bundleDir)) {
      bundleDir = path.join(root, `ak-diagnostics-${timestampSuffix(this._now())}-${counter}`);
      counter += 1;
    }
    fs.mkdirSync(bundleDir, { mode: 0o700 });
    const logsTarget = path.join(bundleDir, 'logs');
    fs.mkdirSync(logsTarget, { mode: 0o700 });

    const files = [];
    let totalBytes = 0;
    for (const file of this._listFiles().slice(0, MAX_BUNDLE_FILES)) {
      const read = this._readFileBounded(file.path);
      const sanitized = read.text
        .split(/\r?\n/)
        .map((line) => (line ? redactString(line) : line))
        .join('\n');
      fs.writeFileSync(path.join(logsTarget, file.name), sanitized, { encoding: 'utf8', mode: 0o600 });
      const copiedBytes = Buffer.byteLength(sanitized, 'utf8');
      totalBytes += copiedBytes;
      files.push({
        name: file.name,
        sourceBytes: file.sizeBytes,
        copiedBytes,
        truncated: read.truncated,
      });
    }

    const manifest = {
      format: 'ak-diagnostics-bundle',
      version: 1,
      createdAt: this._now().toISOString(),
      app: 'AK Internal',
      appInfo: redact(context.appInfo || {}),
      files,
      totalBytes,
      notes: [
        'Every log line is redacted before it is written into this bundle.',
        'Database contents and browser profiles are not included; use the backup feature for those.',
      ],
    };
    fs.writeFileSync(path.join(bundleDir, 'manifest.json'), JSON.stringify(manifest, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.writeFileSync(
      path.join(bundleDir, 'summary.json'),
      JSON.stringify(redact(context.summary || {}), null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );

    return { bundleDir, files: files.length, totalBytes };
  }
}
