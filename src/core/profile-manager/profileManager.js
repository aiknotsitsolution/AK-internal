// Profile lifecycle service: inspect, size accounting, export/import bundles,
// archive-before-purge and age-based retention.
//
// This module has no Electron dependency so it can be unit-tested directly.
// It never follows symbolic links, never touches a profile whose lock is held
// by a live process, and never exports proxy credentials or secrets.

import fs from 'node:fs';
import path from 'node:path';
import { defaultIsProcessAlive } from '../session-manager/profileLock.js';

const LOCK_FILENAME = '.ak-session.lock';
const MANIFEST_NAME = 'manifest.json';
const BUNDLE_MARKER = 'ak-profile-bundle';
const MANIFEST_VERSION = 1;
const MAX_MANIFEST_BYTES = 64 * 1024;
const PROFILE_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE']);

function sleepSync(ms) {
  // Profile copies are synchronous by design (called from sync lifecycle code).
  // Atomics.wait gives a real sleep without a busy loop.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withFsRetry(operation, { attempts = 20, delayMs = 250 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return operation();
    } catch (err) {
      lastError = err;
      if (!err || !RETRYABLE_FS_CODES.has(err.code)) throw err;
      if (attempt < attempts - 1) sleepSync(delayMs);
    }
  }
  throw lastError;
}

/**
 * Chromium can keep a profile file open for the lifetime of the Electron
 * Session, so a plain CopyFile can fail with EBUSY even after the browser is
 * stopped. Retry briefly, then fall back to a read/write copy (libuv opens
 * files with full sharing, which often succeeds where CopyFile does not).
 */
function copyFileResilient(source, target) {
  try {
    withFsRetry(() => fs.copyFileSync(source, target));
    return;
  } catch (err) {
    if (!err || !RETRYABLE_FS_CODES.has(err.code)) throw err;
    const data = withFsRetry(() => fs.readFileSync(source));
    fs.writeFileSync(target, data, { mode: 0o600 });
  }
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function safeProfileId(profileId) {
  const value = String(profileId ?? '');
  if (!PROFILE_ID_RE.test(value) || value === '.' || value === '..') {
    throw new Error('Invalid profile ID.');
  }
  return value;
}

function timestampSuffix(date = new Date()) {
  return date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

function sanitizeName(name, fallback = 'profile') {
  const cleaned = String(name || '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

export class ProfileManager {
  /**
   * @param {{
   *   profilesDir: string,
   *   embeddedProfilesDir: string,
   *   archiveDir: string,
   *   isProcessAlive?: (pid: number) => boolean,
   *   logger?: { info: Function, warn: Function, error: Function },
   * }} options
   */
  constructor(options = {}) {
    if (!options.profilesDir || !options.embeddedProfilesDir || !options.archiveDir) {
      throw new Error('ProfileManager requires profilesDir, embeddedProfilesDir and archiveDir.');
    }
    this._profilesDir = path.resolve(options.profilesDir);
    this._embeddedProfilesDir = path.resolve(options.embeddedProfilesDir);
    this._archiveDir = path.resolve(options.archiveDir);
    this._isProcessAlive = options.isProcessAlive || defaultIsProcessAlive;
    this._logger = options.logger || null;
  }

  get archiveDir() {
    return this._archiveDir;
  }

  /**
   * Resolve the external and embedded profile directories for a profile ID.
   * @param {string} profileId
   */
  profilePaths(profileId) {
    const id = safeProfileId(profileId);
    return {
      external: path.join(this._profilesDir, id),
      embedded: path.join(this._embeddedProfilesDir, id),
    };
  }

  /**
   * Read-only profile inspector: path, existence, size, file count, last
   * modification and lock ownership.
   * @param {string} profileId
   */
  inspect(profileId) {
    const paths = this.profilePaths(profileId);
    const external = this._inspectDir(paths.external);
    const embedded = this._inspectDir(paths.embedded);
    const locks = [external.lock, embedded.lock].filter((lock) => lock.state !== 'unlocked');
    return {
      profileId: safeProfileId(profileId),
      external,
      embedded,
      totalSizeBytes: external.sizeBytes + embedded.sizeBytes,
      totalFileCount: external.fileCount + embedded.fileCount,
      locked: locks.some((lock) => lock.locked === true),
      lockState: locks.some((lock) => lock.locked === true)
        ? 'locked'
        : locks.some((lock) => lock.state === 'unreadable')
          ? 'unreadable'
          : locks.length > 0
            ? 'stale'
            : 'unlocked',
      lockOwners: locks,
    };
  }

  /**
   * Aggregate storage usage for the given sessions plus archive usage.
   * @param {Array<object>} sessions internal session records
   */
  storageSummary(sessions = []) {
    const entries = [];
    let totalSizeBytes = 0;
    let totalFileCount = 0;

    for (const session of sessions) {
      let inspection = null;
      try {
        inspection = this.inspect(session.profileId);
      } catch (err) {
        this._logger?.warn('Profile inspection failed', {
          sessionId: session.id,
          error: String((err && err.message) || err),
        });
      }
      entries.push({
        sessionId: session.id,
        name: session.name,
        status: session.status,
        profileId: session.profileId,
        lastUsedAt: session.lastUsedAt || session.lastStoppedAt || session.createdAt || null,
        totalSizeBytes: inspection?.totalSizeBytes || 0,
        totalFileCount: inspection?.totalFileCount || 0,
        lockState: inspection?.lockState || 'unknown',
      });
      totalSizeBytes += inspection?.totalSizeBytes || 0;
      totalFileCount += inspection?.totalFileCount || 0;
    }

    const archives = this.listArchives();
    return {
      sessionCount: sessions.length,
      totalSizeBytes,
      totalFileCount,
      entries,
      archiveCount: archives.length,
      archiveSizeBytes: archives.reduce((sum, item) => sum + (item.totalSizeBytes || 0), 0),
      archives,
    };
  }

  /**
   * Export a stopped session's profiles as a manifest + data bundle.
   * @param {{ id: string, name: string, profileId: string, startUrl?: string, status?: string }} session
   * @param {string} targetRoot existing directory that will contain the bundle
   */
  exportProfile(session, targetRoot) {
    const paths = this.profilePaths(session.profileId);
    this._assertNotLocked([paths.external, paths.embedded]);

    const root = path.resolve(String(targetRoot || ''));
    let rootStat;
    try {
      rootStat = fs.statSync(root);
    } catch {
      throw new Error('Export target folder does not exist.');
    }
    if (!rootStat.isDirectory()) {
      throw new Error('Export target must be a directory.');
    }
    if (
      isInside(paths.external, root) ||
      isInside(paths.embedded, root) ||
      isInside(root, paths.external) ||
      isInside(root, paths.embedded)
    ) {
      throw new Error('Export target must be outside the profile directories.');
    }

    const bundleDir = this._uniqueDir(
      root,
      `ak-profile-${sanitizeName(session.name)}-${timestampSuffix()}`
    );
    fs.mkdirSync(bundleDir, { mode: 0o700 });

    try {
      const externalStats = this._copyTree(paths.external, path.join(bundleDir, 'external'));
      const embeddedStats = this._copyTree(paths.embedded, path.join(bundleDir, 'embedded'));
      const manifest = this._buildManifest('export', session, externalStats, embeddedStats);
      this._writeManifest(bundleDir, manifest);
      this._logger?.info('Profile exported', {
        sessionId: session.id,
        bundleDir,
        totalSizeBytes: manifest.totalSizeBytes,
      });
      return { canceled: false, bundleDir, manifest };
    } catch (err) {
      fs.rmSync(bundleDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      if (err && RETRYABLE_FS_CODES.has(err.code)) {
        throw new Error(
          `Profile files are still locked by a running process (${err.code}). ` +
            'The embedded browser keeps its profile open for the lifetime of the application; ' +
            'close AK Internal and retry, or archive/delete on the next start.'
        );
      }
      throw err;
    }
  }

  /**
   * Import a bundle into a brand-new session. Proxy configuration, secrets and
   * privacy policy are intentionally not imported.
   * @param {string} bundleDir
   * @param {{
   *   createSession: (input: { name: string, startUrl?: string }) => object | Promise<object>,
   *   deleteSession?: (sessionId: string, options?: object) => unknown,
   * }} handlers
   */
  async importProfile(bundleDir, handlers = {}) {
    if (typeof handlers.createSession !== 'function') {
      throw new Error('importProfile requires createSession().');
    }
    const bundle = path.resolve(String(bundleDir || ''));
    const manifest = this._readManifest(bundle);
    const sourceName = String(manifest.source?.name || 'Imported profile');
    const importedName = `${sourceName} (imported)`.slice(0, 60);

    const session = await handlers.createSession({
      name: importedName,
      startUrl: manifest.source?.startUrl || undefined,
    });
    if (!session || !session.id || !session.profileId) {
      throw new Error('createSession() did not return a session.');
    }

    const target = this.profilePaths(session.profileId);
    let externalCopied = false;
    let embeddedCopied = false;
    const touchedDirs = [];

    try {
      for (const dir of [target.external, target.embedded]) {
        if (fs.existsSync(dir)) {
          const entries = fs.readdirSync(dir);
          if (entries.length > 0) {
            throw new Error(`Target profile directory already exists and is not empty: ${dir}`);
          }
          fs.rmdirSync(dir);
        }
        touchedDirs.push(dir);
      }

      const externalStats = this._copyTree(path.join(bundle, 'external'), target.external);
      externalCopied = externalStats.present;
      const embeddedStats = this._copyTree(path.join(bundle, 'embedded'), target.embedded);
      embeddedCopied = embeddedStats.present;

      this._logger?.info('Profile imported', {
        bundleDir: bundle,
        sessionId: session.id,
        externalCopied,
        embeddedCopied,
      });

      return {
        canceled: false,
        sessionId: session.id,
        session,
        manifest,
        imported: { external: externalCopied, embedded: embeddedCopied },
      };
    } catch (err) {
      // Remove only directories this import created or emptied; never a
      // pre-existing directory with data (the check above aborts first).
      for (const dir of touchedDirs) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      if (typeof handlers.deleteSession === 'function') {
        try {
          await handlers.deleteSession(session.id, { purgeProfile: false });
        } catch {
          // Best-effort rollback of the metadata row.
        }
      }
      throw err;
    }
  }

  /**
   * Move a profile's directories into the archive root as a restorable bundle.
   * The original directories are gone afterwards; the session metadata is not touched here.
   * @param {string} profileId
   * @param {{ sessionId?: string, name?: string, status?: string }} [meta]
   */
  archiveProfile(profileId, meta = {}) {
    const paths = this.profilePaths(profileId);
    this._assertNotLocked([paths.external, paths.embedded]);

    const hasExternal = fs.existsSync(paths.external);
    const hasEmbedded = fs.existsSync(paths.embedded);
    if (!hasExternal && !hasEmbedded) {
      throw new Error('Nothing to archive: no profile data exists for this session.');
    }

    fs.mkdirSync(this._archiveDir, { recursive: true, mode: 0o700 });
    const archiveDir = this._uniqueDir(
      this._archiveDir,
      `${sanitizeName(profileId)}-${timestampSuffix()}`
    );
    fs.mkdirSync(archiveDir, { mode: 0o700 });

    const moved = [];
    try {
      const externalStats = this._moveTree(paths.external, path.join(archiveDir, 'external'));
      if (externalStats.present) moved.push(paths.external);
      const embeddedStats = this._moveTree(paths.embedded, path.join(archiveDir, 'embedded'));
      if (embeddedStats.present) moved.push(paths.embedded);

      const manifest = this._buildManifest(
        'archive',
        {
          id: meta.sessionId || null,
          name: meta.name || profileId,
          profileId,
          startUrl: null,
          status: meta.status || null,
        },
        externalStats,
        embeddedStats
      );
      this._writeManifest(archiveDir, manifest);
      this._logger?.info('Profile archived', {
        profileId,
        archiveDir,
        totalSizeBytes: manifest.totalSizeBytes,
      });
      return { archiveDir, manifest, moved };
    } catch (err) {
      // Put back whatever was already moved so the session keeps its data.
      // If a rollback move itself fails, the archive copy is the only
      // remaining copy - never delete it in that case.
      const rollbackFailures = [];
      for (const original of moved) {
        const name = original === paths.external ? 'external' : 'embedded';
        try {
          this._moveTree(path.join(archiveDir, name), original);
        } catch (rollbackErr) {
          rollbackFailures.push(String((rollbackErr && rollbackErr.message) || rollbackErr));
        }
      }

      if (rollbackFailures.length === 0) {
        fs.rmSync(archiveDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        throw err;
      }

      this._logger?.error('Profile archive rollback incomplete; archive kept for recovery', {
        archiveDir,
        failures: rollbackFailures,
      });
      throw new Error(
        `${String((err && err.message) || err)} Rollback was incomplete; profile data was kept at ${archiveDir}.`
      );
    }
  }

  /**
   * List archive bundles, newest first. Reads only the manifest.
   */
  listArchives() {
    if (!fs.existsSync(this._archiveDir)) return [];
    const archives = [];
    for (const entry of fs.readdirSync(this._archiveDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(this._archiveDir, entry.name);
      try {
        const manifest = this._readManifest(dir);
        archives.push({
          name: entry.name,
          archiveDir: dir,
          kind: manifest.kind || 'archive',
          createdAt: manifest.createdAt || null,
          sourceName: manifest.source?.name || null,
          sourceSessionId: manifest.source?.sessionId || null,
          totalSizeBytes: manifest.totalSizeBytes || 0,
          fileCount:
            (manifest.contents?.external?.fileCount || 0) +
            (manifest.contents?.embedded?.fileCount || 0),
        });
      } catch (err) {
        archives.push({
          name: entry.name,
          archiveDir: dir,
          kind: 'unreadable',
          createdAt: null,
          sourceName: null,
          totalSizeBytes: 0,
          error: String((err && err.message) || err),
        });
      }
    }
    return archives.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  /**
   * Select stopped/errored sessions whose profile data is older than the cutoff.
   * Never returns a session that is running/starting/stopping.
   * @param {Array<object>} sessions internal session records
   * @param {{ olderThanDays: number, now?: number }} options
   */
  retentionCandidates(sessions, { olderThanDays, now = Date.now() } = {}) {
    const days = Number(olderThanDays);
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      throw new Error('Retention age must be between 1 and 3650 days.');
    }
    const cutoff = now - days * DAY_MS;
    const candidates = [];

    for (const session of sessions) {
      if (
        session.status === 'running' ||
        session.status === 'starting' ||
        session.status === 'stopping'
      ) {
        continue;
      }
      const stamp = Date.parse(
        session.lastStoppedAt || session.lastUsedAt || session.updatedAt || session.createdAt || ''
      );
      if (!Number.isFinite(stamp) || stamp > cutoff) continue;

      let inspection;
      try {
        inspection = this.inspect(session.profileId);
      } catch {
        continue;
      }
      if (inspection.totalSizeBytes === 0) continue;

      candidates.push({
        sessionId: session.id,
        name: session.name,
        profileId: session.profileId,
        status: session.status,
        lastActivityAt: new Date(stamp).toISOString(),
        ageDays: Math.floor((now - stamp) / DAY_MS),
        totalSizeBytes: inspection.totalSizeBytes,
        totalFileCount: inspection.totalFileCount,
        lockState: inspection.lockState,
      });
    }

    return candidates.sort((a, b) => b.totalSizeBytes - a.totalSizeBytes);
  }

  /**
   * Apply retention to the given sessions.
   * @param {Array<object>} sessions
   * @param {{ olderThanDays: number, mode?: 'archive'|'delete', confirm?: boolean, now?: number }} options
   */
  applyRetention(sessions, { olderThanDays, mode = 'archive', confirm = false, now } = {}) {
    if (confirm !== true) {
      throw new Error('Retention requires explicit confirmation.');
    }
    if (mode !== 'archive' && mode !== 'delete') {
      throw new Error('Retention mode must be "archive" or "delete".');
    }

    const candidates = this.retentionCandidates(sessions, { olderThanDays, now });
    const results = [];

    for (const candidate of candidates) {
      const paths = this.profilePaths(candidate.profileId);
      try {
        this._assertNotLocked([paths.external, paths.embedded]);
        if (mode === 'archive') {
          const archived = this.archiveProfile(candidate.profileId, {
            sessionId: candidate.sessionId,
            name: candidate.name,
            status: candidate.status,
          });
          results.push({
            ...candidate,
            action: 'archived',
            ok: true,
            archiveDir: archived.archiveDir,
          });
        } else {
          const removedDirs = [];
          for (const dir of [paths.external, paths.embedded]) {
            if (fs.existsSync(dir)) {
              fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
              removedDirs.push(dir);
            }
          }
          results.push({ ...candidate, action: 'deleted', ok: true, removedDirs });
        }
      } catch (err) {
        results.push({
          ...candidate,
          action: mode === 'archive' ? 'archive-failed' : 'delete-failed',
          ok: false,
          error: String((err && err.message) || err),
        });
      }
    }

    return { mode, olderThanDays, candidateCount: candidates.length, results };
  }

  // ------------------------------------------------------------- internals ----

  _inspectDir(dir) {
    const info = {
      path: dir,
      exists: false,
      isDirectory: false,
      sizeBytes: 0,
      fileCount: 0,
      lastModifiedAt: null,
      lock: { state: 'unlocked', locked: false },
    };

    let stat;
    try {
      stat = fs.lstatSync(dir);
    } catch {
      return info;
    }
    info.exists = true;
    info.isDirectory = stat.isDirectory();
    if (!info.isDirectory) return info;

    const measured = this._measureDir(dir);
    Object.assign(info, measured);
    info.lock = this._lockInfo(dir);
    return info;
  }

  _measureDir(root) {
    let sizeBytes = 0;
    let fileCount = 0;
    let latestMs = 0;
    let dirCount = 0;
    const stack = [root];

    while (stack.length > 0) {
      const current = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          dirCount += 1;
          stack.push(full);
        } else if (entry.isFile()) {
          try {
            const stat = fs.lstatSync(full);
            sizeBytes += stat.size;
            fileCount += 1;
            if (stat.mtimeMs > latestMs) latestMs = stat.mtimeMs;
          } catch {
            // File disappeared during the walk.
          }
        }
      }
    }

    return {
      sizeBytes,
      fileCount,
      dirCount,
      lastModifiedAt: latestMs > 0 ? new Date(latestMs).toISOString() : null,
    };
  }

  _lockInfo(dir) {
    const lock = this._readLock(dir);
    if (!lock) return { state: 'unlocked', locked: false };
    if (lock.unreadable) return { state: 'unreadable', locked: null };

    const appAlive = this._isProcessAlive(lock.pid);
    const browserAlive = this._isProcessAlive(lock.browserPid);
    const locked = Boolean(appAlive || browserAlive);
    return {
      state: locked ? 'locked' : 'stale',
      locked,
      ownerSessionId: lock.sessionId || null,
      appPid: lock.pid ?? null,
      browserPid: lock.browserPid ?? null,
      acquiredAt: lock.acquiredAt || null,
    };
  }

  _readLock(dir) {
    const lockPath = path.join(dir, LOCK_FILENAME);
    let raw;
    try {
      raw = fs.readFileSync(lockPath, 'utf8');
    } catch {
      return null;
    }
    try {
      return JSON.parse(raw);
    } catch {
      return { unreadable: true };
    }
  }

  _assertNotLocked(dirs) {
    for (const dir of dirs) {
      const lock = this._readLock(dir);
      if (!lock) continue;
      if (lock.unreadable) {
        throw new Error(`Profile lock in "${dir}" is unreadable. Refusing to modify it.`);
      }
      const appAlive = this._isProcessAlive(lock.pid);
      const browserAlive = this._isProcessAlive(lock.browserPid);
      if (appAlive || browserAlive) {
        const owner = browserAlive && !appAlive ? `browser PID ${lock.browserPid}` : `PID ${lock.pid}`;
        throw new Error(
          `Profile is in use by session "${lock.sessionId || 'unknown'}" (${owner}). Stop it first.`
        );
      }
    }
  }

  _copyTree(src, dst) {
    const stats = { present: false, sizeBytes: 0, fileCount: 0, skippedSymlinks: 0 };
    if (!fs.existsSync(src)) return stats;

    const stat = fs.lstatSync(src);
    if (!stat.isDirectory()) {
      throw new Error(`Profile path is not a directory: ${src}`);
    }
    stats.present = true;
    fs.mkdirSync(dst, { recursive: false, mode: 0o700 });

    const walk = (from, to) => {
      for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const source = path.join(from, entry.name);
        const target = path.join(to, entry.name);
        if (entry.isSymbolicLink()) {
          stats.skippedSymlinks += 1;
          continue;
        }
        if (entry.isDirectory()) {
          fs.mkdirSync(target, { mode: 0o700 });
          walk(source, target);
        } else if (entry.isFile()) {
          copyFileResilient(source, target);
          fs.chmodSync(target, 0o600);
          stats.sizeBytes += fs.lstatSync(target).size;
          stats.fileCount += 1;
        }
      }
    };
    walk(src, dst);
    return stats;
  }

  _moveTree(src, dst) {
    if (!fs.existsSync(src)) return { present: false, sizeBytes: 0, fileCount: 0, skippedSymlinks: 0 };
    const measured = this._measureDir(src);
    try {
      withFsRetry(() => fs.renameSync(src, dst));
      return { present: true, ...measured };
    } catch (err) {
      if (!err || err.code !== 'EXDEV') throw err;
      const copied = this._copyTree(src, dst);
      fs.rmSync(src, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      return copied;
    }
  }

  _buildManifest(kind, session, externalStats, embeddedStats) {
    const totalSizeBytes = externalStats.sizeBytes + embeddedStats.sizeBytes;
    return {
      marker: BUNDLE_MARKER,
      manifestVersion: MANIFEST_VERSION,
      kind,
      createdAt: new Date().toISOString(),
      app: 'AK Internal',
      source: {
        sessionId: session.id || null,
        name: session.name || null,
        profileId: session.profileId || null,
        startUrl: session.startUrl || null,
        status: session.status || null,
      },
      contents: {
        external: { ...externalStats },
        embedded: { ...embeddedStats },
      },
      totalSizeBytes,
      notes: [
        'Proxy credentials, encrypted secrets, privacy policy and application settings are not included.',
        kind === 'archive'
          ? 'Archived by AK Internal. The bundled directories can be re-imported as a new session.'
          : 'Import creates a new session; the original session is not modified.',
      ],
    };
  }

  _writeManifest(bundleDir, manifest) {
    const target = path.join(bundleDir, MANIFEST_NAME);
    fs.writeFileSync(target, JSON.stringify(manifest, null, 2), { encoding: 'utf8', mode: 0o600 });
  }

  _readManifest(bundleDir) {
    const manifestPath = path.join(bundleDir, MANIFEST_NAME);
    let raw;
    try {
      const stat = fs.lstatSync(manifestPath);
      if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Manifest is not a regular file.');
      if (stat.size > MAX_MANIFEST_BYTES) throw new Error('Manifest is too large.');
      raw = fs.readFileSync(manifestPath, 'utf8');
    } catch (err) {
      throw new Error(`Not a valid AK profile bundle: ${String((err && err.message) || err)}`);
    }

    let manifest;
    try {
      manifest = JSON.parse(raw);
    } catch {
      throw new Error('Not a valid AK profile bundle: manifest is not valid JSON.');
    }
    if (manifest?.marker !== BUNDLE_MARKER) {
      throw new Error('Not a valid AK profile bundle: marker missing.');
    }
    if (manifest.manifestVersion !== MANIFEST_VERSION) {
      throw new Error(`Unsupported profile bundle version: ${manifest.manifestVersion}.`);
    }
    return manifest;
  }

  _uniqueDir(parent, baseName) {
    let candidate = path.join(parent, baseName);
    let counter = 2;
    while (fs.existsSync(candidate)) {
      candidate = path.join(parent, `${baseName}-${counter}`);
      counter += 1;
    }
    return candidate;
  }
}
