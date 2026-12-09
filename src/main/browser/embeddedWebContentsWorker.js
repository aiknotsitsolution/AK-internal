// Embedded BrowserWorker implementation using Electron WebContentsView,
// session.fromPath() persistent storage, and Session.setProxy().
// Embedded web content is strictly sandboxed and isolated from app preload/APIs.

import fs from 'node:fs';
import { WebContentsView, session } from 'electron';
import { BrowserWorker, WORKER_CAPABILITIES } from '../../core/browser-manager/browserWorker.js';
import { redactString } from '../../core/logging/redact.js';
import { applyEmbeddedSecurityPolicies } from '../security/permissions.js';
import { validateEmbeddedBounds, validateEmbeddedUrl } from '../../shared/validation/embedded.js';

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
    this._view = null;
    this._embSession = null;
    this._running = false;
    this._closingIntentionally = false;
    this._exitListeners = new Set();
    this._stateListeners = new Set();

    this._navState = {
      sessionId: null,
      url: 'about:blank',
      title: '',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      lastError: null,
    };
  }

  getCapabilities() {
    return Object.freeze({
      workerType: WORKER_CAPABILITIES.EMBEDDED_WEBCONTENTSVIEW,
      persistentProfiles: true,
      visibleWindow: true,
      embeddedView: true,
      perSessionProxy: true,
    });
  }

  getHealth() {
    const pid =
      this._running && this._view && !this._view.webContents.isDestroyed()
        ? this._view.webContents.getOSProcessId()
        : null;
    return {
      running: this._running,
      pid: pid && pid > 0 ? pid : null,
      capabilities: this.getCapabilities(),
    };
  }

  getNavigationState() {
    return Object.freeze({ ...this._navState });
  }

  onUnexpectedExit(listener) {
    this._exitListeners.add(listener);
    return () => this._exitListeners.delete(listener);
  }

  onStateChange(listener) {
    this._stateListeners.add(listener);
    return () => this._stateListeners.delete(listener);
  }

  _syncAndEmitNavState(patch = {}) {
    if (this._view && !this._view.webContents.isDestroyed()) {
      const wc = this._view.webContents;
      const history = wc.navigationHistory;
      this._navState = {
        ...this._navState,
        url: wc.getURL() || this._navState.url,
        title: wc.getTitle() || this._navState.title,
        isLoading: wc.isLoading(),
        canGoBack: history ? history.canGoBack() : false,
        canGoForward: history ? history.canGoForward() : false,
        ...patch,
      };
    } else {
      this._navState = { ...this._navState, ...patch };
    }

    const snapshot = this.getNavigationState();
    for (const listener of this._stateListeners) {
      try {
        listener(snapshot);
      } catch {
        // Listener errors must never crash embedded lifecycle.
      }
    }
  }

  async launch(options) {
    if (this._running) {
      throw new Error('Embedded browser worker is already running.');
    }

    const { sessionId, profileDir, proxy = null, startUrl = 'about:blank', bounds = null } =
      options || {};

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

    // Apply proxy configuration BEFORE any navigation occurs.
    const proxyConfig = buildElectronProxyConfig(proxy);
    await embSession.setProxy(proxyConfig);

    const view = new WebContentsView({
      webPreferences: {
        session: embSession,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    const wc = view.webContents;
    applyEmbeddedSecurityPolicies(wc, embSession);

    this._sessionId = sessionId;
    this._embSession = embSession;
    this._view = view;
    this._closingIntentionally = false;
    this._running = true;
    this._navState = {
      sessionId,
      url: initialUrl,
      title: '',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      lastError: null,
    };

    // Handle HTTP/SOCKS proxy authentication challenges without exposing credentials.
    let authAttemptCount = 0;
    wc.on('login', (event, _details, authInfo, callback) => {
      if (!authInfo?.isProxy || !proxy || (!proxy.username && !proxy.password)) {
        callback();
        return;
      }
      event.preventDefault();
      authAttemptCount += 1;
      if (authAttemptCount > 2) {
        this._syncAndEmitNavState({
          lastError: 'Proxy authentication failed after multiple attempts.',
        });
        callback();
        return;
      }
      callback(proxy.username || '', proxy.password || '');
    });

    wc.on('did-start-loading', () => {
      this._syncAndEmitNavState({ isLoading: true, lastError: null });
    });

    wc.on('did-stop-loading', () => {
      authAttemptCount = 0;
      this._syncAndEmitNavState({ isLoading: false });
    });

    wc.on('did-navigate', () => {
      authAttemptCount = 0;
      this._syncAndEmitNavState({ lastError: null });
    });

    wc.on('did-navigate-in-page', () => {
      this._syncAndEmitNavState();
    });

    wc.on('page-title-updated', (_e, title) => {
      this._syncAndEmitNavState({ title });
    });

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // -3 is ERR_ABORTED (normal cancellation when navigating elsewhere).
      if (!isMainFrame || errorCode === -3) return;
      const safeDesc = redactString(String(errorDescription || 'Load failed'));
      const safeUrl = redactString(String(validatedURL || ''));
      this._logger?.warn('Embedded browser navigation failed', {
        sessionId,
        errorCode,
        error: safeDesc,
      });
      this._syncAndEmitNavState({
        isLoading: false,
        lastError: `Failed to load ${safeUrl || 'page'}: ${safeDesc} (${errorCode})`,
      });
    });

    wc.on('render-process-gone', (_e, details) => {
      if (this._closingIntentionally) return;
      const reason = details?.reason || 'crashed';
      this._logger?.warn('Embedded browser renderer terminated unexpectedly', {
        sessionId,
        reason,
      });
      this._cleanupView();
      for (const listener of this._exitListeners) {
        try {
          listener({ reason: `Embedded browser renderer exited (${reason}).` });
        } catch {
          // Ignore listener errors.
        }
      }
    });

    wc.on('destroyed', () => {
      const intentional = this._closingIntentionally;
      this._running = false;
      this._view = null;
      if (!intentional) {
        for (const listener of this._exitListeners) {
          try {
            listener({ reason: 'Embedded browser view was destroyed unexpectedly.' });
          } catch {
            // Ignore.
          }
        }
      }
    });

    mainWin.contentView.addChildView(view);
    view.setBounds(validBounds);
    view.setVisible(validBounds.width > 0 && validBounds.height > 0);

    if (initialUrl !== 'about:blank') {
      wc.loadURL(initialUrl).catch((err) => {
        const msg = redactString(String((err && err.message) || err));
        if (!msg.includes('ERR_ABORTED')) {
          this._syncAndEmitNavState({
            isLoading: false,
            lastError: `Navigation failed: ${msg}`,
          });
        }
      });
    } else {
      wc.loadURL('about:blank').catch(() => {});
    }

    const pid = wc.getOSProcessId();
    const startedAt = new Date().toISOString();

    this._logger?.info('Embedded browser worker started', {
      sessionId,
      pid: pid > 0 ? pid : null,
      hasProxy: Boolean(proxy && proxy.server),
    });

    return {
      pid: pid > 0 ? pid : null,
      startedAt,
    };
  }

  async navigate(url) {
    this._assertActive();
    const check = validateEmbeddedUrl(url);
    if (!check.valid) {
      throw new Error(check.error);
    }

    this._syncAndEmitNavState({ lastError: null, url: check.value });
    try {
      await this._view.webContents.loadURL(check.value);
    } catch (err) {
      const msg = redactString(String((err && err.message) || err));
      if (!msg.includes('ERR_ABORTED')) {
        this._syncAndEmitNavState({ isLoading: false, lastError: msg });
        throw new Error(msg);
      }
    }
    return this.getNavigationState();
  }

  goBack() {
    this._assertActive();
    const history = this._view.webContents.navigationHistory;
    if (history && history.canGoBack()) {
      history.goBack();
    }
    return this.getNavigationState();
  }

  goForward() {
    this._assertActive();
    const history = this._view.webContents.navigationHistory;
    if (history && history.canGoForward()) {
      history.goForward();
    }
    return this.getNavigationState();
  }

  reload() {
    this._assertActive();
    this._view.webContents.reload();
    return this.getNavigationState();
  }

  setBounds(bounds) {
    this._assertActive();
    const check = validateEmbeddedBounds(bounds);
    if (!check.valid) {
      throw new Error(check.error);
    }
    this._view.setBounds(check.value);
    this._view.setVisible(check.value.width > 0 && check.value.height > 0);
  }

  setVisible(visible) {
    if (!this._view || this._view.webContents.isDestroyed()) return;
    this._view.setVisible(Boolean(visible));
  }

  async close() {
    if (!this._view && !this._running) return;
    this._closingIntentionally = true;
    this._cleanupView();
    this._logger?.info('Embedded browser worker stopped', { sessionId: this._sessionId });
  }

  _assertActive() {
    if (!this._running || !this._view || this._view.webContents.isDestroyed()) {
      throw new Error('Embedded browser is not running.');
    }
  }

  _cleanupView() {
    const view = this._view;
    this._view = null;
    this._running = false;

    if (view) {
      try {
        const win = this._getMainWindow();
        if (win && !win.isDestroyed()) {
          win.contentView.removeChildView(view);
        }
      } catch {
        // Ignore removal errors if window is closing.
      }

      try {
        if (!view.webContents.isDestroyed()) {
          view.webContents.close();
        }
      } catch {
        // Ignore close errors during teardown.
      }
    }
  }
}
