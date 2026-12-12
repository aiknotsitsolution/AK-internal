// Bounded proxy health monitor for active browser sessions.
// Stops cleanly on session closure and avoids tight retry loops.

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_MAX_CONSECUTIVE_FAILURES = 2;

export class ProxyHealthMonitor {
  /**
   * @param {{ intervalMs?: number, maxFailures?: number, logger?: { warn?: Function, info?: Function } }} [options]
   */
  constructor(options = {}) {
    this._intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this._maxFailures = options.maxFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES;
    this._logger = options.logger || null;
    this._monitors = new Map();
  }

  /**
   * Begin periodic health checks for sessionId.
   * @param {string} sessionId
   * @param {() => Promise<{ ok: boolean, errorCategory?: string | null, error?: string | null }>} checkFn
   * @param {(event: { sessionId: string, healthStatus: string, consecutiveFailures: number, errorCategory?: string | null, error?: string | null }) => void} [onStatus]
   * @param {{ intervalMs?: number, maxFailures?: number }} [overrides]
   */
  start(sessionId, checkFn, onStatus = null, overrides = {}) {
    this.stop(sessionId);

    const intervalMs = overrides.intervalMs ?? this._intervalMs;
    const maxFailures = overrides.maxFailures ?? this._maxFailures;

    const entry = {
      timer: null,
      inFlight: false,
      stopped: false,
      consecutiveFailures: 0,
      lastStatus: 'unknown',
    };

    const runTick = async () => {
      if (entry.stopped || entry.inFlight) return;
      entry.inFlight = true;
      try {
        const res = await checkFn();
        if (entry.stopped) return;

        if (res && res.ok) {
          entry.consecutiveFailures = 0;
          entry.lastStatus = 'healthy';
          onStatus?.({
            sessionId,
            healthStatus: 'healthy',
            consecutiveFailures: 0,
            errorCategory: null,
            error: null,
          });
        } else {
          entry.consecutiveFailures += 1;
          const unavailable = entry.consecutiveFailures >= maxFailures;
          entry.lastStatus = unavailable ? 'unavailable' : 'degraded';
          this._logger?.warn?.('Proxy health check failed', {
            sessionId,
            consecutiveFailures: entry.consecutiveFailures,
            healthStatus: entry.lastStatus,
            errorCategory: res?.errorCategory || 'unknown',
          });
          onStatus?.({
            sessionId,
            healthStatus: entry.lastStatus,
            consecutiveFailures: entry.consecutiveFailures,
            errorCategory: res?.errorCategory || 'proxy_unavailable',
            error: res?.error || 'Proxy health check failed.',
          });
        }
      } catch (err) {
        if (entry.stopped) return;
        entry.consecutiveFailures += 1;
        const unavailable = entry.consecutiveFailures >= maxFailures;
        entry.lastStatus = unavailable ? 'unavailable' : 'degraded';
        onStatus?.({
          sessionId,
          healthStatus: entry.lastStatus,
          consecutiveFailures: entry.consecutiveFailures,
          errorCategory: 'proxy_unavailable',
          error: String((err && err.message) || err),
        });
      } finally {
        entry.inFlight = false;
      }
    };

    entry.timer = setInterval(runTick, intervalMs);
    if (typeof entry.timer.unref === 'function') {
      entry.timer.unref();
    }
    this._monitors.set(sessionId, entry);
  }

  /**
   * Stop monitoring sessionId and clear its timer.
   * @param {string} sessionId
   */
  stop(sessionId) {
    const entry = this._monitors.get(sessionId);
    if (!entry) return;
    entry.stopped = true;
    if (entry.timer) {
      clearInterval(entry.timer);
      entry.timer = null;
    }
    this._monitors.delete(sessionId);
  }

  stopAll() {
    for (const sessionId of Array.from(this._monitors.keys())) {
      this.stop(sessionId);
    }
  }

  isMonitoring(sessionId) {
    return this._monitors.has(sessionId);
  }
}
