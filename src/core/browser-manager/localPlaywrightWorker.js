// Local Playwright implementation of BrowserWorker.
// Uses chromium.launchPersistentContext() so every session owns an isolated
// Chromium process, visible window, and disk-backed persistent profile.

import { chromium } from 'playwright-core';
import { BrowserWorker, WORKER_CAPABILITIES } from './browserWorker.js';
import { redactString } from '../logging/redact.js';

const DEFAULT_CLOSE_TIMEOUT_MS = 5000;
const DEFAULT_CONFIRM_TIMEOUT_MS = 3000;
const DEFAULT_START_URL_TIMEOUT_MS = 15000;

function defaultIsProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user/elevation level.
    return Boolean(err && err.code === 'EPERM');
  }
}

function buildProxyOption(proxy) {
  if (!proxy || !proxy.server) return undefined;
  const opt = { server: proxy.server };
  if (proxy.username) opt.username = proxy.username;
  if (proxy.password) opt.password = proxy.password;
  if (proxy.bypass) opt.bypass = proxy.bypass;
  return opt;
}

export class LocalPlaywrightWorker extends BrowserWorker {
  /**
   * @param {{
   *   chromiumLauncher?: { launchPersistentContext: Function, executablePath?: Function },
   *   terminateProcessTree?: (pid: number) => Promise<void>,
   *   isProcessAlive?: (pid: number) => boolean,
   *   logger?: { info: Function, warn: Function, error: Function }
   * }} [deps]
   */
  constructor(deps = {}) {
    super();
    this._chromium = deps.chromiumLauncher || chromium;
    this._terminateProcessTree = deps.terminateProcessTree || null;
    this._isProcessAlive = deps.isProcessAlive || defaultIsProcessAlive;
    this._logger = deps.logger || null;
    this._context = null;
    this._pid = null;
    this._running = false;
    this._closingIntentionally = false;
    this._exitListeners = new Set();
    this._proxyPolicy = null;
    this._proxyBlockedReason = null;
    this._webRtcPolicy = 'disable_non_proxied_udp';
    this._sessionId = null;
    this._lastError = null;
    this._launchedAt = null;
    this._restrictDownloads = true;
    this._permissionPromptAutoDeny = false;
    this._downloadStats = { blocked: 0, allowed: 0, lastAt: null, lastUrl: null };
  }

  getCapabilities() {
    return Object.freeze({
      workerType: WORKER_CAPABILITIES.LOCAL_PLAYWRIGHT,
      persistentProfiles: true,
      visibleWindow: true,
      perSessionProxy: true,
      liveProxyRotation: false,
      webRtcIpPolicy: this._webRtcPolicy,
    });
  }

  getHealth() {
    return {
      running: this._running,
      pid: this._pid,
      webRtcPolicy: this._webRtcPolicy,
      proxyBlockedReason: this._proxyBlockedReason,
      lastError: this._lastError,
      launchedAt: this._launchedAt,
      permissionPromptAutoDeny: this._permissionPromptAutoDeny,
      restrictDownloads: this._restrictDownloads,
      downloads: { ...this._downloadStats },
      capabilities: this.getCapabilities(),
    };
  }

  /**
   * Return a page the automation engine can drive.
   * @returns {Promise<object>} Playwright Page
   */
  async getActivePage() {
    if (!this._context) {
      throw new Error('Browser is not running.');
    }
    const pages = this._context.pages();
    return pages[0] || (await this._context.newPage());
  }

  setProxyBlocked(reason) {
    this._proxyBlockedReason = reason || 'Mandatory proxy is unavailable; direct fallback blocked.';
  }

  clearProxyBlocked() {
    this._proxyBlockedReason = null;
  }

  onUnexpectedExit(listener) {
    this._exitListeners.add(listener);
    return () => {
      this._exitListeners.delete(listener);
    };
  }

  async launch(options) {
    if (this._running) {
      throw new Error('Browser worker is already running.');
    }

    const {
      sessionId,
      profileDir,
      proxy = null,
      proxyPolicy = null,
      privacyOptions = null,
      headless = false,
      startUrl = 'about:blank',
      executablePath = undefined,
    } = options || {};

    if (!profileDir) {
      throw new Error('profileDir is required to launch a persistent browser session.');
    }

    this._proxyPolicy = proxyPolicy || null;
    this._proxyBlockedReason = null;
    this._sessionId = sessionId || null;
    this._lastError = null;
    this._launchedAt = null;
    this._downloadStats = { blocked: 0, allowed: 0, lastAt: null, lastUrl: null };
    this._restrictDownloads = privacyOptions?.restrictDownloads !== false;
    this._permissionPromptAutoDeny = privacyOptions?.blockPermissions !== false;
    this._webRtcPolicy = privacyOptions?.webRtcPolicy || 'disable_non_proxied_udp';

    const args = ['--no-first-run', '--no-default-browser-check'];
    if (privacyOptions?.blockPermissions !== false) {
      // Playwright has no deny-permission API. Verified on the bundled
      // Chromium 156: this switch auto-denies notification and geolocation
      // prompts (permission state becomes "denied").
      args.push('--deny-permission-prompts');
    }
    if (this._webRtcPolicy !== 'default') {
      // The Chromium switch is --webrtc-ip-handling-policy. The former
      // --force-webrtc-ip-handling-policy is not a Chromium switch and was
      // silently ignored (verified against the bundled Chromium 156 binary).
      args.push(`--webrtc-ip-handling-policy=${this._webRtcPolicy}`);
    }

    const launchOptions = {
      headless: Boolean(headless),
      viewport: null,
      acceptDownloads: privacyOptions?.restrictDownloads === false,
      args,
    };

    if (headless && this._webRtcPolicy !== 'default' && !executablePath) {
      // Playwright's headless shell ignores --webrtc-ip-handling-policy.
      // The full Chromium new-headless mode honours it; an explicit executable
      // path is preserved as-is and is never replaced by a channel.
      launchOptions.channel = 'chromium';
    }

    if (privacyOptions?.sendGlobalPrivacyControl !== false) {
      launchOptions.extraHTTPHeaders = { 'Sec-GPC': '1' };
    }

    if (executablePath) {
      launchOptions.executablePath = executablePath;
    }

    const proxyOption = buildProxyOption(proxy);
    if (proxyOption) {
      launchOptions.proxy = proxyOption;
    }

    let context;
    try {
      context = await this._chromium.launchPersistentContext(profileDir, launchOptions);
    } catch (err) {
      const safeMsg = redactString(String((err && err.message) || err));
      this._lastError = safeMsg;
      this._logger?.error('Browser launch failed', { sessionId, error: safeMsg });
      throw new Error(`Failed to launch browser: ${safeMsg}`);
    }

    this._context = context;
    this._closingIntentionally = false;
    this._running = true;
    this._pid = await this._resolveBrowserPid(context);

    if (privacyOptions?.blockPermissions !== false && typeof context.clearPermissions === 'function') {
      await context.clearPermissions().catch(() => {});
    }

    if (typeof context.on === 'function') {
      // Pages that already exist (including the initial page) are not covered
      // by the 'page' event, so attach explicitly to them as well. The policy
      // also tracks download attempts and page crashes for health reporting.
      for (const page of context.pages()) {
        this._attachPagePolicy(page);
      }
      context.on('page', (page) => this._attachPagePolicy(page));
    }

    // Enforce fail-closed network route blocking when mandatory proxy is marked unavailable.
    await context.route('**/*', (route) => {
      if (
        this._proxyBlockedReason &&
        this._proxyPolicy?.proxyRequired &&
        !this._proxyPolicy?.allowDirectFallback
      ) {
        return route.abort('connectionfailed').catch(() => {});
      }
      return route.continue().catch(() => {});
    });

    context.on('close', () => {
      const wasIntentional = this._closingIntentionally;
      this._running = false;
      this._context = null;
      this._pid = null;
      this._launchedAt = null;

      if (!wasIntentional) {
        this._lastError = 'Browser window closed or process terminated unexpectedly.';
        this._logger?.warn('Browser closed unexpectedly', { sessionId });
        for (const listener of this._exitListeners) {
          try {
            listener({ reason: 'Browser window closed or process terminated unexpectedly.' });
          } catch {
            // Listener errors must not break cleanup.
          }
        }
      }
    });

    if (startUrl && startUrl !== 'about:blank') {
      try {
        const page = context.pages()[0] || (await context.newPage());
        await page.goto(startUrl, {
          waitUntil: 'domcontentloaded',
          timeout: DEFAULT_START_URL_TIMEOUT_MS,
        });
      } catch (err) {
        const safeMsg = redactString(String((err && err.message) || err));
        this._lastError = `Initial navigation failed: ${safeMsg}`;
        this._logger?.warn('Initial navigation failed; closing session', {
          sessionId,
          error: safeMsg,
        });
        await this.close({ force: true }).catch(() => {});
        throw new Error(`Browser launched but initial navigation failed: ${safeMsg}`);
      }
    }

    const startedAt = new Date().toISOString();
    this._launchedAt = startedAt;
    this._logger?.info('Browser worker started', {
      sessionId,
      pid: this._pid,
      headless: Boolean(headless),
      hasProxy: Boolean(proxyOption),
    });

    return { pid: this._pid, startedAt };
  }

  async close({
    force = false,
    timeoutMs = DEFAULT_CLOSE_TIMEOUT_MS,
    confirmTimeoutMs = DEFAULT_CONFIRM_TIMEOUT_MS,
  } = {}) {
    if (!this._context && !this._running) {
      this._pid = null;
      return;
    }

    this._closingIntentionally = true;
    const context = this._context;
    const pid = this._pid;

    let closeError = null;
    if (context) {
      let timer;
      try {
        await Promise.race([
          context.close(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Browser close timed out')), timeoutMs);
          }),
        ]);
        // Graceful close is the only path that proves the browser is gone
        // without touching the process tree.
        this._clearProcessState();
        return;
      } catch (err) {
        closeError = err;
      } finally {
        clearTimeout(timer);
      }
    } else {
      closeError = new Error('Browser process is tracked without a live context.');
    }

    const safeMsg = redactString(String((closeError && closeError.message) || closeError));
    this._logger?.warn('Graceful browser close failed; attempting process-tree cleanup', {
      pid,
      force,
      error: safeMsg,
    });

    if (pid && this._terminateProcessTree) {
      await this._terminateProcessTree(pid).catch(() => {});
    }

    const terminated = await this._waitForTermination(pid, confirmTimeoutMs);
    if (terminated) {
      this._logger?.warn('Browser process tree terminated after close failure', { pid });
      this._clearProcessState();
      return;
    }

    // Keep _context/_pid/_running so the caller can retry and so the profile
    // lock stays held. Reporting the session as stopped here would be a lie.
    throw new Error(
      `Failed to close browser cleanly (${safeMsg}) and process termination could not be confirmed. ` +
        'Retry stop; the profile lock is kept until the process is gone.'
    );
  }

  _clearProcessState() {
    this._running = false;
    this._context = null;
    this._pid = null;
    this._launchedAt = null;
  }

  /**
   * Apply per-page download and crash policy. Downloads are cancelled when the
   * session policy restricts them, and every attempt is counted so the health
   * snapshot can report it without exposing the file content.
   * @param {object} page Playwright Page
   */
  _attachPagePolicy(page) {
    if (!page || typeof page.on !== 'function') return;

    page.on('download', (download) => {
      const url = redactString(String(download?.url?.() || ''));
      this._downloadStats.lastAt = new Date().toISOString();
      this._downloadStats.lastUrl = url;

      if (this._restrictDownloads) {
        this._downloadStats.blocked += 1;
        download?.cancel?.().catch(() => {});
        this._logger?.warn('Blocked browser download by session policy', {
          sessionId: this._sessionId,
          url,
        });
      } else {
        this._downloadStats.allowed += 1;
      }
    });

    page.on('crash', () => {
      this._lastError = 'A browser page renderer crashed.';
      this._logger?.warn('Browser page crashed', { sessionId: this._sessionId });
    });
  }

  async _waitForTermination(pid, timeoutMs) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    const deadline = Date.now() + Math.max(0, timeoutMs);
    do {
      if (!this._isProcessAlive(pid)) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    return !this._isProcessAlive(pid);
  }

  async _resolveBrowserPid(context) {
    try {
      const browser = typeof context.browser === 'function' ? context.browser() : null;
      const proc = browser && typeof browser.process === 'function' ? browser.process() : null;
      if (proc && typeof proc.pid === 'number') {
        return proc.pid;
      }
      if (browser && typeof browser.newBrowserCDPSession === 'function') {
        const cdp = await browser.newBrowserCDPSession();
        try {
          const info = await cdp.send('SystemInfo.getProcessInfo');
          const browserProc = Array.isArray(info?.processInfo)
            ? info.processInfo.find((entry) => entry.type === 'browser')
            : null;
          return browserProc && typeof browserProc.id === 'number' ? browserProc.id : null;
        } finally {
          await cdp.detach().catch(() => {});
        }
      }
    } catch {
      // PID discovery is best-effort; never fail launch if unavailable.
    }
    return null;
  }
}
