// Electron main process entry point.
import { app, BrowserWindow } from 'electron';
import { configureAppIdentity } from './app/config.js';
import {
  databaseFile,
  embeddedProfilesDir,
  logsDir,
  profilesDir,
  secretsDir,
  sessionsFile,
} from './app/paths.js';
import { acquireSingleInstanceLock } from './lifecycle/singleInstance.js';
import { attachSmokeTest } from './lifecycle/smokeTest.js';
import { createShutdownCoordinator } from './lifecycle/shutdown.js';
import { createMainWindow } from './windows/mainWindow.js';
import { registerIpcHandlers } from './ipc/index.js';
import { applyContentSecurityPolicy } from './security/csp.js';
import { applySecurityPolicies } from './security/permissions.js';
import { terminateProcessTree } from './platform/processControl.js';
import { createSecretStore } from './platform/secretStore.js';
import { configureLogger, logger } from '../core/logging/logger.js';
import { LocalPlaywrightWorker } from '../core/browser-manager/localPlaywrightWorker.js';
import { EmbeddedWebContentsWorker } from './browser/embeddedWebContentsWorker.js';
import { SessionManager } from '../core/session-manager/sessionManager.js';
import { initializeStorage } from '../core/storage/index.js';

configureAppIdentity();
configureLogger(logsDir());

if (acquireSingleInstanceLock()) {
  let sessionManager = null;
  let storage = null;
  let mainWindow = null;
  let isQuitting = false;

  const shutdownCoordinator = createShutdownCoordinator({
    shutdownSessions: () => (sessionManager ? sessionManager.shutdownAll() : Promise.resolve()),
    closeStorage: () => storage?.close(),
    logger,
  });

  function bindWindowLifecycle(win) {
    let allowCloseAfterShutdown = false;

    win.on('close', (event) => {
      if (allowCloseAfterShutdown || !sessionManager) return;

      const hasActive = sessionManager
        .listSessions()
        .some((s) => s.status === 'running' || s.status === 'starting' || s.status === 'stopping');

      if (!hasActive) return;

      event.preventDefault();
      allowCloseAfterShutdown = true;
      shutdownCoordinator.shutdownSessions().finally(() => {
        if (!win.isDestroyed()) {
          win.close();
        }
      });
    });

    win.on('closed', () => {
      if (mainWindow === win) {
        mainWindow = null;
      }
    });
  }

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
      embeddedProfilesDir: embeddedProfilesDir(),
      sessionRepository: storage.sessions,
      settingsRepository: storage.settings,
      secretStore: createSecretStore(secretsDir(), logger),
      logger,
      createWorker: () =>
        new LocalPlaywrightWorker({
          terminateProcessTree,
          logger,
        }),
      createEmbeddedWorker: () =>
        new EmbeddedWebContentsWorker({
          getMainWindow: () => mainWindow,
          logger,
        }),
    });

    registerIpcHandlers({ sessionManager });

    mainWindow = await createMainWindow();
    bindWindowLifecycle(mainWindow);
    attachSmokeTest(mainWindow);
    logger.info('Application started', {
      version: app.getVersion(),
      schemaVersion: storage.schema.currentVersion,
    });

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = await createMainWindow();
        bindWindowLifecycle(mainWindow);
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
    shutdownCoordinator.shutdownForQuit().finally(() => {
      logger.info('Application quitting');
      app.quit();
    });
  });
}
