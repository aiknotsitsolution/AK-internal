// IPC registration. Only explicitly named channels from the shared constants
// file are registered, and every handler validates its sender frame and arguments.
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import { IPC_CHANNELS } from '../../shared/constants/ipcChannels.js';
import { DEV_SERVER_URL } from '../../shared/constants/defaults.js';
import { shouldUseDevServer } from '../app/config.js';
import {
  backupsDir,
  databaseFile,
  embeddedProfilesDir,
  logsDir,
  profileArchivesDir,
  profilesDir,
  rendererIndexFile,
  screenshotsDir,
  secretsDir,
  sessionsFile,
} from '../app/paths.js';
import { isTrustedIpcEvent } from '../security/originPolicy.js';
import { registerProxyIpcHandlers } from '../proxy/proxyIpcHandlers.js';

function defaultOriginOptions() {
  return {
    isDev: shouldUseDevServer(),
    devServerUrl: DEV_SERVER_URL,
    rendererPath: rendererIndexFile(),
  };
}

function assertSessionId(sessionId) {
  if (typeof sessionId !== 'string' || sessionId.trim().length === 0 || sessionId.length > 64) {
    throw new Error('A valid sessionId is required.');
  }
  return sessionId.trim();
}

function assertAccountId(accountId) {
  if (typeof accountId !== 'string' || accountId.trim().length === 0 || accountId.length > 80) {
    throw new Error('A valid accountId is required.');
  }
  const value = accountId.trim();
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('accountId contains invalid control characters.');
  }
  return value;
}

function assertTaskId(taskId) {
  if (typeof taskId !== 'string' || !/^task_[A-Za-z0-9_]{3,60}$/.test(taskId.trim())) {
    throw new Error('A valid taskId is required.');
  }
  return taskId.trim();
}

function assertRunId(runId) {
  if (typeof runId !== 'string' || !/^run_[A-Za-z0-9_]{3,60}$/.test(runId.trim())) {
    throw new Error('A valid runId is required.');
  }
  return runId.trim();
}

function assertQueueId(queueId) {
  if (typeof queueId !== 'string' || !/^q_[A-Za-z0-9_]{3,60}$/.test(queueId.trim())) {
    throw new Error('A valid queueId is required.');
  }
  return queueId.trim();
}

function assertScheduleId(scheduleId) {
  if (typeof scheduleId !== 'string' || !/^sch_[A-Za-z0-9_]{3,60}$/.test(scheduleId.trim())) {
    throw new Error('A valid scheduleId is required.');
  }
  return scheduleId.trim();
}

function assertLimit(value, fallback, max = 1000) {
  if (value === undefined || value === null) return fallback;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) {
    throw new Error(`Limit must be an integer between 1 and ${max}.`);
  }
  return limit;
}

function assertLogOptions(options) {
  if (options === undefined || options === null) return {};
  const data = assertPayloadObject(options, 'Log options');
  const out = {};
  if (data.fileName !== undefined && data.fileName !== null) {
    if (typeof data.fileName !== 'string') throw new Error('fileName must be a string.');
    out.fileName = data.fileName;
  }
  if (data.level !== undefined && data.level !== null) out.level = String(data.level);
  if (data.search !== undefined && data.search !== null) out.search = String(data.search);
  if (data.since !== undefined && data.since !== null) out.since = String(data.since);
  if (data.until !== undefined && data.until !== null) out.until = String(data.until);
  if (data.limit !== undefined && data.limit !== null) out.limit = assertLimit(data.limit, 1000, 5000);
  return out;
}

function assertPayloadObject(payload, label) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`${label} must be an object.`);
  }
  return payload;
}

function assertRetentionDays(value) {
  const days = Number(value);
  if (!Number.isFinite(days) || days < 1 || days > 3650) {
    throw new Error('Retention age must be between 1 and 3650 days.');
  }
  return Math.floor(days);
}

function assertRetentionMode(value) {
  const mode = value === undefined || value === null ? 'archive' : String(value);
  if (mode !== 'archive' && mode !== 'delete') {
    throw new Error('Retention mode must be "archive" or "delete".');
  }
  return mode;
}

async function pickDirectory(title) {
  const options = {
    title,
    properties: ['openDirectory', 'createDirectory'],
  };
  const win = BrowserWindow.getFocusedWindow();
  const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return picked.canceled || !picked.filePaths?.[0] ? null : picked.filePaths[0];
}

/**
 * Register IPC handlers for application info, session management, settings, and embedded browser POC.
 * @param {{
 *   sessionManager?: import('../../core/session-manager/sessionManager.js').SessionManager,
 *   getOriginOptions?: () => object
 * }} [deps]
 */
export function registerIpcHandlers(deps = {}) {
  const {
    sessionManager,
    proxyManager = null,
    privacyManager = null,
    accountManager = null,
    taskManager = null,
    automationEngine = null,
    queueRunner = null,
    taskQueue = null,
    taskScheduler = null,
    monitoringManager = null,
    logService = null,
    getOriginOptions = defaultOriginOptions,
  } = deps;

  function assertTrustedSender(event) {
    if (!isTrustedIpcEvent(event, getOriginOptions())) {
      throw new Error('IPC sender is not trusted');
    }
  }

  const broadcast = (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  };

  let unsubscribeTaskRuns = () => {};

  // Harmless application information (also used as the foundation smoke test).
  ipcMain.handle(IPC_CHANNELS.APP_INFO, (event) => {
    assertTrustedSender(event);
    return Object.freeze({
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      v8: process.versions.v8,
      platform: process.platform,
      arch: process.arch,
    });
  });

  // Read-only runtime locations for the Settings data-locations panel.
  ipcMain.handle(IPC_CHANNELS.APP_PATHS, (event) => {
    assertTrustedSender(event);
    return Object.freeze({
      dataRoot: app.getPath('userData'),
      database: databaseFile(),
      logs: logsDir(),
      profiles: profilesDir(),
      embeddedProfiles: embeddedProfilesDir(),
      secrets: secretsDir(),
      backups: backupsDir(),
      screenshots: screenshotsDir(),
      profileArchives: profileArchivesDir(),
      sessionsFile: sessionsFile(),
    });
  });

  if (!sessionManager) return () => {};

  ipcMain.handle(IPC_CHANNELS.SESSIONS_LIST, (event) => {
    assertTrustedSender(event);
    return sessionManager.listSessions();
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_CREATE, (event, payload) => {
    assertTrustedSender(event);
    return sessionManager.createSession(assertPayloadObject(payload, 'Session creation payload'));
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_UPDATE, (event, sessionId, patch) => {
    assertTrustedSender(event);
    return sessionManager.updateSession(
      assertSessionId(sessionId),
      assertPayloadObject(patch, 'Session update payload')
    );
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_DELETE, (event, sessionId, options) => {
    assertTrustedSender(event);
    const opts =
      options === undefined || options === null
        ? {}
        : assertPayloadObject(options, 'Session delete options');
    return sessionManager.deleteSession(assertSessionId(sessionId), opts);
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_START, (event, sessionId, options) => {
    assertTrustedSender(event);
    const opts =
      options === undefined || options === null
        ? {}
        : assertPayloadObject(options, 'Session start options');
    return sessionManager.startSession(assertSessionId(sessionId), opts);
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_STOP, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.stopSession(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_HEALTH, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.getRuntimeHealth(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, (event) => {
    assertTrustedSender(event);
    return sessionManager.getSettings();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (event, patch) => {
    assertTrustedSender(event);
    return sessionManager.updateSettings(assertPayloadObject(patch, 'Settings payload'));
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_RESET, (event) => {
    assertTrustedSender(event);
    return sessionManager.resetSettings();
  });

  // Embedded Browser POC handlers.
  ipcMain.handle(IPC_CHANNELS.EMBEDDED_OPEN, (event, sessionId, options = {}) => {
    assertTrustedSender(event);
    const id = assertSessionId(sessionId);
    const opts =
      options === undefined || options === null
        ? {}
        : assertPayloadObject(options, 'Embedded open options');
    return sessionManager.startEmbeddedSession(id, opts);
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_CLOSE, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.stopSession(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_NAVIGATE, (event, sessionId, url) => {
    assertTrustedSender(event);
    return sessionManager.navigateEmbedded(assertSessionId(sessionId), url);
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_BACK, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.embeddedGoBack(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_FORWARD, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.embeddedGoForward(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_RELOAD, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.embeddedReload(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_SET_BOUNDS, (event, sessionId, bounds) => {
    assertTrustedSender(event);
    sessionManager.setEmbeddedBounds(assertSessionId(sessionId), bounds);
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_SET_VISIBLE, (event, sessionId, visible) => {
    assertTrustedSender(event);
    sessionManager.setEmbeddedVisible(assertSessionId(sessionId), Boolean(visible));
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_STATE, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.getEmbeddedState(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_TAB_OPEN, (event, sessionId, url) => {
    assertTrustedSender(event);
    return sessionManager.openEmbeddedTab(assertSessionId(sessionId), url);
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_TAB_SELECT, (event, sessionId, tabId) => {
    assertTrustedSender(event);
    return sessionManager.selectEmbeddedTab(assertSessionId(sessionId), tabId);
  });

  ipcMain.handle(IPC_CHANNELS.EMBEDDED_TAB_CLOSE, (event, sessionId, tabId) => {
    assertTrustedSender(event);
    return sessionManager.closeEmbeddedTab(assertSessionId(sessionId), tabId);
  });

  ipcMain.handle(IPC_CHANNELS.PROFILES_INSPECT, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.inspectSessionProfile(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.PROFILES_SUMMARY, (event) => {
    assertTrustedSender(event);
    return sessionManager.getProfileStorageSummary();
  });

  ipcMain.handle(IPC_CHANNELS.PROFILES_EXPORT, async (event, sessionId, targetRoot) => {
    assertTrustedSender(event);
    const id = assertSessionId(sessionId);
    const target =
      typeof targetRoot === 'string' && targetRoot.trim()
        ? targetRoot.trim()
        : await pickDirectory('Choose a folder for the profile export bundle');
    if (!target) return { canceled: true };
    return sessionManager.exportSessionProfile(id, target);
  });

  ipcMain.handle(IPC_CHANNELS.PROFILES_IMPORT, async (event, bundleDir) => {
    assertTrustedSender(event);
    const source =
      typeof bundleDir === 'string' && bundleDir.trim()
        ? bundleDir.trim()
        : await pickDirectory('Choose an AK profile bundle to import');
    if (!source) return { canceled: true };
    return sessionManager.importSessionProfile(source);
  });

  ipcMain.handle(IPC_CHANNELS.PROFILES_RETENTION_PREVIEW, (event, payload) => {
    assertTrustedSender(event);
    const options = assertPayloadObject(payload, 'Retention preview payload');
    return sessionManager.previewProfileRetention({
      olderThanDays: assertRetentionDays(options.olderThanDays),
    });
  });

  ipcMain.handle(IPC_CHANNELS.PROFILES_RETENTION_APPLY, (event, payload) => {
    assertTrustedSender(event);
    const options = assertPayloadObject(payload, 'Retention apply payload');
    return sessionManager.applyProfileRetention({
      olderThanDays: assertRetentionDays(options.olderThanDays),
      mode: assertRetentionMode(options.mode),
      confirm: options.confirm === true,
    });
  });

  if (accountManager) {
    const notifyAccountsChanged = () =>
      broadcast(IPC_CHANNELS.ACCOUNTS_CHANGED, { changedAt: new Date().toISOString() });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_LIST, (event, options) => {
      assertTrustedSender(event);
      const filters =
        options === undefined || options === null
          ? {}
          : assertPayloadObject(options, 'Account list options');
      return accountManager.listAccounts({
        search: typeof filters.search === 'string' ? filters.search : '',
        group: typeof filters.group === 'string' ? filters.group : '',
      });
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_GROUPS, (event) => {
      assertTrustedSender(event);
      return accountManager.listGroups();
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_CREATE, (event, payload) => {
      assertTrustedSender(event);
      const created = accountManager.createAccount(assertPayloadObject(payload, 'Account payload'));
      notifyAccountsChanged();
      return created;
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_UPDATE, (event, accountId, patch) => {
      assertTrustedSender(event);
      const updated = accountManager.updateAccount(
        assertAccountId(accountId),
        assertPayloadObject(patch, 'Account update payload')
      );
      notifyAccountsChanged();
      return updated;
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_DELETE, (event, accountId) => {
      assertTrustedSender(event);
      const result = accountManager.deleteAccount(assertAccountId(accountId));
      notifyAccountsChanged();
      return result;
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_SET_CREDENTIAL, (event, accountId, secret) => {
      assertTrustedSender(event);
      const status = accountManager.setCredential(assertAccountId(accountId), secret);
      notifyAccountsChanged();
      return status;
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_CLEAR_CREDENTIAL, (event, accountId) => {
      assertTrustedSender(event);
      const status = accountManager.clearCredential(assertAccountId(accountId));
      notifyAccountsChanged();
      return status;
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_LINK_SESSION, (event, accountId, sessionId) => {
      assertTrustedSender(event);
      const linked = accountManager.linkSession(
        assertAccountId(accountId),
        assertSessionId(sessionId)
      );
      notifyAccountsChanged();
      return linked;
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_UNLINK_SESSION, (event, sessionId) => {
      assertTrustedSender(event);
      const unlinked = accountManager.unlinkSession(assertSessionId(sessionId));
      notifyAccountsChanged();
      return unlinked;
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_EXPORT, async (event) => {
      assertTrustedSender(event);
      const payload = accountManager.exportAccounts();
      const options = {
        title: 'Export accounts (metadata only, no credentials)',
        defaultPath: `ak-accounts-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      };
      const win = BrowserWindow.getFocusedWindow();
      const picked = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      if (picked.canceled || !picked.filePath) return { canceled: true };

      fs.writeFileSync(picked.filePath, JSON.stringify(payload, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
      return {
        canceled: false,
        filePath: picked.filePath,
        accountCount: payload.accounts.length,
        secretsIncluded: false,
      };
    });

    ipcMain.handle(IPC_CHANNELS.ACCOUNTS_IMPORT, async (event) => {
      assertTrustedSender(event);
      const options = {
        title: 'Import accounts (credentials are never imported)',
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      };
      const win = BrowserWindow.getFocusedWindow();
      const picked = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      if (picked.canceled || !picked.filePaths?.[0]) return { canceled: true };

      const filePath = picked.filePaths[0];
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size > 1024 * 1024) {
        throw new Error('Account import file must be a JSON file of 1 MB or less.');
      }

      let payload;
      try {
        payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch {
        throw new Error('Selected file is not valid JSON.');
      }

      const result = accountManager.importAccounts(payload);
      notifyAccountsChanged();
      return { canceled: false, filePath, ...result };
    });
  }

  if (taskManager) {
    const notifyTasksChanged = () =>
      broadcast(IPC_CHANNELS.TASKS_CHANGED, { changedAt: new Date().toISOString() });

    ipcMain.handle(IPC_CHANNELS.TASKS_LIST, (event, options) => {
      assertTrustedSender(event);
      const filters =
        options === undefined || options === null
          ? {}
          : assertPayloadObject(options, 'Task list options');
      return taskManager.listTasks({
        search: typeof filters.search === 'string' ? filters.search : '',
      });
    });

    ipcMain.handle(IPC_CHANNELS.TASKS_GET, (event, taskId) => {
      assertTrustedSender(event);
      return taskManager.getTask(assertTaskId(taskId));
    });

    ipcMain.handle(IPC_CHANNELS.TASKS_CREATE, (event, payload) => {
      assertTrustedSender(event);
      const created = taskManager.createTask(assertPayloadObject(payload, 'Task payload'));
      notifyTasksChanged();
      return created;
    });

    ipcMain.handle(IPC_CHANNELS.TASKS_UPDATE, (event, taskId, payload) => {
      assertTrustedSender(event);
      const updated = taskManager.updateTask(
        assertTaskId(taskId),
        assertPayloadObject(payload, 'Task payload')
      );
      notifyTasksChanged();
      return updated;
    });

    ipcMain.handle(IPC_CHANNELS.TASKS_DELETE, (event, taskId) => {
      assertTrustedSender(event);
      const result = taskManager.deleteTask(assertTaskId(taskId));
      notifyTasksChanged();
      return result;
    });

    ipcMain.handle(IPC_CHANNELS.TASKS_DUPLICATE, (event, taskId) => {
      assertTrustedSender(event);
      const copy = taskManager.duplicateTask(assertTaskId(taskId));
      notifyTasksChanged();
      return copy;
    });

    ipcMain.handle(IPC_CHANNELS.TASKS_VALIDATE, (event, taskId) => {
      assertTrustedSender(event);
      return taskManager.validateTask(assertTaskId(taskId));
    });

    ipcMain.handle(IPC_CHANNELS.TASKS_RUNS, (event, options) => {
      assertTrustedSender(event);
      const filters =
        options === undefined || options === null
          ? {}
          : assertPayloadObject(options, 'Task run options');
      const limit = filters.limit === undefined ? 50 : Number(filters.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        throw new Error('Task run limit must be an integer between 1 and 200.');
      }
      return taskManager.listRuns({
        taskId: filters.taskId === undefined ? '' : assertTaskId(filters.taskId),
        limit,
      });
    });

    if (automationEngine) {
      ipcMain.handle(IPC_CHANNELS.TASKS_RUN, (event, taskId, payload) => {
        assertTrustedSender(event);
        const data = assertPayloadObject(payload, 'Task run payload');
        const variables =
          data.variables === undefined || data.variables === null
            ? {}
            : assertPayloadObject(data.variables, 'Task variables');
        return automationEngine.runTask(assertTaskId(taskId), {
          sessionId: assertSessionId(data.sessionId),
          variables,
        });
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_CANCEL_RUN, (event, runId) => {
        assertTrustedSender(event);
        return automationEngine.cancelRun(assertRunId(runId));
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_ACTIVE_RUNS, (event) => {
        assertTrustedSender(event);
        return automationEngine.listActiveRuns();
      });

      unsubscribeTaskRuns = automationEngine.onChange((runs) => {
        broadcast(IPC_CHANNELS.TASKS_RUN_CHANGED, runs);
      });
    }

    if (taskQueue && taskScheduler && queueRunner) {
      ipcMain.handle(IPC_CHANNELS.TASKS_QUEUE_STATE, (event) => {
        assertTrustedSender(event);
        return {
          queue: taskQueue.list({ limit: 100 }),
          schedules: taskScheduler.list(),
        };
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_QUEUE_ENQUEUE, (event, payload) => {
        assertTrustedSender(event);
        const data = assertPayloadObject(payload, 'Queue payload');
        return taskQueue.enqueue({
          taskId: assertTaskId(data.taskId),
          sessionId: assertSessionId(data.sessionId),
          priority: data.priority,
          maxAttempts: data.maxAttempts,
          runAt: data.runAt,
        });
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_QUEUE_CANCEL, (event, queueId) => {
        assertTrustedSender(event);
        return queueRunner.cancel(assertQueueId(queueId));
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_QUEUE_PAUSE, (event, queueId) => {
        assertTrustedSender(event);
        return taskQueue.pause(assertQueueId(queueId));
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_QUEUE_RESUME, (event, queueId) => {
        assertTrustedSender(event);
        return taskQueue.resume(assertQueueId(queueId));
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_SCHEDULE_CREATE, (event, payload) => {
        assertTrustedSender(event);
        const data = assertPayloadObject(payload, 'Schedule payload');
        return taskScheduler.createSchedule({
          ...data,
          taskId: assertTaskId(data.taskId),
          sessionId: assertSessionId(data.sessionId),
        });
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_SCHEDULE_ENABLE, (event, scheduleId, enabled) => {
        assertTrustedSender(event);
        return taskScheduler.setEnabled(assertScheduleId(scheduleId), enabled === true);
      });

      ipcMain.handle(IPC_CHANNELS.TASKS_SCHEDULE_DELETE, (event, scheduleId) => {
        assertTrustedSender(event);
        return taskScheduler.deleteSchedule(assertScheduleId(scheduleId));
      });
    }

    if (monitoringManager) {
      ipcMain.handle(IPC_CHANNELS.MONITORING_SNAPSHOT, (event) => {
        assertTrustedSender(event);
        return monitoringManager.getSnapshot();
      });

      ipcMain.handle(IPC_CHANNELS.MONITORING_HISTORY, (event, sessionId, limit) => {
        assertTrustedSender(event);
        return monitoringManager.getHistory(assertSessionId(sessionId), assertLimit(limit, 100));
      });

      ipcMain.handle(IPC_CHANNELS.MONITORING_EVENTS, (event, limit) => {
        assertTrustedSender(event);
        return monitoringManager.listEvents(assertLimit(limit, 100, 500));
      });
    }

    if (logService) {
      ipcMain.handle(IPC_CHANNELS.LOGS_LIST_FILES, (event) => {
        assertTrustedSender(event);
        return logService.listFiles();
      });

      ipcMain.handle(IPC_CHANNELS.LOGS_READ, (event, options) => {
        assertTrustedSender(event);
        return logService.readLogs(assertLogOptions(options));
      });

      ipcMain.handle(IPC_CHANNELS.LOGS_EXPORT, async (event, options) => {
        assertTrustedSender(event);
        const picked = await dialog.showSaveDialog({
          title: 'Export logs (redacted JSON)',
          defaultPath: `ak-logs-${new Date().toISOString().slice(0, 10)}.json`,
          filters: [{ name: 'JSON', extensions: ['json'] }],
        });
        if (picked.canceled || !picked.filePath) return { canceled: true };
        return logService.exportLogs(picked.filePath, assertLogOptions(options));
      });

      ipcMain.handle(IPC_CHANNELS.LOGS_BUNDLE, async (event) => {
        assertTrustedSender(event);
        const target = await pickDirectory('Choose a folder for the diagnostic bundle');
        if (!target) return { canceled: true };
        return logService.buildDiagnosticBundle(target, {
          appInfo: {
            name: app.getName(),
            version: app.getVersion(),
            electron: process.versions.electron,
            chrome: process.versions.chrome,
            node: process.versions.node,
            platform: process.platform,
            arch: process.arch,
          },
          summary: {
            sessions: sessionManager.listSessions().length,
            generatedBy: 'AK Internal Logs & Diagnostics',
          },
        });
      });

      ipcMain.handle(IPC_CHANNELS.LOGS_PRUNE, (event, options) => {
        assertTrustedSender(event);
        const data =
          options === undefined || options === null
            ? {}
            : assertPayloadObject(options, 'Log prune options');
        const pruneOptions = {};
        if (data.olderThanDays !== undefined) {
          const days = Number(data.olderThanDays);
          if (!Number.isInteger(days) || days < 1 || days > 3650) {
            throw new Error('Retention age must be between 1 and 3650 days.');
          }
          pruneOptions.olderThanDays = days;
        }
        if (data.maxTotalBytes !== undefined) {
          const bytes = Number(data.maxTotalBytes);
          if (!Number.isFinite(bytes) || bytes < 0) {
            throw new Error('maxTotalBytes must be a non-negative number.');
          }
          pruneOptions.maxTotalBytes = bytes;
        }
        return logService.pruneLogs(pruneOptions);
      });

      ipcMain.handle(IPC_CHANNELS.LOGS_CLEAR, (event) => {
        assertTrustedSender(event);
        return logService.clearLogs();
      });
    }
  }

  const unsubscribeSessions = sessionManager.onChange((sessions) => {
    broadcast(IPC_CHANNELS.SESSIONS_CHANGED, sessions);
  });

  const unsubscribeEmbedded = sessionManager.onEmbeddedStateChange((state) => {
    broadcast(IPC_CHANNELS.EMBEDDED_STATE_CHANGED, state);
  });

  const unsubscribeProxy = registerProxyIpcHandlers({
    sessionManager,
    proxyManager,
    privacyManager,
    assertTrustedSender,
    assertSessionId,
    assertPayloadObject,
    broadcast,
  });

  return () => {
    unsubscribeSessions();
    unsubscribeEmbedded();
    unsubscribeProxy();
    unsubscribeTaskRuns();
  };
}
