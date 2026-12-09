// SessionManager: Electron-independent orchestrator for isolated browser sessions.
// Coordinates persistent session metadata (SQLite repository or legacy store fallback),
// settings, persistent profiles, profile locking, proxy validation/secret lookup,
// and BrowserWorker lifecycle.

import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_MAX_CONCURRENT_SESSIONS } from '../../shared/constants/defaults.js';
import { sanitizeProxyConfig, validateProxyConfig } from '../../shared/validation/proxy.js';
import {
  SESSION_STATUS,
  generateSessionId,
  validateSessionName,
  validateStartUrl,
} from '../../shared/validation/session.js';
import { validateEmbeddedBounds, validateEmbeddedUrl } from '../../shared/validation/embedded.js';
import { DEFAULT_SETTINGS, validateSettingsPatch } from '../../shared/validation/settings.js';
import { ProfileLockManager } from './profileLock.js';
import { SessionStore } from './sessionStore.js';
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
    this._secretStore = options.secretStore || createMemorySecretStore();
    this._lockManager = options.lockManager || new ProfileLockManager();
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
          this._sessions.set(record.id, {
            ...record,
            status: SESSION_STATUS.STOPPED,
            pid: null,
            lastError: null,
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

    if (!this._explicitConcurrencyOverride) {
      this._maxConcurrentSessions = updated.maxConcurrentSessions;
    }
    if (!this._explicitHeadlessOverride) {
      this._defaultHeadless = Boolean(updated.defaultHeadless);
    }

    this._logger?.info('Application settings updated', { keys: Object.keys(check.value) });
    return updated;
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
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });

    const validatedProxy = proxyCheck.value;
    if (validatedProxy && (validatedProxy.username || validatedProxy.password)) {
      this._secretStore.saveSecret(id, {
        username: validatedProxy.username,
        password: validatedProxy.password,
      });
    }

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

    this._logger?.info('Session created', {
      sessionId: id,
      hasProxy: Boolean(record.proxy),
      hasProxyAuth: Boolean(record.proxy?.hasAuth),
    });

    this._notifyChange();
    return this._toPublicSession(record);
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
   * Delete a stopped session's metadata (never deletes browser profile directories).
   * @param {string} sessionId
   * @returns {{ deleted: boolean, sessionId: string, profilePreserved: boolean }}
   */
  deleteSession(sessionId) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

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

    this._logger?.info('Session metadata deleted (profile preserved)', {
      sessionId,
      profileId: session.profileId,
    });
    this._notifyChange();

    return {
      deleted: true,
      sessionId,
      profilePreserved: true,
    };
  }

  /**
   * Launch an existing stopped or errored session in a visible external browser window.
   * @param {string} sessionId
   * @param {{ headless?: boolean }} [options]
   * @returns {Promise<object>}
   */
  async startSession(sessionId, options = {}) {
    const { session, profileDir, launchProxy, lockHandle } = this._prepareLaunch(
      sessionId,
      (s) => this._resolveProfileDir(s.profileId)
    );

    const headless = options.headless !== undefined ? Boolean(options.headless) : this._defaultHeadless;
    return this._executeLaunch({
      session,
      mode: 'external',
      worker: this._createWorker(),
      lockHandle,
      launchOptions: {
        sessionId: session.id,
        profileDir,
        proxy: launchProxy,
        startUrl: session.startUrl,
        headless,
      },
    });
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

    let startUrl = options.startUrl !== undefined ? options.startUrl : this._sessions.get(sessionId)?.startUrl;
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

    const { session, profileDir, launchProxy, lockHandle } = this._prepareLaunch(
      sessionId,
      (s) => this._resolveEmbeddedProfileDir(s.profileId)
    );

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

  _prepareLaunch(sessionId, resolveDir) {
    const session = this._sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    if (
      session.status === SESSION_STATUS.RUNNING ||
      session.status === SESSION_STATUS.STARTING ||
      session.status === SESSION_STATUS.STOPPING
    ) {
      throw new Error(`Session "${session.name}" is already ${session.status}.`);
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

    const profileDir = resolveDir(session);

    // Re-validate proxy metadata before launch.
    let launchProxy = null;
    if (session.proxy && session.proxy.server) {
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
      const msg = redactString(String((err && err.message) || err));
      session.status = SESSION_STATUS.ERROR;
      session.lastError = msg;
      this._persistStatus(session);
      this._notifyChange();
      throw new Error(msg);
    }

    return { session, profileDir, launchProxy, lockHandle };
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

      session.status = SESSION_STATUS.RUNNING;
      session.pid = pid;
      session.lastStartedAt = startedAt;
      session.lastUsedAt = startedAt;
      session.updatedAt = startedAt;
      session.lastError = null;
      this._persistStatus(session);
      this._notifyChange();

      return this._toPublicSession(session);
    } catch (err) {
      unsubscribeExit();
      onCleanup?.();
      this._activeWorkers.delete(session.id);
      this._activeModes.delete(session.id);
      this._releaseLock(session.id);
      const safeMsg = redactString(String((err && err.message) || err));
      session.status = SESSION_STATUS.ERROR;
      session.pid = null;
      session.lastError = safeMsg;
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

    const worker = this._activeWorkers.get(sessionId);
    if (!worker) {
      this._activeModes.delete(sessionId);
      this._releaseLock(sessionId);
      session.status = SESSION_STATUS.STOPPED;
      session.pid = null;
      this._persistStatus(session);
      this._notifyChange();
      return this._toPublicSession(session);
    }

    session.status = SESSION_STATUS.STOPPING;
    this._persistStatus(session);
    this._notifyChange();

    try {
      await worker.close({ force: Boolean(options.force) });
    } finally {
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
    }

    this._logger?.info('Session stopped', { sessionId });
    return this._toPublicSession(session);
  }

  /**
   * Close all active browser workers cleanly on application shutdown.
   * @returns {Promise<void>}
   */
  async shutdownAll() {
    const activeIds = Array.from(this._activeWorkers.keys());
    if (activeIds.length === 0) return;

    await Promise.allSettled(
      activeIds.map((sessionId) => this.stopSession(sessionId, { force: true }))
    );
  }

  _handleUnexpectedExit(sessionId, reason) {
    const session = this._sessions.get(sessionId);
    if (!session) return;
    if (session.status === SESSION_STATUS.STOPPING) return;

    this._activeWorkers.delete(sessionId);
    this._activeModes.delete(sessionId);
    this._releaseLock(sessionId);
    const stoppedAt = new Date().toISOString();
    session.status = SESSION_STATUS.STOPPED;
    session.pid = null;
    session.lastStoppedAt = stoppedAt;
    session.updatedAt = stoppedAt;
    session.lastError = reason ? redactString(String(reason)) : null;
    this._persistStatus(session);
    this._notifyChange();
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
