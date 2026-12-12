// JSON-backed session metadata persistence (temporary pre-SQLite store).
// Stores ONLY sanitized session metadata; proxy credentials are never written here.

import fs from 'node:fs';
import path from 'node:path';
import { sanitizeProxyConfig } from '../../shared/validation/proxy.js';

export class SessionStore {
  /**
   * @param {string} filePath
   */
  constructor(filePath) {
    this._filePath = filePath;
  }

  /**
   * Load persisted session records from disk.
   * @returns {Array<object>}
   */
  load() {
    if (!fs.existsSync(this._filePath)) {
      return [];
    }
    const raw = fs.readFileSync(this._filePath, 'utf8');
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((record) => ({
      id: String(record.id),
      name: String(record.name),
      profileId: String(record.profileId || record.id),
      startUrl: typeof record.startUrl === 'string' ? record.startUrl : 'about:blank',
      proxy: sanitizeProxyConfig(record.proxy),
      accountId: typeof record.accountId === 'string' ? record.accountId : null,
      createdAt: record.createdAt || new Date().toISOString(),
      lastStartedAt: record.lastStartedAt || null,
      lastStoppedAt: record.lastStoppedAt || null,
    }));
  }

  /**
   * Persist sanitized session metadata atomically.
   * @param {Array<object>} sessions
   */
  save(sessions) {
    const dir = path.dirname(this._filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    const sanitized = sessions.map((session) => ({
      id: session.id,
      name: session.name,
      profileId: session.profileId,
      startUrl: session.startUrl || 'about:blank',
      proxy: sanitizeProxyConfig(session.proxy),
      accountId: session.accountId || null,
      createdAt: session.createdAt,
      lastStartedAt: session.lastStartedAt || null,
      lastStoppedAt: session.lastStoppedAt || null,
    }));

    const tmpPath = `${this._filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(sanitized, null, 2), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.renameSync(tmpPath, this._filePath);
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
        fs.copyFileSync(tmpPath, this._filePath);
        fs.unlinkSync(tmpPath);
      } else {
        throw err;
      }
    }
  }
}
