// Local Playwright implementation of BrowserWorker.
// Uses chromium.launchPersistentContext() so every session owns an isolated
// Chromium process, visible window, and disk-backed persistent profile.

import { chromium } from 'playwright-core';
import { BrowserWorker, WORKER_CAPABILITIES } from './browserWorker.js';
import { redactString } from '../logging/redact.js';

const DEFAULT_CLOSE_TIMEOUT_MS = 5000;
const DEFAULT_START_URL_TIMEOUT_MS = 15000;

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
   *   logger?: { info: Function, warn: Function, error: Function }
   * }} [deps]
   */
  constructor(deps = {}) {
    super();
    this._chromium = deps.chromiumLauncher || chromium;
    this._terminateProcessTree = deps.terminateProcessTree || null;
    this._logger = deps.logger || null;
    this._context = null;
    this._pid = null;
    this._running = false;
    this._closingIntentionally = false;
    this._exitListeners = new Set();
  }

  getCapabilities() {
    return Object.freeze({
      workerType: WORKER_CAPABILITIES.LOCAL_PLAYWRIGHT,
      persistentProfiles: true,
      visibleWindow: true,
      perSessionProxy: true,
    });
  }

  getHealth() {
    return {
      running: this._running,
      pid: this._pid,
      capabilities: this.getCapabilities(),
    };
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
      headless = false,
      startUrl = 'about:blank',
      executablePath = undefined,
    } = options || {};

    if (!profileDir) {
      throw new Error('profileDir is required to launch a persistent browser session.');
    }

    const launchOptions = {
      headless: Boolean(headless),
      viewport: null,
      args: ['--no-first-run', '--no-default-browser-check'],
    };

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
      this._logger?.error('Browser launch failed', { sessionId, error: safeMsg });
      throw new Error(`Failed to launch browser: ${safeMsg}`);
    }

    this._context = context;
    this._closingIntentionally = false;
    this._running = true;
    this._pid = await this._resolveBrowserPid(context);

    context.on('close', () => {
      const wasIntentional = this._closingIntentionally;
      this._running = false;
      this._context = null;
      this._pid = null;

      if (!wasIntentional) {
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
        this._logger?.warn('Initial navigation failed; closing session', {
          sessionId,
          error: safeMsg,
        });
        await this.close({ force: true }).catch(() => {});
        throw new Error(`Browser launched but initial navigation failed: ${safeMsg}`);
      }
    }

    const startedAt = new Date().toISOString();
    this._logger?.info('Browser worker started', {
      sessionId,
      pid: this._pid,
      headless: Boolean(headless),
      hasProxy: Boolean(proxyOption),
    });

    return { pid: this._pid, startedAt };
  }

  async close({ force = false, timeoutMs = DEFAULT_CLOSE_TIMEOUT_MS } = {}) {
    if (!this._context && !this._running) {
      return;
    }

    this._closingIntentionally = true;
    const context = this._context;
    const pid = this._pid;

    let closeFailed = false;
    try {
      if (context) {
        let timer;
        const closePromise = context.close();
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Browser close timed out')), timeoutMs);
        });
        try {
          await Promise.race([closePromise, timeoutPromise]);
        } finally {
          clearTimeout(timer);
        }
      }
    } catch (err) {
      closeFailed = true;
      const safeMsg = redactString(String((err && err.message) || err));
      this._logger?.warn('Graceful browser close failed; attempting process-tree cleanup', {
        pid,
        force,
        error: safeMsg,
      });
      if (pid && this._terminateProcessTree) {
        await this._terminateProcessTree(pid).catch(() => {});
      }
      if (!force) {
        throw new Error(`Failed to close browser cleanly: ${safeMsg}`);
      }
    } finally {
      if (force && closeFailed && pid && this._terminateProcessTree) {
        await this._terminateProcessTree(pid).catch(() => {});
      }
      this._running = false;
      this._context = null;
      this._pid = null;
    }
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
