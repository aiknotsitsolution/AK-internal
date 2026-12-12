// SessionManager: Electron-independent orchestrator for isolated browser sessions.
// Coordinates persistent session metadata (SQLite repository or legacy store fallback),
// settings, persistent profiles, profile locking, proxy validation/secret lookup,
// and BrowserWorker lifecycle.

import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_MAX_CONCURRENT_SESSIONS,
  VERIFIED_MAX_CONCURRENT_SESSIONS,
} from '../../shared/constants/defaults.js';
import {
  normalizeProxyEndpoint,
  sanitizeProxyConfig,
  validateProxyConfig,
} from '../../shared/validation/proxy.js';
import {
  SESSION_STATUS,
  generateSessionId,
  validateSessionName,
  validateStartUrl,
} from '../../shared/validation/session.js';
import {
  validateEmbeddedBounds,
  validateEmbeddedTabId,
  validateEmbeddedUrl,
} from '../../shared/validation/embedded.js';
import { DEFAULT_SETTINGS, validateSettingsPatch } from '../../shared/validation/settings.js';
import { ProfileLockManager } from './profileLock.js';
import { SessionStore } from './sessionStore.js';
import { ProfileManager } from '../profile-manager/profileManager.js';
import { redactString } from '../logging/redact.js';

function createMemorySecretStore() {
  const map = new Map();
  return {
    saveSecret: (key, value) => map.set(key, value),
    loadSecret: (key) => map.get(key) || null,
    deleteSecret: (key) => map.delete(key),
  };
}

export class SessionManager {
  /**
   * @param {{
   *   profilesDir: string,
   *   embeddedProfilesDir?: string,
   *   sessionsFile?: string,
   *   sessionRepository?: object,
   *   settingsRepository?: object,
   *   createWorker: () => import('../browser-manager/browserWorker.js').BrowserWorker,
   *   createEmbeddedWorker?: () => object,
   *   secretStore?: { saveSecret: Function, loadSecret: Function, deleteSecret?: Function },
   *   lockManager?: ProfileLockManager,
   *   store?: SessionStore,
   *   logger?: { info: Function, warn: Function, error: Function },
   *   maxConcurrentSessions?: number,
   *   headless?: boolean
   * }} options
   */
  constructor(options) {
    if (!options || !options.profilesDir || !options.createWorker) {
      throw new Error('SessionManager requires profilesDir and createWorker.');
    }
    if (!options.sessionRepository && !options.store && !options.sessionsFile) {
      throw new Error('SessionManager requires sessionRepository or sessionsFile.');
    }

    this._profilesDir = options.profilesDir;
    this._embeddedProfilesDir =
      options.embeddedProfilesDir || path.join(path.dirname(options.profilesDir), 'embedded-profiles');
    this._createWorker = options.createWorker;
    this._createEmbeddedWorker = options.createEmbeddedWorker || null;
    this._proxyManager = options.proxyManager || null;
    this._privacyManager = options.privacyManager || null;
    this._secretStore = options.secretStore || createMemorySecretStore();
    this._lockManager = options.lockManager || new ProfileLockManager();
    this._profileManager =
      options.profileManager ||
      new ProfileManager({
        profilesDir: this._profilesDir,
        embeddedProfilesDir: this._embeddedProfilesDir,
        archiveDir:
          options.profileArchiveDir ||
          path.join(path.dirname(this._profilesDir), 'profile-archives'),
        logger: options.logger || null,
      });
    this._sessionRepository = options.sessionRepository || null;
    this._settingsRepository = options.settingsRepository || null;
    this._store =
      !this._sessionRepository && (options.store || options.sessionsFile)
        ? options.store || new SessionStore(options.sessionsFile)
        : null;
    this._logger = options.logger || null;

    const initialSettings = this._settingsRepository
      ? this._settingsRepository.getAll()
      : DEFAULT_SETTINGS;

    this._maxConcurrentSessions =
      options.maxConcurrentSessions ??
      initialSettings.maxConcurrentSessions ??
      DEFAULT_MAX_CONCURRENT_SESSIONS;
    this._defaultHeadless =
      options.headless !== undefined
        ? Boolean(options.headless)
        : Boolean(initialSettings.defaultHeadless);
    this._explicitHeadlessOverride = options.headless !== undefined;
    this._explicitConcurrencyOverride = options.maxConcurrentSessions !== undefined;

    this._sessions = new Map();
    this._activeWorkers = new Map();
    this._activeModes = new Map();
    this._activeLocks = new Map();
    // Per-session operation guard: set synchronously before any await so two
    // concurrent IPC calls cannot both pass the state checks in _prepareLaunch.
    this._transitions = new Map();
    // Unexpected exits that arrive while another lifecycle operation owns the
    // session. They are applied when that operation releases its guard so the
    // exit cannot interleave with the operation's own state writes.
    this._pendingExits = new Map();
    this._listeners = new Set();
    this._embeddedStateListeners = new Set();

    this._loadPersistedSessions();
  }

  _loadPersistedSessions() {
    if (this._sessionRepository) {
      try {
        const reconciled = this._sessionRepository.reconcileRuntimeStates();
        if (reconciled > 0) {
          this._logger?.warn('Reconciled stale runtime session states on startup', {
            count: reconciled,
          });
        }
        const records = this._sessionRepository.listAll();
        for (const record of records) {
          // reconcileRuntimeStates() turns sessions that were still active when
          // the app died into `error`. Keep that distinction: an unclean exit
          // must not look like a clean stop after restart.
          const endedUnexpectedly = record.status === SESSION_STATUS.ERROR;
          this._sessions.set(record.id, {
            ...record,
            status: endedUnexpectedly ? SESSION_STATUS.ERROR : SESSION_STATUS.STOPPED,
            pid: null,
            lastError: endedUnexpectedly
              ? 'The previous run ended unexpectedly before this session stopped.'
              : null,
          });
        }
      } catch (err) {
        this._logger?.error('Failed to load sessions from SQLite repository', {
          error: redactString(String((err && err.message) || err)),
        });
      }
      return;
    }

    let records = [];
    try {
      records = this._store.load();
    } catch (err) {
      this._logger?.error('Failed to load persisted sessions', {
        error: redactString(String((err && err.message) || err)),
      });
      return;
    }

    for (const record of records) {
      this._sessions.set(record.id, {
        ...record,
        status: SESSION_STATUS.STOPPED,
        pid: null,
        lastError: null,
      });
    }
  }

  /**
   * Subscribe to session state changes.
   * @param {(sessions: Array<object>) => void} listener
   * @returns {() => void}
   */
  onChange(listener) {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  /**
   * Subscribe to embedded browser navigation state updates.
   * @param {(state: object) => void} listener
   * @returns {() => void}
   */
  onEmbeddedStateChange(listener) {
    this._embeddedStateListeners.add(listener);
    return () => {
      this._embeddedStateListeners.delete(listener);
    };
  }

  _notifyEmbeddedState(state) {
    for (const listener of this._embeddedStateListeners) {
      try {
        listener(state);
      } catch {
        // Never let UI listener failures break embedded worker lifecycle.
      }
    }
  }

  _notifyChange() {
    const snapshot = this.listSessions();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch {
        // Never let UI listener failures break session lifecycle.
      }
    }
  }

  _persistJsonFallback() {
    if (this._store) {
      this._store.save(Array.from(this._sessions.values()));
    }
  }

  _persistStatus(session) {
    if (this._sessionRepository) {
      this._sessionRepository.updateStatus(session.id, {
        status: session.status,
        lastUsedAt: session.lastStartedAt || null,
        lastStoppedAt: session.lastStoppedAt || null,
      });
    } else {
      this._persistJsonFallback();
    }
  }

  /**
   * Retrieve current validated application settings.
   * @returns {object}
   */
  getSettings() {
    if (this._settingsRepository) {
      return this._settingsRepository.getAll();
    }
    return Object.freeze({
      ...DEFAULT_SETTINGS,
      maxConcurrentSessions: this._maxConcurrentSessions,
      defaultHeadless: this._defaultHeadless,
    });
  }

  /**
   * Validate and persist application settings, updating runtime guardrails immediately.
   * @param {object} patch
   * @returns {object}
   */
  updateSettings(patch) {
    const check = validateSettingsPatch(patch);
    if (!check.valid) {
      throw new Error(check.error);
    }

    const updated = this._settingsRepository
      ? this._settingsRepository.update(check.value)
      : Object.freeze({ ...this.getSettings(), ...check.value });

    this._applyLiveSettings(updated);

    this._logger?.info('Application settings updated', { keys: Object.keys(check.value) });
    return updated;
  }

  /**
   * Restore every setting to its default and apply live guardrails.
   * @returns {object}
   */
  resetSettings() {
    const defaults = this._settingsRepository
      ? this._settingsRepository.reset()
      : Object.freeze({ ...DEFAULT_SETTINGS });

    this._applyLiveSettings(defaults);

    this._logger?.info('Application settings reset to defaults');
    return defaults;
  }

  _applyLiveSettings(updated) {
    if (!this._explicitConcurrencyOverride) {
      this._maxConcurrentSessions = updated.maxConcurrentSessions;
    }
    if (!this._explicitHeadlessOverride) {
      this._defaultHeadless = Boolean(updated.defaultHeadless);
    }
  }

  /**
   * Return sanitized public session views (never includes proxy credentials).
   * @returns {Array<object>}
   */
  listSessions() {
    return Array.from(this._sessions.values()).map((session) => this._toPublicSession(session));
  }

  getSession(sessionId) {
    const session = this._sessions.get(sessionId);
    return session ? this._toPublicSession(session) : null;
  }

  _toPublicSession(session) {
    return Object.freeze({
      id: session.id,
      name: session.name,
      profileId: session.profileId,
      startUrl: session.startUrl,
      proxy: sanitizeProxyConfig(session.proxy),
      accountId: session.accountId || null,
      status: session.status,
      runtimeMode: this._activeModes.get(session.id) || null,
      pid: session.pid,
      lastError: session.lastError,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt || session.createdAt,
      lastStartedAt: session.lastStartedAt,
      lastUsedAt: session.lastUsedAt || session.lastStartedAt || null,
      lastStoppedAt: session.lastStoppedAt,
    });
  }

  /**
   * Create a new persistent browser session definition.
   * @param {{ name: string, startUrl?: string, proxy?: object }} input
   * @returns {object}
   */
  createSession(input) {
    const nameCheck = validateSessionName(input?.name);
    if (!nameCheck.valid) {
      throw new Error(nameCheck.error);
    }

    const effectiveStartUrl =
      input?.startUrl !== undefined ? input.startUrl : this.getSettings().defaultStartUrl;
    const urlCheck = validateStartUrl(effectiveStartUrl);
    if (!urlCheck.valid) {
      throw new Error(urlCheck.error);
    }

    const proxyCheck = validateProxyConfig(input?.proxy);
    if (!proxyCheck.valid) {
      throw new Error(proxyCheck.error);
    }

    const id = generateSessionId();
    const profileId = id;
    const profileDir = this._resolveProfileDir(profileId);
    // Track whether this call created the directory so rollback never removes a
    // pre-existing (possibly non-empty) profile that belongs to someone else.
    const profileDirExisted = fs.existsSync(profileDir);

    const validatedProxy = proxyCheck.value;
    // Anything after this point may persist credentials, an allocation, a
    // profile directory or a database row. If a later step throws, undo the
    // partial state so no orphan secret/allocation/profile survives.
    try {
      if (this._proxyManager && validatedProxy) {
        this._proxyManager.syncManualAllocationOnCreate(id, {
          proxy: validatedProxy,
          proxyType: input?.proxyType,
          policy: input?.proxyPolicy,
          sharedAllowed: input?.sharedAllowed,
        });
      } else if (validatedProxy && (validatedProxy.username || validatedProxy.password)) {
        this._secretStore.saveSecret(id, {
          username: validatedProxy.username,
          password: validatedProxy.password,
        });
      }

      fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });

      const now = new Date().toISOString();
      const baseRecord = {
        id,
        name: nameCheck.value,
        profileId,
        profileDir,
        startUrl: urlCheck.value,
        proxy: sanitizeProxyConfig(validatedProxy),
        status: SESSION_STATUS.STOPPED,
        createdAt: now,
        updatedAt: now,
        lastStartedAt: null,
        lastUsedAt: null,
        lastStoppedAt: null,
      };

      const persisted = this._sessionRepository
        ? this._sessionRepository.create(baseRecord)
        : baseRecord;

      const record = {
        ...persisted,
        pid: null,
        lastError: null,
      };

      this._sessions.set(id, record);
      if (!this._sessionRepository) {
        this._persistJsonFallback();
      }

      // Persist the operator's explicit direct-connectivity decision in the
      // privacy policy. This never implies network isolation; it only records
      // that direct routing was chosen rather than assumed.
      if (!validatedProxy && input?.directConnectivityAcknowledged === true) {
        this._privacyManager?.configurePrivacy(id, { directConnectivityAcknowledged: true });
      }

      this._logger?.info('Session created', {
        sessionId: id,
        hasProxy: Boolean(record.proxy),
        hasProxyAuth: Boolean(record.proxy?.hasAuth),
      });

      this._notifyChange();
      return this._toPublicSession(record);
    } catch (err) {
      this._sessions.delete(id);
      try {
        this._secretStore.deleteSecret?.(id);
      } catch {
        // Best-effort rollback; never mask the original failure.
      }
      try {
        this._proxyManager?.cleanupForDeletedSession?.(id);
      } catch {
        // Best-effort rollback.
      }
      try {
        this._sessionRepository?.deleteById?.(id);
      } catch {
        // Best-effort rollback; the row may not exist yet.
      }
      // Remove the empty profile directory created by this call. rmdirSync
      // refuses non-empty directories, so this can never delete browser data.
      if (!profileDirExisted) {
        try {
          fs.rmdirSync(profileDir);
        } catch (cleanupErr) {
          const code = cleanupErr && cleanupErr.code;
          if (code !== 'ENOENT' && code !== 'ENOTEMPTY') {
            this._logger?.warn('Failed to remove empty profile directory after failed create', {
              sessionId: id,
              error: redactString(String((cleanupErr && cleanupErr.message) || cleanupErr)),
            });
          }
        }
      }
      throw err;
    }
  }

  /**
   * Update metadata of a stopped or errored session.
   * @param {string} sessionId
   * @param {{ name?: string, startUrl?: string, proxy?: object | null }} patch
   * @returns {object}
   */
  updateSession(sessionId, patch) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    if (
      session.status === SESSION_STATUS.RUNNING ||
      session.status === SESSION_STATUS.STARTING ||
      session.status === SESSION_STATUS.STOPPING
    ) {
      throw new Error(`Cannot update active session "${session.name}" while it is ${session.status}.`);
    }

    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('Session update payload must be an object.');
    }

    const updates = {};
    if (patch.name !== undefined) {
      const nameCheck = validateSessionName(patch.name);
      if (!nameCheck.valid) throw new Error(nameCheck.error);
      updates.name = nameCheck.value;
    }

    if (patch.startUrl !== undefined) {
      const urlCheck = validateStartUrl(patch.startUrl);
      if (!urlCheck.valid) throw new Error(urlCheck.error);
      updates.startUrl = urlCheck.value;
    }

    if (patch.proxy !== undefined) {
      const proxyCheck = validateProxyConfig(patch.proxy);
      if (!proxyCheck.valid) throw new Error(proxyCheck.error);
      const validatedProxy = proxyCheck.value;
      if (validatedProxy && (validatedProxy.username || validatedProxy.password)) {
        this._secretStore.saveSecret(sessionId, {
          username: validatedProxy.username,
          password: validatedProxy.password,
        });
      } else {
        this._secretStore.deleteSecret?.(sessionId);
      }
      updates.proxy = sanitizeProxyConfig(validatedProxy);
    }

    const now = new Date().toISOString();
    if (this._sessionRepository) {
      const updatedRow = this._sessionRepository.updateMetadata(sessionId, updates);
      Object.assign(session, updatedRow);
    } else {
      Object.assign(session, updates, { updatedAt: now });
      this._persistJsonFallback();
    }

    this._logger?.info('Session metadata updated', { sessionId });
    this._notifyChange();
    return this._toPublicSession(session);
  }

  /**
   * Link a session to an account (metadata only; no credentials are involved).
   * @param {string} sessionId
   * @param {string} accountId
   */
  linkSessionToAccount(sessionId, accountId) {
    const id = typeof accountId === 'string' ? accountId.trim() : '';
    if (!id || id.length > 80) {
      throw new Error('A valid accountId is required.');
    }
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    const finishTransition = this._beginTransition(sessionId, 'link-account');
    try {
      if (this._sessionRepository?.linkAccount) {
        const updated = this._sessionRepository.linkAccount(sessionId, id);
        if (!updated) {
          throw new Error(`Session "${sessionId}" was not found in storage.`);
        }
      }
      session.accountId = id;
      if (!this._sessionRepository) this._persistJsonFallback();
      this._notifyChange();
      return this._toPublicSession(session);
    } finally {
      finishTransition();
    }
  }

  /**
   * Remove a session's account link.
   * @param {string} sessionId
   */
  unlinkSessionFromAccount(sessionId) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    const finishTransition = this._beginTransition(sessionId, 'unlink-account');
    try {
      if (this._sessionRepository?.unlinkAccount) {
        this._sessionRepository.unlinkAccount(sessionId);
      }
      session.accountId = null;
      if (!this._sessionRepository) this._persistJsonFallback();
      this._notifyChange();
      return this._toPublicSession(session);
    } finally {
      finishTransition();
    }
  }

  /**
   * List sessions linked to an account.
   * @param {string} accountId
   */
  listSessionsByAccount(accountId) {
    if (this._sessionRepository?.listByAccount) {
      return this._sessionRepository.listByAccount(accountId);
    }
    return Array.from(this._sessions.values())
      .filter((session) => session.accountId === accountId)
      .map((session) => this._toPublicSession(session));
  }

  /**
   * Remove every session link for an account (used before deleting it).
   * @param {string} accountId
   */
  clearAccountLinks(accountId) {
    let cleared = 0;
    if (this._sessionRepository?.clearAccountLinks) {
      cleared = this._sessionRepository.clearAccountLinks(accountId);
    }
    for (const session of this._sessions.values()) {
      if (session.accountId === accountId) session.accountId = null;
    }
    if (!this._sessionRepository) this._persistJsonFallback();
    if (cleared > 0) this._notifyChange();
    return cleared;
  }

  /**
   * Delete a stopped session's metadata. Browser profile directories are kept
   * unless `purgeProfile` is explicitly requested.
   * @param {string} sessionId
   * @param {{ purgeProfile?: boolean }} [options]
   * @returns {{ deleted: boolean, sessionId: string, profilePreserved: boolean, purgedDirs: string[] }}
   */
  deleteSession(sessionId, options = {}) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    const purgeProfile = options?.purgeProfile === true;
    const archiveProfile = options?.archiveProfile === true;
    const finishTransition = this._beginTransition(
      sessionId,
      purgeProfile || archiveProfile ? 'delete-purge' : 'delete'
    );
    try {
      if (
        session.status === SESSION_STATUS.RUNNING ||
        session.status === SESSION_STATUS.STARTING ||
        session.status === SESSION_STATUS.STOPPING ||
        this._activeWorkers.has(sessionId) ||
        this._activeLocks.has(sessionId)
      ) {
        throw new Error(
          `Cannot delete active session "${session.name}" while it is ${session.status}. Stop the session first.`
        );
      }

      // Purge/archive before metadata deletion: if the filesystem operation
      // fails, the session record still exists and the failure is visible.
      let purgedDirs = [];
      let archivedDirs = [];
      if (archiveProfile) {
        // Archive-before-purge: move the data into a restorable bundle instead
        // of permanently deleting it.
        const archived = this._profileManager.archiveProfile(session.profileId, {
          sessionId: session.id,
          name: session.name,
          status: session.status,
        });
        archivedDirs = [archived.archiveDir];
      } else if (purgeProfile) {
        purgedDirs = this._purgeProfileDirectories(session);
      }

      if (this._sessionRepository) {
        this._sessionRepository.deleteById(sessionId);
      }

      this._sessions.delete(sessionId);
      if (!this._sessionRepository) {
        this._persistJsonFallback();
      }

      try {
        this._secretStore.deleteSecret?.(sessionId);
      } catch (err) {
        this._logger?.warn('Failed to delete encrypted proxy secret during session deletion', {
          sessionId,
          error: redactString(String((err && err.message) || err)),
        });
      }

      this._proxyManager?.cleanupForDeletedSession(sessionId);
      this._privacyManager?.cleanupForDeletedSession(sessionId);

      this._logger?.info(
        archiveProfile
          ? 'Session metadata deleted and profile data archived'
          : purgeProfile
            ? 'Session metadata and profile data deleted'
            : 'Session metadata deleted (profile preserved)',
        { sessionId, profileId: session.profileId, purgedDirs: purgedDirs.length, archivedDirs: archivedDirs.length }
      );
      this._notifyChange();

      return {
        deleted: true,
        sessionId,
        profilePreserved: !purgeProfile || archiveProfile,
        purgedDirs,
        archivedDirs,
      };
    } finally {
      finishTransition();
    }
  }

  /**
   * Read-only profile inspector for one session.
   * @param {string} sessionId
   */
  inspectSessionProfile(sessionId) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }
    const inspection = this._profileManager.inspect(session.profileId);
    return Object.freeze({
      sessionId,
      name: session.name,
      status: session.status,
      ...inspection,
    });
  }

  /**
   * Aggregate profile storage for every configured session plus archives.
   */
  getProfileStorageSummary() {
    return this._profileManager.storageSummary(Array.from(this._sessions.values()));
  }

  /**
   * Export a stopped session's profiles into a manifest + data bundle.
   * @param {string} sessionId
   * @param {string} targetRoot
   */
  exportSessionProfile(sessionId, targetRoot) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    const finishTransition = this._beginTransition(sessionId, 'profile-export');
    try {
      this._assertProfileInactive(session, 'exporting its profile');
      return this._profileManager.exportProfile(this._toPublicSession(session), targetRoot);
    } finally {
      finishTransition();
    }
  }

  /**
   * Import a profile bundle into a new session. Proxy, secrets and privacy
   * policy are intentionally not imported.
   * @param {string} bundleDir
   */
  async importSessionProfile(bundleDir) {
    return this._profileManager.importProfile(bundleDir, {
      createSession: (input) => this.createSession(input),
      deleteSession: (sessionId, options) => this.deleteSession(sessionId, options),
    });
  }

  /**
   * Preview which stopped sessions are older than the retention age.
   * @param {{ olderThanDays: number }} options
   */
  previewProfileRetention({ olderThanDays } = {}) {
    return this._profileManager.retentionCandidates(
      Array.from(this._sessions.values()),
      { olderThanDays }
    );
  }

  /**
   * Archive or permanently delete profile data for sessions older than the
   * retention age. Requires explicit confirmation. Session metadata is kept.
   * @param {{ olderThanDays: number, mode?: 'archive'|'delete', confirm?: boolean }} options
   */
  async applyProfileRetention({ olderThanDays, mode = 'archive', confirm = false } = {}) {
    if (confirm !== true) {
      throw new Error('Retention requires explicit confirmation.');
    }

    const candidates = this._profileManager.retentionCandidates(
      Array.from(this._sessions.values()),
      { olderThanDays }
    );
    const results = [];

    for (const candidate of candidates) {
      const session = this._sessions.get(candidate.sessionId);
      if (!session) continue;

      let finishTransition;
      try {
        finishTransition = this._beginTransition(session.id, 'profile-retention');
      } catch (err) {
        results.push({
          ...candidate,
          ok: false,
          action: 'skipped',
          error: redactString(String((err && err.message) || err)),
        });
        continue;
      }

      try {
        // Re-check under the guard: a start may have won since the preview.
        this._assertProfileInactive(session, 'applying retention to its profile');
        const applied = this._profileManager.applyRetention([session], {
          olderThanDays,
          mode,
          confirm: true,
        });
        results.push(...applied.results);
      } catch (err) {
        results.push({
          ...candidate,
          ok: false,
          action: 'failed',
          error: redactString(String((err && err.message) || err)),
        });
      } finally {
        finishTransition();
      }
    }

    return { olderThanDays, mode, candidateCount: candidates.length, results };
  }

  _assertProfileInactive(session, action) {
    if (
      session.status === SESSION_STATUS.RUNNING ||
      session.status === SESSION_STATUS.STARTING ||
      session.status === SESSION_STATUS.STOPPING ||
      this._hasActiveRuntime(session.id)
    ) {
      throw new Error(`Stop session "${session.name}" before ${action}.`);
    }
  }

  /**
   * Remove this session's external and embedded profile directories.
   * Refuses paths outside the managed roots and profiles owned by a live browser.
   * @param {object} session
   * @returns {string[]} directories actually removed
   */
  _purgeProfileDirectories(session) {
    const targets = [
      this._resolveProfileDir(session.profileId),
      this._resolveEmbeddedProfileDir(session.profileId),
    ];
    const roots = [path.resolve(this._profilesDir), path.resolve(this._embeddedProfilesDir)];
    const purged = [];

    for (const target of targets) {
      const resolved = path.resolve(target);
      const inManagedRoot = roots.some((root) => path.dirname(resolved) === root);
      if (!inManagedRoot || path.basename(resolved) !== path.basename(String(session.profileId))) {
        throw new Error(
          'Refusing to purge a profile path outside the managed profile directories.'
        );
      }
      if (!fs.existsSync(resolved)) continue;

      // Throws if another live process still owns this profile.
      const probe = this._lockManager.acquire(resolved, session.id);
      probe.release();

      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      purged.push(resolved);
    }

    return purged;
  }

  /**
   * Launch an existing stopped or errored session in a visible external browser window.
   * @param {string} sessionId
   * @param {{ headless?: boolean }} [options]
   * @returns {Promise<object>}
   */
  async startSession(sessionId, options = {}) {
    const finishTransition = this._beginTransition(sessionId, 'start');
    try {
      const { session, profileDir, launchProxy, proxyPolicy, privacyOptions, lockHandle } =
        await this._prepareLaunch(sessionId, (s) => this._resolveProfileDir(s.profileId), options);

      const headless = options.headless !== undefined ? Boolean(options.headless) : this._defaultHeadless;
      return await this._executeLaunch({
        session,
        mode: 'external',
        worker: this._createWorker(),
        lockHandle,
        launchOptions: {
          sessionId: session.id,
          profileDir,
          proxy: launchProxy,
          proxyPolicy,
          privacyOptions,
          startUrl: session.startUrl,
          headless,
        },
      });
    } finally {
      finishTransition();
    }
  }

  /**
   * Launch an existing stopped or errored session inside the Embedded Browser POC view.
   * Uses a separate physical profile directory from Playwright Chromium.
   * @param {string} sessionId
   * @param {{ startUrl?: string, bounds?: { x: number, y: number, width: number, height: number } }} [options]
   * @returns {Promise<object>}
   */
  async startEmbeddedSession(sessionId, options = {}) {
    if (!this._createEmbeddedWorker) {
      throw new Error('Embedded browser worker factory is not configured.');
    }

    const finishTransition = this._beginTransition(sessionId, 'start-embedded');
    try {
      let startUrl =
        options.startUrl !== undefined ? options.startUrl : this._sessions.get(sessionId)?.startUrl;
      if (startUrl && startUrl !== 'about:blank') {
        const check = validateEmbeddedUrl(startUrl);
        if (!check.valid) throw new Error(check.error);
        startUrl = check.value;
      }

      let bounds = null;
      if (options.bounds !== undefined && options.bounds !== null) {
        const boundsCheck = validateEmbeddedBounds(options.bounds);
        if (!boundsCheck.valid) throw new Error(boundsCheck.error);
        bounds = boundsCheck.value;
      }

      const { session, profileDir, launchProxy, proxyPolicy, privacyOptions, lockHandle } =
        await this._prepareLaunch(sessionId, (s) => this._resolveEmbeddedProfileDir(s.profileId), options);

      const worker = this._createEmbeddedWorker();
      const unsubscribeState =
        typeof worker.onStateChange === 'function'
          ? worker.onStateChange((navState) => this._notifyEmbeddedState(navState))
          : () => {};

      try {
        const publicSession = await this._executeLaunch({
          session,
          mode: 'embedded',
          worker,
          lockHandle,
          launchOptions: {
            sessionId: session.id,
            profileDir,
            proxy: launchProxy,
            proxyPolicy,
            privacyOptions,
            startUrl: startUrl || 'about:blank',
            bounds,
          },
          onCleanup: unsubscribeState,
        });
        if (typeof worker.getNavigationState === 'function') {
          this._notifyEmbeddedState(worker.getNavigationState());
        }
        return publicSession;
      } catch (err) {
        unsubscribeState();
        throw err;
      }
    } finally {
      finishTransition();
    }
  }

  _requireEmbeddedWorker(sessionId) {
    const worker = this._activeWorkers.get(sessionId);
    const mode = this._activeModes.get(sessionId);
    if (!worker || mode !== 'embedded') {
      throw new Error('Embedded browser is not running for this session.');
    }
    return worker;
  }

  async navigateEmbedded(sessionId, url) {
    const worker = this._requireEmbeddedWorker(sessionId);
    const check = validateEmbeddedUrl(url);
    if (!check.valid) throw new Error(check.error);
    return worker.navigate(check.value);
  }

  embeddedGoBack(sessionId) {
    return this._requireEmbeddedWorker(sessionId).goBack();
  }

  embeddedGoForward(sessionId) {
    return this._requireEmbeddedWorker(sessionId).goForward();
  }

  embeddedReload(sessionId) {
    return this._requireEmbeddedWorker(sessionId).reload();
  }

  setEmbeddedBounds(sessionId, bounds) {
    const worker = this._requireEmbeddedWorker(sessionId);
    const check = validateEmbeddedBounds(bounds);
    if (!check.valid) throw new Error(check.error);
    worker.setBounds(check.value);
  }

  setEmbeddedVisible(sessionId, visible) {
    const worker = this._activeWorkers.get(sessionId);
    if (worker && this._activeModes.get(sessionId) === 'embedded') {
      worker.setVisible(Boolean(visible));
    }
  }

  getEmbeddedState(sessionId) {
    const worker = this._activeWorkers.get(sessionId);
    if (!worker || this._activeModes.get(sessionId) !== 'embedded') {
      return null;
    }
    return worker.getNavigationState();
  }

  /**
   * Open an additional tab in a running embedded session.
   * @param {string} sessionId
   * @param {string} [url]
   */
  openEmbeddedTab(sessionId, url) {
    const worker = this._requireEmbeddedWorker(sessionId);
    return worker.openTab(url);
  }

  /**
   * Activate a tab in a running embedded session.
   * @param {string} sessionId
   * @param {string} tabId
   */
  selectEmbeddedTab(sessionId, tabId) {
    const worker = this._requireEmbeddedWorker(sessionId);
    const check = validateEmbeddedTabId(tabId);
    if (!check.valid) throw new Error(check.error);
    return worker.selectTab(check.value);
  }

  /**
   * Close a tab in a running embedded session (never the last one).
   * @param {string} sessionId
   * @param {string} tabId
   */
  closeEmbeddedTab(sessionId, tabId) {
    const worker = this._requireEmbeddedWorker(sessionId);
    const check = validateEmbeddedTabId(tabId);
    if (!check.valid) throw new Error(check.error);
    return worker.closeTab(check.value);
  }

  async _prepareLaunch(sessionId, resolveDir, options = {}) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    // A previous stop/launch may have failed with its runtime retained on
    // purpose (unconfirmed process termination). Never open the same session
    if (
      session.status === SESSION_STATUS.RUNNING ||
      session.status === SESSION_STATUS.STARTING ||
      session.status === SESSION_STATUS.STOPPING
    ) {
      throw new Error(`Session "${session.name}" is already ${session.status}.`);
    }

    // A previous stop/launch may have failed with its runtime retained on
    // purpose (unconfirmed process termination). Never open the same session
    // again until that runtime is confirmed gone.
    if (this._hasActiveRuntime(sessionId)) {
      throw new Error(
        `Session "${session.name}" still has a browser runtime that was not cleaned up. Retry stop before starting again.`
      );
    }

    // Prevent simultaneous use of the same profile across sessions.
    for (const [otherId, active] of this._sessions.entries()) {
      if (
        otherId !== sessionId &&
        active.profileId === session.profileId &&
        (active.status === SESSION_STATUS.RUNNING || active.status === SESSION_STATUS.STARTING)
      ) {
        throw new Error(`Profile "${session.profileId}" is already in use by session "${active.name}".`);
      }
    }

    const activeCount = Array.from(this._sessions.values()).filter(
      (s) => s.status === SESSION_STATUS.RUNNING || s.status === SESSION_STATUS.STARTING
    ).length;
    if (activeCount >= this._maxConcurrentSessions) {
      throw new Error(
        `Maximum concurrent sessions limit (${this._maxConcurrentSessions}) reached. Stop another session first.`
      );
    }

    // The configured guardrail is not a measured capacity. Warn when a start
    // would exceed the highest count actually verified on the development
    // host, so an operator is not silently told 5 sessions are supported.
    if (activeCount + 1 > VERIFIED_MAX_CONCURRENT_SESSIONS) {
      this._logger?.warn('Starting a session above verified capacity', {
        activeAfterStart: activeCount + 1,
        verifiedCapacity: VERIFIED_MAX_CONCURRENT_SESSIONS,
        configuredLimit: this._maxConcurrentSessions,
      });
    }

    this._assertDirectConnectivityDecision(sessionId, options);

    const profileDir = resolveDir(session);

    let launchProxy = null;
    let proxyPolicy = null;

    if (this._proxyManager && this._proxyManager.getBinding(session.id)) {
      try {
        const prepared = await this._proxyManager.prepareForLaunch(session.id);
        launchProxy = prepared.proxy;
        proxyPolicy = prepared.policy;
      } catch (err) {
        const msg = redactString(String((err && err.message) || err));
        session.status = SESSION_STATUS.ERROR;
        session.lastError = msg;
        this._persistStatus(session);
        this._notifyChange();
        throw new Error(msg);
      }
    } else if (session.proxy && session.proxy.server) {
      const creds = session.proxy.hasAuth ? this._secretStore.loadSecret(session.id) : null;
      if (session.proxy.hasAuth && (!creds || (!creds.username && !creds.password))) {
        const msg = 'Proxy credentials for this session are unavailable. Re-create or update credentials before starting.';
        session.status = SESSION_STATUS.ERROR;
        session.lastError = msg;
        this._persistStatus(session);
        this._notifyChange();
        throw new Error(msg);
      }

      const proxyCheck = validateProxyConfig({
        server: session.proxy.server,
        bypass: session.proxy.bypass,
        username: creds?.username || '',
        password: creds?.password || '',
      });
      if (!proxyCheck.valid) {
        session.status = SESSION_STATUS.ERROR;
        session.lastError = proxyCheck.error;
        this._persistStatus(session);
        this._notifyChange();
        throw new Error(proxyCheck.error);
      }
      launchProxy = proxyCheck.value;
    }

    let lockHandle;
    try {
      lockHandle = this._lockManager.acquire(profileDir, session.id);
    } catch (err) {
      if (launchProxy) {
        await this._proxyManager?.releaseRuntimeRoute?.(session.id).catch(() => {});
      }
      const msg = redactString(String((err && err.message) || err));
      session.status = SESSION_STATUS.ERROR;
      session.lastError = msg;
      this._persistStatus(session);
      this._notifyChange();
      throw new Error(msg);
    }

    const privacyOptions = this._privacyManager ? this._privacyManager.getLaunchOptions(session.id) : null;

    return { session, profileDir, launchProxy, proxyPolicy, privacyOptions, lockHandle };
  }

  async _executeLaunch({ session, mode, worker, lockHandle, launchOptions, onCleanup }) {
    session.status = SESSION_STATUS.STARTING;
    session.lastError = null;
    this._activeLocks.set(session.id, lockHandle);
    this._activeWorkers.set(session.id, worker);
    this._activeModes.set(session.id, mode);
    this._persistStatus(session);
    this._notifyChange();

    const unsubscribeExit = worker.onUnexpectedExit(({ reason }) => {
      onCleanup?.();
      this._handleUnexpectedExit(session.id, reason);
    });

    try {
      const { pid, startedAt } = await worker.launch(launchOptions);

      if (!this._activeWorkers.has(session.id)) {
        unsubscribeExit();
        onCleanup?.();
        return this._toPublicSession(session);
      }

      // Record the browser PID in the lock so a crash of the app cannot make a
      // surviving browser look like a stale lock on the next start.
      if (pid && typeof lockHandle?.setBrowserPid === 'function') {
        lockHandle.setBrowserPid(pid);
      }

      session.status = SESSION_STATUS.RUNNING;
      session.pid = pid;
      session.lastStartedAt = startedAt;
      session.lastUsedAt = startedAt;
      session.updatedAt = startedAt;
      session.lastError = null;
      this._persistStatus(session);
      this._notifyChange();

      if (this._proxyManager && launchOptions.proxy) {
        this._proxyManager.startMonitoring(session.id);
      }

      return this._toPublicSession(session);
    } catch (err) {
      unsubscribeExit();
      try {
        onCleanup?.();
      } catch {
        // Cleanup callbacks must never mask the launch error.
      }

      const safeMsg = redactString(String((err && err.message) || err));

      // A launch can fail after the browser process or embedded view already
      // exists. Close the partial worker before releasing anything.
      let cleanupError = null;
      if (typeof worker.close === 'function') {
        try {
          await worker.close({ force: true });
        } catch (closeErr) {
          cleanupError = redactString(String((closeErr && closeErr.message) || closeErr));
        }
      }

      if (cleanupError) {
        // Keep the worker, mode and lock tracked: releasing them here could let
        // a second worker open the same profile while the first may still live.
        session.status = SESSION_STATUS.ERROR;
        session.lastError = safeMsg;
        session.lastCleanupError = cleanupError;
        this._logger?.error('Browser launch failed and cleanup could not be confirmed', {
          sessionId: session.id,
          launchError: safeMsg,
          cleanupError,
        });
        this._persistStatus(session);
        this._notifyChange();
        throw new Error(safeMsg);
      }

      this._activeWorkers.delete(session.id);
      this._activeModes.delete(session.id);
      this._releaseLock(session.id);
      await this._proxyManager?.releaseRuntimeRoute?.(session.id).catch(() => {});
      session.status = SESSION_STATUS.ERROR;
      session.pid = null;
      session.lastError = safeMsg;
      session.lastCleanupError = null;
      this._persistStatus(session);
      this._notifyChange();
      throw new Error(safeMsg);
    }
  }

  /**
   * Stop a running session cleanly and release its profile lock.
   * @param {string} sessionId
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<object>}
   */
  async stopSession(sessionId, options = {}) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    const finishTransition = this._beginTransition(sessionId, 'stop');
    try {
      const worker = this._activeWorkers.get(sessionId);
      if (!worker) {
        this._activeModes.delete(sessionId);
        this._releaseLock(sessionId);
        await this._proxyManager?.releaseRuntimeRoute?.(sessionId).catch(() => {});
        session.status = SESSION_STATUS.STOPPED;
        session.pid = null;
        this._persistStatus(session);
        this._notifyChange();
        return this._toPublicSession(session);
      }

      if (session.status !== SESSION_STATUS.STOPPING) {
        session.status = SESSION_STATUS.STOPPING;
        this._persistStatus(session);
        this._notifyChange();
      }

      try {
        await worker.close({ force: Boolean(options.force) });
      } catch (err) {
        // The browser may still be alive. Keep the worker, mode and profile
        // lock so nothing else can open the same profile, and expose a
        // recoverable error state. A later stop retries the close.
        const msg = redactString(String((err && err.message) || err));
        session.status = SESSION_STATUS.ERROR;
        session.lastError = msg;
        this._persistStatus(session);
        this._notifyChange();
        this._logger?.warn('Session stop did not complete; runtime retained', {
          sessionId,
          error: msg,
        });
        throw new Error(msg);
      }

      this._proxyManager?.stopMonitoring(sessionId);
      await this._proxyManager?.releaseRuntimeRoute?.(sessionId).catch(() => {});
      this._activeWorkers.delete(sessionId);
      this._activeModes.delete(sessionId);
      this._releaseLock(sessionId);
      const stoppedAt = new Date().toISOString();
      session.status = SESSION_STATUS.STOPPED;
      session.pid = null;
      session.lastStoppedAt = stoppedAt;
      session.updatedAt = stoppedAt;
      this._persistStatus(session);
      this._notifyChange();

      this._logger?.info('Session stopped', { sessionId });
      return this._toPublicSession(session);
    } finally {
      finishTransition();
    }
  }

  /**
   * Configure or replace proxy allocation for a stopped session.
   */
  async configureSessionProxy(sessionId, payload) {
    if (!this._proxyManager) {
      throw new Error('Proxy manager is not configured.');
    }
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }
    if (
      session.status === SESSION_STATUS.RUNNING ||
      session.status === SESSION_STATUS.STARTING ||
      session.status === SESSION_STATUS.STOPPING
    ) {
      throw new Error(`Stop session "${session.name}" before changing its proxy configuration.`);
    }

    const binding = await this._proxyManager.configureSessionProxy(sessionId, payload);
    const sanitized = sanitizeProxyConfig({ server: binding.server, hasAuth: binding.hasAuth, bypass: binding.bypass });
    if (this._sessionRepository) {
      const updated = this._sessionRepository.updateMetadata(sessionId, { proxy: sanitized });
      Object.assign(session, updated);
    } else {
      session.proxy = sanitized;
      this._persistJsonFallback();
    }
    this._notifyChange();
    return binding;
  }

  /**
   * Disconnect and release proxy allocation for a stopped session.
   */
  async disconnectSessionProxy(sessionId) {
    if (!this._proxyManager) {
      throw new Error('Proxy manager is not configured.');
    }
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }
    if (
      session.status === SESSION_STATUS.RUNNING ||
      session.status === SESSION_STATUS.STARTING ||
      session.status === SESSION_STATUS.STOPPING
    ) {
      throw new Error(`Stop session "${session.name}" before disconnecting its proxy.`);
    }

    const res = await this._proxyManager.disconnectSessionProxy(sessionId);
    if (this._sessionRepository) {
      const updated = this._sessionRepository.updateMetadata(sessionId, { proxy: null });
      Object.assign(session, updated);
    } else {
      session.proxy = null;
      this._persistJsonFallback();
    }
    this._notifyChange();
    return res;
  }

  /**
   * Assign a saved proxy library entry to one or more stopped sessions.
   * Assigning one endpoint to several sessions requires explicit sharing.
   * @param {string} libraryId
   * @param {string[]} sessionIds
   * @param {{ sharedAllowed?: boolean, policy?: object }} [options]
   */
  async assignProxyLibraryToSessions(libraryId, sessionIds, options = {}) {
    if (!this._proxyManager) {
      throw new Error('Proxy manager is not configured.');
    }
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) {
      throw new Error('Select at least one session for bulk assignment.');
    }
    const unique = [
      ...new Set(sessionIds.map((id) => (typeof id === 'string' ? id.trim() : ''))),
    ];
    if (unique.some((id) => !id)) {
      throw new Error('A valid sessionId is required.');
    }
    if (unique.length > 50) {
      throw new Error('Bulk assignment is limited to 50 sessions.');
    }

    const sharedAllowed = Boolean(options.sharedAllowed);
    const resolved = this._proxyManager.resolveProxyLibraryEntry(libraryId);

    // Validate every target before touching any of them.
    for (const id of unique) {
      const session = this._sessions.get(id);
      if (!session) {
        throw new Error(`Session "${id}" was not found.`);
      }
      if (
        session.status === SESSION_STATUS.RUNNING ||
        session.status === SESSION_STATUS.STARTING ||
        session.status === SESSION_STATUS.STOPPING
      ) {
        throw new Error(`Stop session "${session.name}" before assigning a proxy.`);
      }
    }

    if (unique.length > 1 && !sharedAllowed) {
      throw new Error(
        'The same proxy endpoint can only be assigned to multiple sessions with explicit sharing enabled.'
      );
    }

    const targets = new Set(unique);
    const serverKey = normalizeProxyEndpoint(resolved.entry.server);
    const outsideConflicts = this._proxyManager
      .listBindings()
      .filter(
        (binding) =>
          !targets.has(binding.sessionId) &&
          normalizeProxyEndpoint(binding.server) === serverKey
      );
    if (
      outsideConflicts.length > 0 &&
      (!sharedAllowed || outsideConflicts.some((conflict) => !conflict.sharedAllowed))
    ) {
      throw new Error(
        `Proxy endpoint "${resolved.entry.server}" is already assigned to another session. Enable explicit sharing or choose a separate proxy.`
      );
    }

    const results = [];
    for (const id of unique) {
      try {
        const binding = await this.configureSessionProxy(id, {
          proxy: resolved.proxy,
          proxyType: resolved.entry.proxyType,
          sharedAllowed,
          policy: options.policy,
        });
        results.push({ sessionId: id, ok: true, binding });
      } catch (err) {
        results.push({
          sessionId: id,
          ok: false,
          error: redactString(String((err && err.message) || err)),
        });
      }
    }

    const failed = results.filter((result) => !result.ok);
    if (failed.length > 0) {
      const error = new Error(
        `Assigned ${results.length - failed.length} of ${results.length}. Failed: ${failed
          .map((failure) => `${failure.sessionId}: ${failure.error}`)
          .join(' | ')}`
      );
      error.results = results;
      throw error;
    }

    return { libraryId, assigned: results };
  }

  /**
   * Resolve a running session's worker and runtime mode for the automation
   * engine. Main-process only; never exposed over IPC.
   * @param {string} sessionId
   */
  getAutomationTarget(sessionId) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }
    if (session.status !== SESSION_STATUS.RUNNING) {
      throw new Error(`Session "${session.name}" is not running.`);
    }
    const worker = this._activeWorkers.get(sessionId);
    const mode = this._activeModes.get(sessionId);
    if (!worker || !mode) {
      throw new Error(`Session "${session.name}" has no active browser runtime.`);
    }
    return { session: this._toPublicSession(session), mode, worker };
  }

  async verifySessionEgress(sessionId) {
    if (!this._proxyManager) throw new Error('Proxy manager is not configured.');
    const session = this._sessions.get(sessionId);
    if (!session) throw new Error(`Session "${sessionId}" was not found.`);

    const res = await this._proxyManager.verifySessionEgress(sessionId);
    const binding = this._proxyManager.getBinding(sessionId);
    const worker = this._activeWorkers.get(sessionId);
    if (worker && binding?.policy?.proxyRequired && !binding?.policy?.allowDirectFallback) {
      if (
        res.status === 'proxy_unavailable' ||
        res.errorCategory === 'auth_failed' ||
        res.errorCategory === 'proxy_unreachable'
      ) {
        this.handleProxyUnavailable(sessionId, res.error || 'Mandatory proxy became unavailable.');
      } else if (res.status === 'verified' && typeof worker.clearProxyBlocked === 'function') {
        worker.clearProxyBlocked();
      }
    }
    return res;
  }

  async runSessionLeakTest(sessionId) {
    if (!this._proxyManager) throw new Error('Proxy manager is not configured.');
    const session = this._sessions.get(sessionId);
    if (!session) throw new Error(`Session "${sessionId}" was not found.`);

    const worker = this._activeWorkers.get(sessionId);
    const health = typeof worker?.getHealth === 'function' ? worker.getHealth() : null;
    return this._proxyManager.runSessionLeakTest(sessionId, {
      runtimeMode: this._activeModes.get(sessionId) || null,
      webRtcPolicy: health?.webRtcPolicy || 'disable_non_proxied_udp',
    });
  }

  async rotateSessionProxy(sessionId, options = {}) {
    if (!this._proxyManager) throw new Error('Proxy manager is not configured.');
    const session = this._sessions.get(sessionId);
    if (!session) throw new Error(`Session "${sessionId}" was not found.`);

    const finishTransition = this._beginTransition(sessionId, 'rotate');
    try {
      if (
        session.status === SESSION_STATUS.STARTING ||
        session.status === SESSION_STATUS.STOPPING
      ) {
        throw new Error(
          `Cannot rotate the proxy while session "${session.name}" is ${session.status}. Wait for it to finish.`
        );
      }

      const worker = this._activeWorkers.get(sessionId);
      if (worker && session.status !== SESSION_STATUS.RUNNING) {
        throw new Error(
          `Cannot rotate the proxy while session "${session.name}" has an unresolved browser runtime. Retry stop first.`
        );
      }
      const isLive = Boolean(worker);
      const canRotateLive =
        !isLive ||
        (typeof worker.getCapabilities === 'function' &&
          worker.getCapabilities()?.liveProxyRotation === true);

      // Persisting a rotated binding that the running browser will not use would
      // make the stored route disagree with the observed route. Refuse instead.
      if (!canRotateLive) {
        return {
          rotated: false,
          supported: false,
          reason:
            'Stop the session before rotating its proxy. The running browser keeps its current route until restarted.',
        };
      }

      const result = await this._proxyManager.rotateSessionProxy(sessionId, {
        ...options,
        // Verification must run after the live browser is switched to the new
        // route, otherwise it would measure the old one.
        skipVerification: isLive ? true : options.skipVerification,
      });

      if (result.rotated) {
        const binding = this._proxyManager.getBinding(sessionId);

        // Apply the new route to the live browser first.
        if (isLive && binding && binding.providerId !== 'tor' && typeof worker.applyProxy === 'function') {
          const creds = binding.hasAuth ? this._secretStore.loadSecret(sessionId) : null;
          await worker.applyProxy(
            {
              server: binding.server,
              bypass: binding.bypass,
              username: creds?.username || '',
              password: creds?.password || '',
            },
            binding.policy
          );
        }

        // Close pooled sockets so requests cannot keep using the previous route.
        if (isLive && typeof worker.closeAllConnections === 'function') {
          await worker.closeAllConnections();
        }

        const sanitized = binding
          ? sanitizeProxyConfig({ server: binding.server, hasAuth: binding.hasAuth, bypass: binding.bypass })
          : null;
        if (this._sessionRepository) {
          const updated = this._sessionRepository.updateMetadata(sessionId, { proxy: sanitized });
          Object.assign(session, updated);
        } else {
          session.proxy = sanitized;
          this._persistJsonFallback();
        }

        // Only now verify: on success the worker is unblocked, on failure the
        // fail-closed block is applied. Verification never precedes the switch.
        if (isLive && binding) {
          const verification = await this.verifySessionEgress(sessionId);
          if (verification?.status === 'verified' && typeof worker.clearProxyBlocked === 'function') {
            worker.clearProxyBlocked();
          }
        }

        this._notifyChange();
      }
      return result;
    } finally {
      finishTransition();
    }
  }

  configureSessionPrivacy(sessionId, policyPatch = {}) {
    if (!this._privacyManager) {
      throw new Error('Privacy manager is not configured.');
    }
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }
    if (
      session.status === SESSION_STATUS.RUNNING ||
      session.status === SESSION_STATUS.STARTING ||
      session.status === SESSION_STATUS.STOPPING
    ) {
      throw new Error(`Stop session "${session.name}" before changing its privacy policy.`);
    }
    return this._privacyManager.configurePrivacy(sessionId, policyPatch);
  }

  runSessionPrivacyAudit(sessionId) {
    if (!this._privacyManager) {
      throw new Error('Privacy manager is not configured.');
    }
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }
    const worker = this._activeWorkers.get(sessionId);
    const runtimeHealth = typeof worker?.getHealth === 'function' ? worker.getHealth() : null;
    const proxyBinding = this._proxyManager ? this._proxyManager.getBinding(sessionId) : null;
    const egressComparison = this._proxyManager ? this._proxyManager.compareSessionEgress() : null;

    return this._privacyManager.runAudit({
      session,
      allSessions: Array.from(this._sessions.values()),
      runtimeMode: this._activeModes.get(sessionId) || null,
      runtimeHealth,
      proxyBinding,
      egressComparison,
    });
  }

  /**
   * Sanitized live health snapshot of a session's browser runtime.
   * Returns null when the session has no active worker.
   * @param {string} sessionId
   */
  getRuntimeHealth(sessionId) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }
    const worker = this._activeWorkers.get(sessionId);
    if (!worker || typeof worker.getHealth !== 'function') {
      return null;
    }

    const health = worker.getHealth() || {};
    return Object.freeze({
      sessionId,
      mode: this._activeModes.get(sessionId) || null,
      running: Boolean(health.running),
      pid: health.pid ?? null,
      webRtcPolicy: health.webRtcPolicy || null,
      proxyBlockedReason: health.proxyBlockedReason || null,
      lastError: health.lastError || null,
      launchedAt: health.launchedAt || null,
      permissionPromptAutoDeny: health.permissionPromptAutoDeny ?? null,
      restrictDownloads: health.restrictDownloads ?? null,
      downloads: health.downloads ? { ...health.downloads } : null,
      tabCount: Number.isInteger(health.tabCount) ? health.tabCount : null,
      activeTabId: health.activeTabId || null,
    });
  }

  handleProxyUnavailable(sessionId, reason) {
    const session = this._sessions.get(sessionId);
    const worker = this._activeWorkers.get(sessionId);
    if (worker && typeof worker.setProxyBlocked === 'function') {
      worker.setProxyBlocked(reason);
    }
    if (session) {
      session.lastError = redactString(String(reason || 'Mandatory proxy became unavailable.'));
      this._notifyChange();
    }
  }

  /**
   * Close all active browser workers cleanly on application shutdown.
   * @returns {Promise<void>}
   */
  async shutdownAll() {
    this._proxyManager?.stopAllMonitoring();
    const activeIds = Array.from(this._activeWorkers.keys());
    if (activeIds.length > 0) {
      await Promise.allSettled(
        activeIds.map((sessionId) => this.stopSession(sessionId, { force: true }))
      );
    }
    await this._proxyManager?.shutdown?.();
  }

  _handleUnexpectedExit(sessionId, reason) {
    if (!this._sessions.has(sessionId)) return;

    // Serialize with lifecycle operations. If a start/stop/delete/rotate is in
    // flight, remember the exit and apply it when that operation releases the
    // guard. This stops the exit handler from writing state between the
    // operation's checks and its final write.
    if (this._transitions.has(sessionId)) {
      this._pendingExits.set(sessionId, reason ?? null);
      return;
    }

    this._applyUnexpectedExit(sessionId, reason);
  }

  _flushPendingExit(sessionId) {
    if (!this._pendingExits.has(sessionId)) return;
    const reason = this._pendingExits.get(sessionId);
    this._pendingExits.delete(sessionId);

    const session = this._sessions.get(sessionId);
    // A concurrent delete removed the session, or a clean stop already ended
    // the runtime on purpose. Neither is a crash.
    if (!session || session.status === SESSION_STATUS.STOPPED) return;

    this._applyUnexpectedExit(sessionId, reason);
  }

  _applyUnexpectedExit(sessionId, reason) {
    const session = this._sessions.get(sessionId);
    if (!session) return;
    if (session.status === SESSION_STATUS.STOPPING) return;

    this._proxyManager?.stopMonitoring(sessionId);
    this._proxyManager?.releaseRuntimeRoute?.(sessionId).catch(() => {});
    this._activeWorkers.delete(sessionId);
    this._activeModes.delete(sessionId);
    this._releaseLock(sessionId);
    const exitedAt = new Date().toISOString();
    session.status = SESSION_STATUS.ERROR;
    session.pid = null;
    session.lastStoppedAt = exitedAt;
    session.updatedAt = exitedAt;
    session.lastError = reason
      ? redactString(String(reason))
      : 'The browser exited unexpectedly.';
    this._persistStatus(session);
    this._notifyChange();
    this._logger?.warn('Browser exited unexpectedly', {
      sessionId,
      error: session.lastError,
    });
  }

  /**
   * Synchronously claim the per-session operation slot.
   * Must be called before the first await of any lifecycle operation so
   * concurrent IPC calls cannot interleave state checks and mutations.
   * @param {string} sessionId
   * @param {string} operation
   * @returns {() => void} idempotent release function
   */
  _beginTransition(sessionId, operation) {
    const active = this._transitions.get(sessionId);
    if (active) {
      throw new Error(
        `Session "${sessionId}" already has an operation in progress (${active.operation}). Wait for it to finish.`
      );
    }
    const token = { operation };
    this._transitions.set(sessionId, token);
    return () => {
      if (this._transitions.get(sessionId) === token) {
        this._transitions.delete(sessionId);
        // Apply any crash notification that arrived while this operation owned
        // the session, now that its state writes are complete.
        this._flushPendingExit(sessionId);
      }
    };
  }

  _hasActiveRuntime(sessionId) {
    return this._activeWorkers.has(sessionId) || this._activeLocks.has(sessionId);
  }

  /**
   * Refuse to start a session that would use direct connectivity unless the
   * operator acknowledged it in the privacy policy or confirmed this start.
   * @param {string} sessionId
   * @param {{ confirmDirect?: boolean }} [options]
   */
  _assertDirectConnectivityDecision(sessionId, options = {}) {
    const session = this._sessions.get(sessionId);
    if (!session) return;

    const hasBinding = Boolean(this._proxyManager?.getBinding(sessionId)?.server);
    const hasStoredProxy = Boolean(session.proxy?.server);
    if (hasBinding || hasStoredProxy) return;

    if (options.confirmDirect === true) return;

    const acknowledged =
      this._privacyManager?.getProfile(sessionId)?.policy?.directConnectivityAcknowledged ===
      true;
    if (acknowledged) return;

    throw new Error(
      `Session "${session.name}" has no proxy or Tor route and would connect directly. ` +
        'Confirm direct connectivity before starting it.'
    );
  }

  _releaseLock(sessionId) {
    const lockHandle = this._activeLocks.get(sessionId);
    if (!lockHandle) return;
    this._activeLocks.delete(sessionId);
    try {
      lockHandle.release();
    } catch {
      // Ignore release errors during cleanup.
    }
  }

  _resolveProfileDir(profileId) {
    const safeName = path.basename(String(profileId));
    return path.join(this._profilesDir, safeName);
  }

  _resolveEmbeddedProfileDir(profileId) {
    const safeName = path.basename(String(profileId));
    return path.join(this._embeddedProfilesDir, safeName);
  }
}
