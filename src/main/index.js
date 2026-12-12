// Electron main process entry point.
import { app, BrowserWindow } from 'electron';
import { configureAppIdentity } from './app/config.js';
import {
  appDataRoot,
  databaseFile,
  embeddedProfilesDir,
  logsDir,
  profileArchivesDir,
  profilesDir,
  screenshotsDir,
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
import { ProxyManager } from '../core/proxy-manager/proxyManager.js';
import { PrivacyManager } from '../core/privacy-manager/privacyManager.js';
import { AccountManager } from '../core/account-manager/accountManager.js';
import { TaskManager } from '../core/task-manager/taskManager.js';
import { AutomationEngine } from '../core/automation-engine/automationEngine.js';
import { PlaywrightAutomationAdapter } from '../core/automation-engine/adapters/playwrightAdapter.js';
import { TaskQueue } from '../core/task-queue/taskQueue.js';
import { TaskScheduler } from '../core/task-queue/taskScheduler.js';
import { QueueRunner } from '../core/task-queue/queueRunner.js';
import { ResourceSampler } from '../core/monitoring/resourceSampler.js';
import { MonitoringManager } from '../core/monitoring/monitoringManager.js';
import { LogService } from '../core/logging/logService.js';
import { EmbeddedAutomationAdapter } from './browser/embeddedAutomationAdapter.js';
import { initializeStorage } from '../core/storage/index.js';

configureAppIdentity();
configureLogger(logsDir());

if (acquireSingleInstanceLock()) {
  let sessionManager = null;
  let proxyManager = null;
  let privacyManager = null;
  let accountManager = null;
  let taskManager = null;
  let automationEngine = null;
  let queueRunner = null;
  let queueTickInterval = null;
  let monitoringManager = null;
  let monitoringInterval = null;
  let logService = null;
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

    const secretStore = createSecretStore(secretsDir(), logger);
    const runtimeSettings = storage.settings.getAll();

    proxyManager = new ProxyManager({
      proxyRepository: storage.proxies,
      proxyLibraryRepository: storage.proxyLibrary,
      secretStore,
      runtimeDir: appDataRoot(),
      terminateProcessTree,
      getSettings: () => storage.settings.getAll(),
      logger,
      onProxyUnavailable: (sessionId, reason) => {
        sessionManager?.handleProxyUnavailable(sessionId, reason);
      },
    });

    privacyManager = new PrivacyManager({
      privacyRepository: storage.privacy,
      profilesDir: profilesDir(),
      embeddedProfilesDir: embeddedProfilesDir(),
      logger,
    });

    sessionManager = new SessionManager({
      profilesDir: profilesDir(),
      embeddedProfilesDir: embeddedProfilesDir(),
      profileArchiveDir: profileArchivesDir(),
      sessionRepository: storage.sessions,
      settingsRepository: storage.settings,
      proxyManager,
      privacyManager,
      secretStore,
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

    accountManager = new AccountManager({
      accountRepository: storage.accounts,
      secretStore,
      sessionLinker: {
        link: (accountId, sessionId) => sessionManager.linkSessionToAccount(sessionId, accountId),
        unlink: (sessionId) => sessionManager.unlinkSessionFromAccount(sessionId),
        list: (accountId) => sessionManager.listSessionsByAccount(accountId),
        clearLinks: (accountId) => sessionManager.clearAccountLinks(accountId),
      },
      logger,
    });

    taskManager = new TaskManager({ taskRepository: storage.tasks, logger });

    automationEngine = new AutomationEngine({
      taskManager,
      resolveAdapter: async (sessionId) => {
        const target = sessionManager.getAutomationTarget(sessionId);
        if (target.mode === 'embedded') {
          return new EmbeddedAutomationAdapter(target.worker.getActiveWebContents());
        }
        const page = await target.worker.getActivePage();
        return new PlaywrightAutomationAdapter(page);
      },
      getSession: (sessionId) => sessionManager.getSession(sessionId),
      screenshotDir: screenshotsDir(),
      stepTimeoutMs: runtimeSettings.automationStepTimeoutMs,
      logger,
    });

    const taskQueue = new TaskQueue({
      queueRepository: storage.taskQueue,
      taskRepository: storage.tasks,
      logger,
    });
    const taskScheduler = new TaskScheduler({
      scheduleRepository: storage.schedules,
      queue: taskQueue,
      taskRepository: storage.tasks,
      logger,
    });
    queueRunner = new QueueRunner({
      queue: taskQueue,
      scheduler: taskScheduler,
      runTask: (taskId, sessionId) => automationEngine.runTask(taskId, { sessionId }),
      waitForRun: (runId) => automationEngine.waitForRun(runId),
      cancelRun: (runId) => automationEngine.cancelRun(runId),
      getSession: (sessionId) => sessionManager.getSession(sessionId),
      maxConcurrency: 1,
      logger,
    });

    // Recover interrupted items before the first tick, then poll every 5 s.
    taskQueue.recoverOnStartup();
    const tickQueue = () =>
      queueRunner.tick().catch((err) => {
        logger.warn('Queue tick failed', { error: String((err && err.message) || err) });
      });
    tickQueue();
    queueTickInterval = setInterval(tickQueue, 5000);

    const resourceSampler = new ResourceSampler({
      getAppMetrics: () => app.getAppMetrics(),
      getSessions: () => sessionManager.listSessions(),
      getRuntimeHealth: (sessionId) => {
        try {
          return sessionManager.getRuntimeHealth(sessionId);
        } catch {
          return null;
        }
      },
      isProcessAlive: (pid) => {
        if (!Number.isInteger(pid) || pid <= 0) return false;
        try {
          process.kill(pid, 0);
          return true;
        } catch (err) {
          return Boolean(err && err.code === 'EPERM');
        }
      },
      thresholds: {
        appMemoryBytes: runtimeSettings.monitoringAppMemoryMb * 1024 ** 2,
        sessionMemoryBytes: runtimeSettings.monitoringSessionMemoryMb * 1024 ** 2,
        appCpuPercent: runtimeSettings.monitoringCpuPercent,
        sessionCpuPercent: runtimeSettings.monitoringCpuPercent,
      },
    });
    monitoringManager = new MonitoringManager({
      sampler: resourceSampler,
      sampleRepository: storage.monitoringSamples,
      eventRepository: storage.sessionEvents,
      retention: {
        maxAgeDays: runtimeSettings.monitoringRetentionDays,
        maxRowsPerSession: runtimeSettings.monitoringMaxRowsPerSession,
        pruneEvery: 60,
      },
      logger,
    });
    const sampleResources = () => {
      try {
        monitoringManager.sampleAndStore();
      } catch (err) {
        logger.warn('Resource sampling failed', { error: String((err && err.message) || err) });
      }
    };
    sampleResources();
    monitoringInterval = setInterval(sampleResources, runtimeSettings.monitoringSampleIntervalMs);

    logService = new LogService({
      logsDir: logsDir(),
      retention: {
        olderThanDays: runtimeSettings.logRetentionDays,
        maxTotalBytes: runtimeSettings.logMaxTotalMb * 1024 * 1024,
      },
      logger,
    });

    registerIpcHandlers({
      sessionManager,
      proxyManager,
      privacyManager,
      accountManager,
      taskManager,
      automationEngine,
      queueRunner,
      taskQueue,
      taskScheduler,
      monitoringManager,
      logService,
    });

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
    if (queueTickInterval) {
      clearInterval(queueTickInterval);
      queueTickInterval = null;
    }
    if (monitoringInterval) {
      clearInterval(monitoringInterval);
      monitoringInterval = null;
    }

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
