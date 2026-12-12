// Atomic profile lock file manager.
// Windows uses mandatory locks while POSIX uses advisory locks, so we use an
// explicit lock file created with O_EXCL ('wx') plus stale-PID detection.

import fs from 'node:fs';
import path from 'node:path';

const LOCK_FILENAME = '.ak-session.lock';

/**
 * Default cross-platform process liveness check using signal 0.
 * @param {number} pid
 * @returns {boolean}
 */
export function defaultIsProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user/elevation level.
    return err && err.code === 'EPERM';
  }
}

export class ProfileLockManager {
  /**
   * @param {{ isProcessAlive?: (pid: number) => boolean }} [deps]
   */
  constructor(deps = {}) {
    this._isProcessAlive = deps.isProcessAlive || defaultIsProcessAlive;
  }

  /**
   * Acquire an exclusive lock on profileDir for the current process.
   * @param {string} profileDir
   * @param {string} sessionId
   * @returns {{ release: () => void, lockPath: string }}
   */
  acquire(profileDir, sessionId) {
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    const lockPath = path.join(profileDir, LOCK_FILENAME);
    const payload = JSON.stringify({
      sessionId,
      pid: process.pid,
      browserPid: null,
      acquiredAt: new Date().toISOString(),
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fs.openSync(lockPath, 'wx', 0o600);
        try {
          fs.writeFileSync(fd, payload, 'utf8');
        } finally {
          fs.closeSync(fd);
        }
        return {
          lockPath,
          setBrowserPid: (browserPid) => this._updateBrowserPid(lockPath, sessionId, browserPid),
          release: () => this.release(lockPath, sessionId),
        };
      } catch (err) {
        if (!err || err.code !== 'EEXIST') {
          throw err;
        }

        const existing = this._readLock(lockPath);
        // After an app crash the recorded app PID is gone, but a browser child
        // may still be alive and using the profile. Treat either owner as live.
        const appAlive = existing && this._isProcessAlive(existing.pid);
        const browserAlive = existing && this._isProcessAlive(existing.browserPid);
        if (appAlive || browserAlive) {
          const owner = browserAlive && !appAlive
            ? `browser PID ${existing.browserPid}`
            : `PID ${existing.pid}`;
          throw new Error(
            `Profile is already in use by session "${existing.sessionId || 'unknown'}" (${owner}).`
          );
        }

        // Stale lock left behind after a crash: remove once and retry.
        try {
          fs.unlinkSync(lockPath);
        } catch (unlinkErr) {
          if (unlinkErr && unlinkErr.code !== 'ENOENT') {
            throw unlinkErr;
          }
        }
      }
    }

    throw new Error('Could not acquire profile lock due to concurrent access.');
  }

  /**
   * Record the browser process PID in an owned lock so crash recovery can tell
   * whether a browser outlived the app process. Best effort, never throws.
   * @param {string} lockPath
   * @param {string} sessionId
   * @param {number} browserPid
   */
  _updateBrowserPid(lockPath, sessionId, browserPid) {
    if (!Number.isInteger(browserPid) || browserPid <= 0) return;
    try {
      const existing = this._readLock(lockPath);
      if (!existing || existing.sessionId !== sessionId) return;
      fs.writeFileSync(
        lockPath,
        JSON.stringify({ ...existing, browserPid, updatedAt: new Date().toISOString() }),
        { encoding: 'utf8', mode: 0o600 }
      );
    } catch {
      // Lock metadata is advisory; acquisition still protects the live process.
    }
  }

  /**
   * Release a lock file if it is owned by sessionId (or unconditionally if sessionId omitted).
   * @param {string} lockPath
   * @param {string} [sessionId]
   */
  release(lockPath, sessionId) {
    try {
      if (sessionId) {
        const existing = this._readLock(lockPath);
        if (existing && existing.sessionId && existing.sessionId !== sessionId) {
          return;
        }
      }
      fs.unlinkSync(lockPath);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  _readLock(lockPath) {
    try {
      const raw = fs.readFileSync(lockPath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
}
