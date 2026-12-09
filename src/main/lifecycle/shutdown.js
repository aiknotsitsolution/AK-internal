// Idempotent application shutdown coordinator.
// Ensures active browser sessions (External + Embedded) close intentionally
// before MainWindow/WebContentsView teardown, and closes SQLite once on quit.

/**
 * @param {{
 *   shutdownSessions?: () => Promise<void>,
 *   closeStorage?: () => void,
 *   logger?: { error?: Function }
 * }} deps
 */
export function createShutdownCoordinator(deps = {}) {
  const { shutdownSessions = async () => {}, closeStorage = () => {}, logger = null } = deps;

  let inFlightSessionsPromise = null;
  let quitPromise = null;

  function runSessionsShutdown() {
    if (!inFlightSessionsPromise) {
      let rawPromise;
      try {
        rawPromise = Promise.resolve(shutdownSessions());
      } catch (err) {
        rawPromise = Promise.reject(err);
      }

      inFlightSessionsPromise = rawPromise
        .catch((err) => {
          logger?.error?.('Error shutting down browser sessions', {
            error: String((err && err.message) || err),
          });
        })
        .finally(() => {
          inFlightSessionsPromise = null;
        });
    }
    return inFlightSessionsPromise;
  }

  function shutdownForQuit() {
    if (!quitPromise) {
      quitPromise = runSessionsShutdown().finally(() => {
        try {
          closeStorage();
        } catch (err) {
          logger?.error?.('Error closing SQLite database', {
            error: String((err && err.message) || err),
          });
        }
      });
    }
    return quitPromise;
  }

  return {
    shutdownSessions: runSessionsShutdown,
    shutdownForQuit,
  };
}
