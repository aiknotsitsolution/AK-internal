// Electron main process entry point.
import { app, BrowserWindow } from 'electron';
import { configureAppIdentity } from './app/config.js';
import { databaseFile, logsDir, profilesDir, secretsDir, sessionsFile } from './app/paths.js';
import { acquireSingleInstanceLock } from './lifecycle/singleInstance.js';
import { attachSmokeTest } from './lifecycle/smokeTest.js';
import { createMainWindow } from './windows/mainWindow.js';
import { registerIpcHandlers } from './ipc/index.js';
import { applyContentSecurityPolicy } from './security/csp.js';
import { applySecurityPolicies } from './security/permissions.js';
import { terminateProcessTree } from './platform/processControl.js';
import { createSecretStore } from './platform/secretStore.js';
import { configureLogger, logger } from '../core/logging/logger.js';
import { LocalPlaywrightWorker } from '../core/browser-manager/localPlaywrightWorker.js';
import { SessionManager } from '../core/session-manager/sessionManager.js';
import { initializeStorage } from '../core/storage/index.js';

configureAppIdentity();
configureLogger(logsDir());

if (acquireSingleInstanceLock()) {
  let sessionManager = null;
  let storage = null;
  let isQuitting = false;

  app.whenReady().then(async () => {
    applySecurityPolicies();
    applyContentSecurityPolicy();

    storage = initializeStorage({
      dbPath: databaseFile(),
      profilesDir: profilesDir(),
      legacyJsonPath: sessionsFile(),
      logger,
    });

    sessionManager = new SessionManager({
      profilesDir: profilesDir(),
      sessionRepository: storage.sessions,
      settingsRepository: storage.settings,
      secretStore: createSecretStore(secretsDir(), logger),
      logger,
      createWorker: () =>
        new LocalPlaywrightWorker({
          terminateProcessTree,
          logger,
        }),
    });

    registerIpcHandlers({ sessionManager });

    const win = await createMainWindow();
    attachSmokeTest(win);
    logger.info('Application started', {
      version: app.getVersion(),
      schemaVersion: storage.schema.currentVersion,
    });

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createMainWindow();
      }
    });
  }).catch((err) => {
    logger.error('Startup failed', { error: String((err && err.message) || err) });
    try {
      storage?.close();
    } catch {
      // Ignore close error on fatal startup failure.
    }
    app.exit(1);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', (event) => {
    if (isQuitting) return;
    isQuitting = true;

    if (!sessionManager && !storage) {
      logger.info('Application quitting');
      return;
    }

    event.preventDefault();
    Promise.resolve(sessionManager ? sessionManager.shutdownAll() : null)
      .catch((err) => {
        logger.error('Error shutting down browser sessions', {
          error: String((err && err.message) || err),
        });
      })
      .finally(() => {
        try {
          storage?.close();
        } catch (err) {
          logger.error('Error closing SQLite database', {
            error: String((err && err.message) || err),
          });
        }
        logger.info('Application quitting');
        app.quit();
      });
  });
}
