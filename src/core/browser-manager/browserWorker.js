// BrowserWorker contract: isolates browser-engine specifics behind a single seam
// so local Playwright workers can be supplemented by remote workers later without
// rewriting SessionManager or UI/IPC code.

export const WORKER_CAPABILITIES = Object.freeze({
  LOCAL_PLAYWRIGHT: 'local-playwright',
  EMBEDDED_WEBCONTENTSVIEW: 'embedded-webcontentsview',
});

/**
 * Base contract for a browser session worker.
 * Each instance manages a single isolated browser session.
 */
export class BrowserWorker {
  /**
   * Launch the browser session.
   * @param {object} _options
   * @returns {Promise<{pid: number | null, startedAt: string}>}
   */
  async launch(_options) {
    throw new Error('BrowserWorker.launch() must be implemented by subclass');
  }

  /**
   * Close the browser session cleanly, with optional forced termination fallback.
   * @param {{force?: boolean, timeoutMs?: number}} [_options]
   * @returns {Promise<void>}
   */
  async close(_options) {
    throw new Error('BrowserWorker.close() must be implemented by subclass');
  }

  /**
   * Report current runtime health for this worker.
   * @returns {{running: boolean, pid: number | null, capabilities: object}}
   */
  getHealth() {
    throw new Error('BrowserWorker.getHealth() must be implemented by subclass');
  }

  /**
   * Capabilities supported by this worker implementation.
   * @returns {{workerType: string, persistentProfiles: boolean, visibleWindow: boolean, perSessionProxy: boolean}}
   */
  getCapabilities() {
    throw new Error('BrowserWorker.getCapabilities() must be implemented by subclass');
  }

  /**
   * Register a callback invoked if the browser terminates unexpectedly (not via close()).
   * @param {(info: {reason: string}) => void} _listener
   * @returns {() => void} unsubscribe function
   */
  onUnexpectedExit(_listener) {
    throw new Error('BrowserWorker.onUnexpectedExit() must be implemented by subclass');
  }
}
