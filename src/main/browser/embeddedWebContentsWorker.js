// Embedded BrowserWorker implementation using Electron WebContentsView,
// session.fromPath() persistent storage, and Session.setProxy().
// Embedded web content is strictly sandboxed and isolated from app preload/APIs.
//
// Multi-tab model (CF-03): every tab is its own WebContentsView with its own
// renderer and navigation history, sharing the session's persistent Electron
// Session (so cookies/storage behave like one browser profile). A crashed tab
// is isolated from the other tabs; the session only ends when every tab is gone.

import fs from 'node:fs';
import { WebContentsView, session } from 'electron';
import { BrowserWorker, WORKER_CAPABILITIES } from '../../core/browser-manager/browserWorker.js';
import { redactString } from '../../core/logging/redact.js';
import { applyEmbeddedSecurityPolicies } from '../security/permissions.js';
import { validateEmbeddedBounds, validateEmbeddedUrl } from '../../shared/validation/embedded.js';
import { EMBEDDED_MAX_TABS } from '../../shared/constants/defaults.js';

export function buildElectronProxyConfig(proxy) {
  if (!proxy || !proxy.server) {
    return { mode: 'direct' };
  }

  const parsed = new URL(proxy.server);
  // Chromium proxyRules: http://host:port handles HTTP & HTTPS CONNECT when passed as
  // a single scheme URL; socks4:// and socks5:// route via SOCKS.
  const proxyRules = `${parsed.protocol}//${parsed.host}`;
  const config = {
    mode: 'fixed_servers',
    proxyRules,
  };
  if (proxy.bypass) {
    config.proxyBypassRules = proxy.bypass;
  }
  return config;
}

export class EmbeddedWebContentsWorker extends BrowserWorker {
  /**
   * @param {{
   *   getMainWindow: () => import('electron').BrowserWindow | null,
   *   logger?: { info: Function, warn: Function, error: Function }
   * }} deps
   */
  constructor(deps) {
    super();
    if (!deps || typeof deps.getMainWindow !== 'function') {
      throw new Error('EmbeddedWebContentsWorker requires getMainWindow().');
    }
    this._getMainWindow = deps.getMainWindow;
    this._logger = deps.logger || null;

    this._sessionId = null;
    this._embSession = null;
    this._running = false;
    this._closingIntentionally = false;
    this._exitEmitted = false;
    this._exitListeners = new Set();
    this._stateListeners = new Set();
    this._proxyPolicy = null;
    this._proxyBlockedReason = null;
    this._currentProxy = null;
    this._privacyOptions = {};
    this._webRtcPolicy = 'disable_non_proxied_udp';

    // Tab state. _activeTabId is the only visible/interactive tab at a time.
    this._tabs = new Map();
    this._activeTabId = null;
    this._nextTabNumber = 1;
    this._bounds = { x: 0, y: 0, width: 0, height: 0 };
    this._visible = false;
  }

  /** Compatibility accessor: the active tab's view (older harnesses/tests read this). */
  get _view() {
    const tab = this._getActiveTab();
    return tab ? tab.view : null;
  }

  /**
   * Return the active tab's WebContents for the automation engine.
   * @returns {import('electron').WebContents}
   */
  getActiveWebContents() {
    const tab = this._getActiveTab();
    if (!this._running || !tab || tab.view.webContents.isDestroyed()) {
      throw new Error('Embedded browser is not running.');
    }
    return tab.view.webContents;
  }

  getCapabilities() {
    return Object.freeze({
      workerType: WORKER_CAPABILITIES.EMBEDDED_WEBCONTENTSVIEW,
      persistentProfiles: true,
      visibleWindow: true,
      embeddedView: true,
      multiTab: true,
      perSessionProxy: true,
      liveProxyRotation: true,
      webRtcIpPolicy: this._webRtcPolicy,
    });
  }

  getHealth() {
    const tab = this._getActiveTab();
    const wc = tab && tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    const pid = this._running && wc ? wc.getOSProcessId() : null;
    return {
      running: this._running,
      pid: pid && pid > 0 ? pid : null,
      webRtcPolicy: this._webRtcPolicy,
      proxyBlockedReason: this._proxyBlockedReason,
      tabCount: this._tabs.size,
      activeTabId: this._activeTabId,
      lastError: tab?.navState?.lastError || null,
      capabilities: this.getCapabilities(),
    };
  }

  setProxyBlocked(reason) {
    this._proxyBlockedReason = reason || 'Mandatory proxy is unavailable; direct fallback blocked.';
    this._syncAndEmitNavState(this._getActiveTab(), { lastError: this._proxyBlockedReason });
  }

  clearProxyBlocked() {
    this._proxyBlockedReason = null;
    this._syncAndEmitNavState(this._getActiveTab(), { lastError: null });
  }

  async applyProxy(proxy, policy = null) {
    this._currentProxy = proxy || null;
    if (policy) this._proxyPolicy = policy;
    if (!this._embSession) return;
    await this._embSession.setProxy(buildElectronProxyConfig(proxy));
    // The caller decides when the fail-closed blocked flag may be cleared;
    // unblocking here would bypass post-rotation verification.
  }

  /**
   * Close in-flight sockets so requests cannot keep using a previous proxy
   * route after setProxy() (Electron documents this requirement explicitly).
   */
  async closeAllConnections() {
    if (this._embSession && typeof this._embSession.closeAllConnections === 'function') {
      await this._embSession.closeAllConnections();
    }
  }

  getNavigationState() {
    return this._buildState();
  }

  onUnexpectedExit(listener) {
    this._exitListeners.add(listener);
    return () => this._exitListeners.delete(listener);
  }

  onStateChange(listener) {
    this._stateListeners.add(listener);
    return () => this._stateListeners.delete(listener);
  }

  // ---------------------------------------------------------------- tabs ----

  /**
   * Open a new tab in this embedded session and activate it.
   * @param {string} [url] http(s) URL; about:blank when omitted
   * @returns {object} navigation state
   */
  openTab(url = 'about:blank') {
    this._assertRunning();
    let target = 'about:blank';
    if (url && url !== 'about:blank') {
      const check = validateEmbeddedUrl(url);
      if (!check.valid) throw new Error(check.error);
      target = check.value;
    }
    if (this._tabs.size >= EMBEDDED_MAX_TABS) {
      throw new Error(`Maximum of ${EMBEDDED_MAX_TABS} tabs per embedded session reached.`);
    }
    this._createTab({ url: target, activate: true });
    return this.getNavigationState();
  }

  /**
   * Activate an existing tab.
   * @param {string} tabId
   * @returns {object} navigation state
   */
  selectTab(tabId) {
    this._assertRunning();
    const tab = this._tabs.get(tabId);
    if (!tab) {
      throw new Error(`Tab "${tabId}" was not found.`);
    }
    if (this._activeTabId !== tabId) {
      this._activeTabId = tabId;
      this._applyActiveViewLayout();
      this._emitState();
    }
    return this.getNavigationState();
  }

  /**
   * Close a tab. The last tab cannot be closed; stop the session instead.
   * @param {string} tabId
   * @returns {object} navigation state
   */
  closeTab(tabId) {
    this._assertRunning();
    const tab = this._tabs.get(tabId);
    if (!tab) {
      throw new Error(`Tab "${tabId}" was not found.`);
    }
    if (this._tabs.size <= 1) {
      throw new Error('Cannot close the last tab. Stop the session instead.');
    }

    const wasActive = this._activeTabId === tabId;
    this._tabs.delete(tabId);
    if (wasActive) {
      const next = this._tabs.keys().next();
      this._activeTabId = next.done ? null : next.value;
    }
    this._disposeTab(tab);
    if (wasActive) {
      this._applyActiveViewLayout();
    }
    this._emitState();
    return this.getNavigationState();
  }

  // ------------------------------------------------------------- lifecycle ----

  async launch(options) {
    if (this._running) {
      throw new Error('Embedded browser worker is already running.');
    }

    const {
      sessionId,
      profileDir,
      proxy = null,
      proxyPolicy = null,
      privacyOptions = null,
      startUrl = 'about:blank',
      bounds = null,
    } = options || {};

    if (!profileDir) {
      throw new Error('profileDir is required for embedded browser persistent storage.');
    }

    const mainWin = this._getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) {
      throw new Error('Main application window is unavailable.');
    }

    let initialUrl = 'about:blank';
    if (startUrl && startUrl !== 'about:blank') {
      const check = validateEmbeddedUrl(startUrl);
      if (!check.valid) {
        throw new Error(check.error);
      }
      initialUrl = check.value;
    }

    let validBounds = { x: 0, y: 0, width: 0, height: 0 };
    if (bounds) {
      const boundsCheck = validateEmbeddedBounds(bounds);
      if (!boundsCheck.valid) {
        throw new Error(boundsCheck.error);
      }
      validBounds = boundsCheck.value;
    }

    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    const embSession = session.fromPath(profileDir);

    this._currentProxy = proxy;
    this._proxyPolicy = proxyPolicy;
    this._proxyBlockedReason = null;
    this._privacyOptions = privacyOptions || {};
    this._sessionId = sessionId;
    this._embSession = embSession;
    this._closingIntentionally = false;
    this._exitEmitted = false;
    this._bounds = validBounds;
    this._visible = validBounds.width > 0 && validBounds.height > 0;
    this._nextTabNumber = 1;
    this._tabs.clear();
    this._activeTabId = null;
    this._running = true;

    // Apply proxy configuration BEFORE any navigation occurs.
    const proxyConfig = buildElectronProxyConfig(proxy);
    await embSession.setProxy(proxyConfig);

    const requestedWebRtc = this._privacyOptions.webRtcPolicy || 'disable_non_proxied_udp';
    this._requestedWebRtcPolicy = requestedWebRtc;

    let tab;
    try {
      tab = this._createTab({ url: initialUrl, activate: true });
    } catch (err) {
      this._closingIntentionally = true;
      this._cleanupAllTabs();
      this._running = false;
      throw err;
    }

    const wc = tab.view.webContents;
    const pid = wc.getOSProcessId();
    const startedAt = new Date().toISOString();

    this._logger?.info('Embedded browser worker started', {
      sessionId,
      pid: pid > 0 ? pid : null,
      hasProxy: Boolean(proxy && proxy.server),
      tabs: this._tabs.size,
    });

    return {
      pid: pid > 0 ? pid : null,
      startedAt,
    };
  }

  async navigate(url) {
    const tab = this._assertActive();
    if (
      this._proxyBlockedReason &&
      this._proxyPolicy?.proxyRequired &&
      !this._proxyPolicy?.allowDirectFallback
    ) {
      throw new Error(this._proxyBlockedReason);
    }
    const check = validateEmbeddedUrl(url);
    if (!check.valid) {
      throw new Error(check.error);
    }

    tab.navState = { ...tab.navState, lastError: null, url: check.value };
    try {
      await tab.view.webContents.loadURL(check.value);
    } catch (err) {
      const msg = redactString(String((err && err.message) || err));
      if (!msg.includes('ERR_ABORTED')) {
        this._syncAndEmitNavState(tab, { isLoading: false, lastError: msg });
        throw new Error(msg);
      }
    }
    return this.getNavigationState();
  }

  goBack() {
    const tab = this._assertActive();
    const history = tab.view.webContents.navigationHistory;
    if (history && history.canGoBack()) {
      history.goBack();
    }
    return this.getNavigationState();
  }

  goForward() {
    const tab = this._assertActive();
    const history = tab.view.webContents.navigationHistory;
    if (history && history.canGoForward()) {
      history.goForward();
    }
    return this.getNavigationState();
  }

  reload() {
    const tab = this._getActiveTab();
    if (!this._running || !tab || tab.view.webContents.isDestroyed()) {
      throw new Error('Embedded browser is not running.');
    }
    // Reload is also the recovery path for a crashed tab: Chromium recreates
    // the renderer process on reload.
    if (tab.navState.crashed) {
      tab.navState = { ...tab.navState, crashed: false, lastError: null };
    }
    tab.view.webContents.reload();
    this._emitState();
    return this.getNavigationState();
  }

  setBounds(bounds) {
    this._assertRunning();
    const check = validateEmbeddedBounds(bounds);
    if (!check.valid) {
      throw new Error(check.error);
    }
    this._bounds = check.value;
    const tab = this._getActiveTab();
    if (tab) {
      tab.view.setBounds(check.value);
      tab.view.setVisible(
        this._visible && check.value.width > 0 && check.value.height > 0
      );
    }
  }

  setVisible(visible) {
    this._visible = Boolean(visible);
    const tab = this._getActiveTab();
    if (tab && !tab.view.webContents.isDestroyed()) {
      tab.view.setVisible(
        this._visible && this._bounds.width > 0 && this._bounds.height > 0
      );
    }
  }

  async close() {
    if (this._tabs.size === 0 && !this._running) return;
    this._closingIntentionally = true;
    this._cleanupAllTabs();
    this._logger?.info('Embedded browser worker stopped', { sessionId: this._sessionId });
  }

  // ---------------------------------------------------------------- tabs ----

  _createTab({ url = 'about:blank', activate = false }) {
    const mainWin = this._getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) {
      throw new Error('Main application window is unavailable.');
    }

    const view = new WebContentsView({
      webPreferences: {
        session: this._embSession,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    const wc = view.webContents;
    const requestedWebRtc = this._requestedWebRtcPolicy || 'disable_non_proxied_udp';
    if (typeof wc.setWebRTCIPHandlingPolicy === 'function') {
      wc.setWebRTCIPHandlingPolicy(requestedWebRtc);
      this._webRtcPolicy =
        typeof wc.getWebRTCIPHandlingPolicy === 'function'
          ? wc.getWebRTCIPHandlingPolicy()
          : requestedWebRtc;
    } else {
      this._webRtcPolicy = requestedWebRtc;
    }
    applyEmbeddedSecurityPolicies(wc, this._embSession, this._privacyOptions);

    const tab = {
      id: `tab-${this._nextTabNumber++}`,
      view,
      closingIntentionally: false,
      authAttemptCount: 0,
      navState: {
        sessionId: this._sessionId,
        tabId: null,
        url,
        title: '',
        isLoading: false,
        canGoBack: false,
        canGoForward: false,
        crashed: false,
        lastError: null,
      },
    };
    tab.navState.tabId = tab.id;

    this._tabs.set(tab.id, tab);
    this._attachTabEvents(tab);

    mainWin.contentView.addChildView(view);
    if (activate || !this._activeTabId) {
      this._activeTabId = tab.id;
    }
    this._applyActiveViewLayout();

    this._loadTabUrl(tab, url);
    this._emitState();
    return tab;
  }

  _attachTabEvents(tab) {
    const wc = tab.view.webContents;
    const sessionId = this._sessionId;

    // Handle HTTP/SOCKS proxy authentication challenges without exposing credentials.
    wc.on('login', (event, _details, authInfo, callback) => {
      const activeProxy = this._currentProxy;
      if (!authInfo?.isProxy || !activeProxy || (!activeProxy.username && !activeProxy.password)) {
        if (
          authInfo?.isProxy &&
          this._proxyPolicy?.proxyRequired &&
          !this._proxyPolicy?.allowDirectFallback
        ) {
          this._proxyBlockedReason = 'Proxy authentication required, but credentials are missing.';
          this._syncAndEmitNavState(tab, { lastError: this._proxyBlockedReason });
        }
        callback();
        return;
      }
      event.preventDefault();
      tab.authAttemptCount += 1;
      if (tab.authAttemptCount > 2) {
        const msg = 'Proxy authentication failed after multiple attempts.';
        if (this._proxyPolicy?.proxyRequired && !this._proxyPolicy?.allowDirectFallback) {
          this._proxyBlockedReason = `${msg} Direct fallback is blocked by session policy.`;
        }
        this._syncAndEmitNavState(tab, { lastError: this._proxyBlockedReason || msg });
        callback();
        return;
      }
      callback(activeProxy.username || '', activeProxy.password || '');
    });

    // Fail-closed: block page-initiated navigation if mandatory proxy failed/blocked.
    wc.on('will-navigate', (event) => {
      if (
        this._proxyBlockedReason &&
        this._proxyPolicy?.proxyRequired &&
        !this._proxyPolicy?.allowDirectFallback
      ) {
        event.preventDefault();
      }
    });

    wc.on('did-start-loading', () => {
      this._syncAndEmitNavState(tab, { isLoading: true, lastError: null });
    });

    wc.on('did-stop-loading', () => {
      tab.authAttemptCount = 0;
      this._syncAndEmitNavState(tab, { isLoading: false });
    });

    wc.on('did-navigate', () => {
      tab.authAttemptCount = 0;
      this._syncAndEmitNavState(tab, { lastError: null });
    });

    wc.on('did-navigate-in-page', () => {
      this._syncAndEmitNavState(tab);
    });

    wc.on('page-title-updated', (_e, title) => {
      this._syncAndEmitNavState(tab, { title });
    });

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // -3 is ERR_ABORTED (normal cancellation when navigating elsewhere).
      if (!isMainFrame || errorCode === -3) return;
      const safeDesc = redactString(String(errorDescription || 'Load failed'));
      const safeUrl = redactString(String(validatedURL || ''));
      this._logger?.warn('Embedded browser navigation failed', {
        sessionId,
        tabId: tab.id,
        errorCode,
        error: safeDesc,
      });
      this._syncAndEmitNavState(tab, {
        isLoading: false,
        lastError: `Failed to load ${safeUrl || 'page'}: ${safeDesc} (${errorCode})`,
      });
    });

    wc.on('render-process-gone', (_e, details) => {
      if (tab.closingIntentionally || this._closingIntentionally) return;
      if (!this._tabs.has(tab.id)) return;
      const reason = details?.reason || 'crashed';
      this._logger?.warn('Embedded browser renderer terminated unexpectedly', {
        sessionId,
        tabId: tab.id,
        reason,
      });
      tab.navState = {
        ...tab.navState,
        isLoading: false,
        crashed: true,
        lastError: `Renderer process exited (${reason}). Reload to recover or close this tab.`,
      };

      // Crash isolation: only a session whose every tab is dead ends here.
      const allCrashed = Array.from(this._tabs.values()).every((t) => t.navState.crashed);
      this._emitState();
      if (allCrashed) {
        this._cleanupAllTabs();
        this._emitSessionExit(`Embedded browser renderer exited (${reason}).`);
      }
    });

    wc.on('destroyed', () => {
      if (tab.closingIntentionally || !this._tabs.has(tab.id)) return;
      this._tabs.delete(tab.id);
      if (this._activeTabId === tab.id) {
        const next = this._tabs.keys().next();
        this._activeTabId = next.done ? null : next.value;
        this._applyActiveViewLayout();
      }
      if (this._closingIntentionally || !this._running) return;
      if (this._tabs.size === 0) {
        this._running = false;
        this._emitState();
        this._emitSessionExit('Embedded browser view was destroyed unexpectedly.');
      } else {
        this._emitState();
      }
    });
  }

  _loadTabUrl(tab, url) {
    const wc = tab.view.webContents;
    if (!url || url === 'about:blank') {
      wc.loadURL('about:blank').catch(() => {});
      return;
    }
    wc.loadURL(url).catch((err) => {
      const msg = redactString(String((err && err.message) || err));
      if (!msg.includes('ERR_ABORTED')) {
        this._syncAndEmitNavState(tab, {
          isLoading: false,
          lastError: `Navigation failed: ${msg}`,
        });
      }
    });
  }

  _applyActiveViewLayout() {
    const active = this._getActiveTab();
    for (const tab of this._tabs.values()) {
      if (tab !== active && !tab.view.webContents.isDestroyed()) {
        tab.view.setVisible(false);
      }
    }
    if (active && !active.view.webContents.isDestroyed()) {
      active.view.setBounds(this._bounds);
      active.view.setVisible(
        this._visible && this._bounds.width > 0 && this._bounds.height > 0
      );
    }
  }

  _disposeTab(tab) {
    tab.closingIntentionally = true;
    try {
      const win = this._getMainWindow();
      if (win && !win.isDestroyed()) {
        win.contentView.removeChildView(tab.view);
      }
    } catch {
      // Ignore removal errors if window is closing.
    }
    try {
      if (tab.view && !tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    } catch {
      // Ignore close errors during teardown.
    }
  }

  _cleanupAllTabs() {
    for (const tab of Array.from(this._tabs.values())) {
      this._tabs.delete(tab.id);
      this._disposeTab(tab);
    }
    this._activeTabId = null;
    this._running = false;
  }

  _getActiveTab() {
    return this._activeTabId ? this._tabs.get(this._activeTabId) || null : null;
  }

  _assertRunning() {
    if (!this._running || !this._embSession) {
      throw new Error('Embedded browser is not running.');
    }
  }

  _assertActive() {
    const tab = this._getActiveTab();
    if (!this._running || !tab || !tab.view || tab.view.webContents.isDestroyed()) {
      throw new Error('Embedded browser is not running.');
    }
    if (tab.navState.crashed) {
      throw new Error('The active tab has crashed. Reload it to recover or close it.');
    }
    return tab;
  }

  _buildState() {
    const active = this._getActiveTab();
    const base = active
      ? { ...active.navState }
      : {
          sessionId: this._sessionId,
          tabId: null,
          url: 'about:blank',
          title: '',
          isLoading: false,
          canGoBack: false,
          canGoForward: false,
          crashed: false,
          lastError: null,
        };

    return Object.freeze({
      ...base,
      sessionId: this._sessionId,
      activeTabId: this._activeTabId,
      tabs: Array.from(this._tabs.values()).map((tab) =>
        Object.freeze({
          id: tab.id,
          title: tab.navState.title || '',
          url: tab.navState.url || 'about:blank',
          isLoading: Boolean(tab.navState.isLoading),
          crashed: Boolean(tab.navState.crashed),
          isActive: tab.id === this._activeTabId,
        })
      ),
    });
  }

  _syncAndEmitNavState(tab, patch = {}) {
    if (!tab || !this._tabs.has(tab.id)) return;

    const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    if (wc) {
      const history = wc.navigationHistory;
      tab.navState = {
        ...tab.navState,
        url: wc.getURL() || tab.navState.url,
        title: wc.getTitle() || tab.navState.title,
        isLoading: wc.isLoading(),
        canGoBack: history ? history.canGoBack() : false,
        canGoForward: history ? history.canGoForward() : false,
        ...patch,
      };
    } else {
      tab.navState = { ...tab.navState, ...patch };
    }

    this._emitState();
  }

  _emitState() {
    const snapshot = this._buildState();
    for (const listener of this._stateListeners) {
      try {
        listener(snapshot);
      } catch {
        // Listener errors must never crash embedded lifecycle.
      }
    }
  }

  _emitSessionExit(reason) {
    if (this._exitEmitted) return;
    this._exitEmitted = true;
    for (const listener of this._exitListeners) {
      try {
        listener({ reason });
      } catch {
        // Ignore listener errors.
      }
    }
  }
}
