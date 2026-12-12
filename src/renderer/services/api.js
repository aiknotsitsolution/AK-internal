// Renderer-side API client. This is the ONLY module allowed to touch window.api,
// which keeps the preload surface easy to audit.
const bridge = window.api;

function requireBridge() {
  if (!bridge) {
    throw new Error('Preload bridge unavailable (window.api is undefined)');
  }
  return bridge;
}

export const api = {
  /**
   * @returns {Promise<object>} application and environment information
   */
  getAppInfo() {
    try {
      return requireBridge().getAppInfo();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @returns {Promise<Array<object>>}
   */
  listSessions() {
    try {
      return requireBridge().listSessions();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {object} payload
   * @returns {Promise<object>}
   */
  createSession(payload) {
    try {
      return requireBridge().createSession(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {string} sessionId
   * @param {object} patch
   * @returns {Promise<object>}
   */
  updateSession(sessionId, patch) {
    try {
      return requireBridge().updateSession(sessionId, patch);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {string} sessionId
   * @param {{ purgeProfile?: boolean, archiveProfile?: boolean }} [options]
   * @returns {Promise<object>}
   */
  deleteSession(sessionId, options) {
    try {
      return requireBridge().deleteSession(sessionId, options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {string} sessionId
   * @param {{ headless?: boolean, confirmDirect?: boolean }} [options]
   * @returns {Promise<object>}
   */
  startSession(sessionId, options) {
    try {
      return requireBridge().startSession(sessionId, options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  stopSession(sessionId) {
    try {
      return requireBridge().stopSession(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {string} sessionId
   * @returns {Promise<object|null>} sanitized runtime health snapshot
   */
  getSessionHealth(sessionId) {
    try {
      return requireBridge().getSessionHealth(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {(sessions: Array<object>) => void} callback
   * @returns {() => void}
   */
  onSessionsChanged(callback) {
    return requireBridge().onSessionsChanged(callback);
  },

  /**
   * @returns {Promise<object>}
   */
  getSettings() {
    try {
      return requireBridge().getSettings();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {object} patch
   * @returns {Promise<object>}
   */
  updateSettings(patch) {
    try {
      return requireBridge().updateSettings(patch);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  resetSettings() {
    try {
      return requireBridge().resetSettings();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getDataLocations() {
    try {
      return requireBridge().getDataLocations();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  openEmbedded(sessionId, options) {
    try {
      return requireBridge().openEmbedded(sessionId, options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  closeEmbedded(sessionId) {
    try {
      return requireBridge().closeEmbedded(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  navigateEmbedded(sessionId, url) {
    try {
      return requireBridge().navigateEmbedded(sessionId, url);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  embeddedGoBack(sessionId) {
    try {
      return requireBridge().embeddedGoBack(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  embeddedGoForward(sessionId) {
    try {
      return requireBridge().embeddedGoForward(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  embeddedReload(sessionId) {
    try {
      return requireBridge().embeddedReload(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  setEmbeddedBounds(sessionId, bounds) {
    try {
      return requireBridge().setEmbeddedBounds(sessionId, bounds);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  setEmbeddedVisible(sessionId, visible) {
    try {
      return requireBridge().setEmbeddedVisible(sessionId, visible);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getEmbeddedState(sessionId) {
    try {
      return requireBridge().getEmbeddedState(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  onEmbeddedStateChanged(callback) {
    return requireBridge().onEmbeddedStateChanged(callback);
  },

  openEmbeddedTab(sessionId, url) {
    try {
      return requireBridge().openEmbeddedTab(sessionId, url);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  selectEmbeddedTab(sessionId, tabId) {
    try {
      return requireBridge().selectEmbeddedTab(sessionId, tabId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  closeEmbeddedTab(sessionId, tabId) {
    try {
      return requireBridge().closeEmbeddedTab(sessionId, tabId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  inspectProfile(sessionId) {
    try {
      return requireBridge().inspectProfile(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getProfileStorageSummary() {
    try {
      return requireBridge().getProfileStorageSummary();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  exportProfile(sessionId, targetRoot) {
    try {
      return requireBridge().exportProfile(sessionId, targetRoot);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  importProfile(bundleDir) {
    try {
      return requireBridge().importProfile(bundleDir);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  previewProfileRetention(payload) {
    try {
      return requireBridge().previewProfileRetention(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  applyProfileRetention(payload) {
    try {
      return requireBridge().applyProfileRetention(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listAccounts(options) {
    try {
      return requireBridge().listAccounts(options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listAccountGroups() {
    try {
      return requireBridge().listAccountGroups();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  createAccount(payload) {
    try {
      return requireBridge().createAccount(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  updateAccount(accountId, patch) {
    try {
      return requireBridge().updateAccount(accountId, patch);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  deleteAccount(accountId) {
    try {
      return requireBridge().deleteAccount(accountId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  setAccountCredential(accountId, secret) {
    try {
      return requireBridge().setAccountCredential(accountId, secret);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  clearAccountCredential(accountId) {
    try {
      return requireBridge().clearAccountCredential(accountId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  linkAccountSession(accountId, sessionId) {
    try {
      return requireBridge().linkAccountSession(accountId, sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  unlinkAccountSession(sessionId) {
    try {
      return requireBridge().unlinkAccountSession(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  exportAccounts() {
    try {
      return requireBridge().exportAccounts();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  importAccounts() {
    try {
      return requireBridge().importAccounts();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  onAccountsChanged(callback) {
    return requireBridge().onAccountsChanged(callback);
  },

  listTasks(options) {
    try {
      return requireBridge().listTasks(options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getTask(taskId) {
    try {
      return requireBridge().getTask(taskId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  createTask(payload) {
    try {
      return requireBridge().createTask(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  updateTask(taskId, payload) {
    try {
      return requireBridge().updateTask(taskId, payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  deleteTask(taskId) {
    try {
      return requireBridge().deleteTask(taskId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  duplicateTask(taskId) {
    try {
      return requireBridge().duplicateTask(taskId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  validateTask(taskId) {
    try {
      return requireBridge().validateTask(taskId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listTaskRuns(options) {
    try {
      return requireBridge().listTaskRuns(options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  onTasksChanged(callback) {
    return requireBridge().onTasksChanged(callback);
  },

  runTask(taskId, payload) {
    try {
      return requireBridge().runTask(taskId, payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  cancelTaskRun(runId) {
    try {
      return requireBridge().cancelTaskRun(runId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listActiveTaskRuns() {
    try {
      return requireBridge().listActiveTaskRuns();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  onTaskRunsChanged(callback) {
    return requireBridge().onTaskRunsChanged(callback);
  },

  getTaskQueueState() {
    try {
      return requireBridge().getTaskQueueState();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  enqueueTask(payload) {
    try {
      return requireBridge().enqueueTask(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  cancelTaskQueueItem(queueId) {
    try {
      return requireBridge().cancelTaskQueueItem(queueId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  pauseTaskQueueItem(queueId) {
    try {
      return requireBridge().pauseTaskQueueItem(queueId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  resumeTaskQueueItem(queueId) {
    try {
      return requireBridge().resumeTaskQueueItem(queueId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  createTaskSchedule(payload) {
    try {
      return requireBridge().createTaskSchedule(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  setTaskScheduleEnabled(scheduleId, enabled) {
    try {
      return requireBridge().setTaskScheduleEnabled(scheduleId, enabled);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  deleteTaskSchedule(scheduleId) {
    try {
      return requireBridge().deleteTaskSchedule(scheduleId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getMonitoringSnapshot() {
    try {
      return requireBridge().getMonitoringSnapshot();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getMonitoringHistory(sessionId, limit) {
    try {
      return requireBridge().getMonitoringHistory(sessionId, limit);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getMonitoringEvents(limit) {
    try {
      return requireBridge().getMonitoringEvents(limit);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listLogFiles() {
    try {
      return requireBridge().listLogFiles();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  readLogs(options) {
    try {
      return requireBridge().readLogs(options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  exportLogs(options) {
    try {
      return requireBridge().exportLogs(options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  buildDiagnosticBundle() {
    try {
      return requireBridge().buildDiagnosticBundle();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  pruneLogs(options) {
    try {
      return requireBridge().pruneLogs(options);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  clearLogs() {
    try {
      return requireBridge().clearLogs();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listProxyBindings() {
    try {
      return requireBridge().listProxyBindings();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listProxyProviders() {
    try {
      return requireBridge().listProxyProviders();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  configureProxy(sessionId, payload) {
    try {
      return requireBridge().configureProxy(sessionId, payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  disconnectProxy(sessionId) {
    try {
      return requireBridge().disconnectProxy(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  verifyProxyEgress(sessionId) {
    try {
      return requireBridge().verifyProxyEgress(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  runLeakTest(sessionId) {
    try {
      return requireBridge().runLeakTest(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  rotateProxy(sessionId) {
    try {
      return requireBridge().rotateProxy(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  compareEgressIps() {
    try {
      return requireBridge().compareEgressIps();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  getTorStatus() {
    try {
      return requireBridge().getTorStatus();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  listPrivacyStates() {
    try {
      return requireBridge().listPrivacyStates();
    } catch (err) {
      return Promise.reject(err);
    }
  },

  configurePrivacy(sessionId, payload) {
    try {
      return requireBridge().configurePrivacy(sessionId, payload);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  runPrivacyAudit(sessionId) {
    try {
      return requireBridge().runPrivacyAudit(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  onProxyStateChanged(callback) {
    return requireBridge().onProxyStateChanged(callback);
  },

  onPrivacyStateChanged(callback) {
    return requireBridge().onPrivacyStateChanged(callback);
  },
};
