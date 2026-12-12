// Sandboxed preload: the ONLY bridge between renderer and main process.
// CommonJS (.cjs) is required because sandboxed preloads cannot use ESM imports,
// and sandboxed preloads cannot require local files - only Electron/Node built-ins.
// Therefore the channel names are mirrored here; tests/unit/ipcChannels.test.js
// enforces that they stay identical to src/shared/constants/ipcChannels.json.
// Rule: expose an explicit, allow-listed API - never ipcRenderer itself and
// never an arbitrary channel-invocation function.
const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = Object.freeze({
  APP_INFO: 'app:info',
  SESSIONS_LIST: 'sessions:list',
  SESSIONS_CREATE: 'sessions:create',
  SESSIONS_UPDATE: 'sessions:update',
  SESSIONS_DELETE: 'sessions:delete',
  SESSIONS_START: 'sessions:start',
  SESSIONS_STOP: 'sessions:stop',
  SESSIONS_CHANGED: 'sessions:changed',
  SESSIONS_HEALTH: 'sessions:health',
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_RESET: 'settings:reset',
  APP_PATHS: 'app:paths',
  EMBEDDED_OPEN: 'embedded:open',
  EMBEDDED_CLOSE: 'embedded:close',
  EMBEDDED_NAVIGATE: 'embedded:navigate',
  EMBEDDED_BACK: 'embedded:back',
  EMBEDDED_FORWARD: 'embedded:forward',
  EMBEDDED_RELOAD: 'embedded:reload',
  EMBEDDED_SET_BOUNDS: 'embedded:setBounds',
  EMBEDDED_SET_VISIBLE: 'embedded:setVisible',
  EMBEDDED_STATE: 'embedded:state',
  EMBEDDED_STATE_CHANGED: 'embedded:stateChanged',
  EMBEDDED_TAB_OPEN: 'embedded:tabOpen',
  EMBEDDED_TAB_SELECT: 'embedded:tabSelect',
  EMBEDDED_TAB_CLOSE: 'embedded:tabClose',
  PROFILES_INSPECT: 'profiles:inspect',
  PROFILES_SUMMARY: 'profiles:summary',
  PROFILES_EXPORT: 'profiles:export',
  PROFILES_IMPORT: 'profiles:import',
  PROFILES_RETENTION_PREVIEW: 'profiles:retentionPreview',
  PROFILES_RETENTION_APPLY: 'profiles:retentionApply',
  ACCOUNTS_LIST: 'accounts:list',
  ACCOUNTS_GROUPS: 'accounts:groups',
  ACCOUNTS_CREATE: 'accounts:create',
  ACCOUNTS_UPDATE: 'accounts:update',
  ACCOUNTS_DELETE: 'accounts:delete',
  ACCOUNTS_SET_CREDENTIAL: 'accounts:setCredential',
  ACCOUNTS_CLEAR_CREDENTIAL: 'accounts:clearCredential',
  ACCOUNTS_LINK_SESSION: 'accounts:linkSession',
  ACCOUNTS_UNLINK_SESSION: 'accounts:unlinkSession',
  ACCOUNTS_EXPORT: 'accounts:export',
  ACCOUNTS_IMPORT: 'accounts:import',
  ACCOUNTS_CHANGED: 'accounts:changed',
  TASKS_LIST: 'tasks:list',
  TASKS_GET: 'tasks:get',
  TASKS_CREATE: 'tasks:create',
  TASKS_UPDATE: 'tasks:update',
  TASKS_DELETE: 'tasks:delete',
  TASKS_DUPLICATE: 'tasks:duplicate',
  TASKS_VALIDATE: 'tasks:validate',
  TASKS_RUNS: 'tasks:runs',
  TASKS_CHANGED: 'tasks:changed',
  TASKS_RUN: 'tasks:run',
  TASKS_CANCEL_RUN: 'tasks:cancelRun',
  TASKS_ACTIVE_RUNS: 'tasks:activeRuns',
  TASKS_RUN_CHANGED: 'tasks:runChanged',
  TASKS_QUEUE_STATE: 'tasks:queueState',
  TASKS_QUEUE_ENQUEUE: 'tasks:queueEnqueue',
  TASKS_QUEUE_CANCEL: 'tasks:queueCancel',
  TASKS_QUEUE_PAUSE: 'tasks:queuePause',
  TASKS_QUEUE_RESUME: 'tasks:queueResume',
  TASKS_SCHEDULE_CREATE: 'tasks:scheduleCreate',
  TASKS_SCHEDULE_ENABLE: 'tasks:scheduleEnable',
  TASKS_SCHEDULE_DELETE: 'tasks:scheduleDelete',
  MONITORING_SNAPSHOT: 'monitoring:snapshot',
  MONITORING_HISTORY: 'monitoring:history',
  MONITORING_EVENTS: 'monitoring:events',
  LOGS_LIST_FILES: 'logs:listFiles',
  LOGS_READ: 'logs:read',
  LOGS_EXPORT: 'logs:export',
  LOGS_BUNDLE: 'logs:bundle',
  LOGS_PRUNE: 'logs:prune',
  LOGS_CLEAR: 'logs:clear',
  PROXY_LIST_BINDINGS: 'proxy:listBindings',
  PROXY_LIST_PROVIDERS: 'proxy:listProviders',
  PROXY_CONFIGURE: 'proxy:configure',
  PROXY_DISCONNECT: 'proxy:disconnect',
  PROXY_VERIFY: 'proxy:verify',
  PROXY_LEAK_TEST: 'proxy:leakTest',
  PROXY_ROTATE: 'proxy:rotate',
  PROXY_COMPARE_EGRESS: 'proxy:compareEgress',
  PROXY_STATE_CHANGED: 'proxy:stateChanged',
  PROXY_LIBRARY_LIST: 'proxy:libraryList',
  PROXY_LIBRARY_SAVE: 'proxy:librarySave',
  PROXY_LIBRARY_UPDATE: 'proxy:libraryUpdate',
  PROXY_LIBRARY_DELETE: 'proxy:libraryDelete',
  PROXY_LIBRARY_TEST: 'proxy:libraryTest',
  PROXY_TEST_CONNECTION: 'proxy:testConnection',
  PROXY_LIBRARY_ASSIGN: 'proxy:libraryAssign',
  PROXY_HEALTH_OVERVIEW: 'proxy:healthOverview',
  TOR_GET_STATUS: 'tor:getStatus',
  PRIVACY_LIST_STATES: 'privacy:listStates',
  PRIVACY_CONFIGURE: 'privacy:configure',
  PRIVACY_RUN_AUDIT: 'privacy:runAudit',
  PRIVACY_STATE_CHANGED: 'privacy:stateChanged',
});

const api = Object.freeze({
  /**
   * Retrieve harmless application/environment information from the main process.
   * @returns {Promise<object>}
   */
  getAppInfo: () => ipcRenderer.invoke(CHANNELS.APP_INFO),

  /**
   * List all configured browser sessions (sanitized; never includes proxy secrets).
   * @returns {Promise<Array<object>>}
   */
  listSessions: () => ipcRenderer.invoke(CHANNELS.SESSIONS_LIST),

  /**
   * Create a new persistent browser session.
   * @param {object} payload
   * @returns {Promise<object>}
   */
  createSession: (payload) => ipcRenderer.invoke(CHANNELS.SESSIONS_CREATE, payload),

  /**
   * Update metadata for a stopped browser session.
   * @param {string} sessionId
   * @param {object} patch
   * @returns {Promise<object>}
   */
  updateSession: (sessionId, patch) => ipcRenderer.invoke(CHANNELS.SESSIONS_UPDATE, sessionId, patch),

  /**
   * Delete metadata for a stopped browser session. The profile directory is
   * preserved unless `options.purgeProfile` is true.
   * @param {string} sessionId
   * @param {{ purgeProfile?: boolean }} [options]
   * @returns {Promise<object>}
   */
  deleteSession: (sessionId, options) =>
    ipcRenderer.invoke(CHANNELS.SESSIONS_DELETE, sessionId, options),

  /**
   * Start an existing browser session in a visible external Chromium window.
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  startSession: (sessionId, options) =>
    ipcRenderer.invoke(CHANNELS.SESSIONS_START, sessionId, options),

  /**
   * Stop a running browser session cleanly.
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  stopSession: (sessionId) => ipcRenderer.invoke(CHANNELS.SESSIONS_STOP, sessionId),

  /**
   * Read a sanitized live health snapshot for a running session.
   * @param {string} sessionId
   * @returns {Promise<object|null>}
   */
  getSessionHealth: (sessionId) => ipcRenderer.invoke(CHANNELS.SESSIONS_HEALTH, sessionId),

  /**
   * Subscribe to live session list updates from the main process.
   * @param {(sessions: Array<object>) => void} callback
   * @returns {() => void} unsubscribe function
   */
  onSessionsChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onSessionsChanged callback must be a function');
    }
    const listener = (_event, sessions) => callback(sessions);
    ipcRenderer.on(CHANNELS.SESSIONS_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.SESSIONS_CHANGED, listener);
  },

  /**
   * Read persisted application settings.
   * @returns {Promise<object>}
   */
  getSettings: () => ipcRenderer.invoke(CHANNELS.SETTINGS_GET),

  /**
   * Validate and persist application settings.
   * @param {object} patch
   * @returns {Promise<object>}
   */
  updateSettings: (patch) => ipcRenderer.invoke(CHANNELS.SETTINGS_UPDATE, patch),

  resetSettings: () => ipcRenderer.invoke(CHANNELS.SETTINGS_RESET),

  getDataLocations: () => ipcRenderer.invoke(CHANNELS.APP_PATHS),

  /**
   * Open a session inside the Embedded Browser POC view.
   * @param {string} sessionId
   * @param {object} [options]
   * @returns {Promise<object>}
   */
  openEmbedded: (sessionId, options) =>
    ipcRenderer.invoke(CHANNELS.EMBEDDED_OPEN, sessionId, options),

  /**
   * Close an active Embedded Browser POC session.
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  closeEmbedded: (sessionId) => ipcRenderer.invoke(CHANNELS.EMBEDDED_CLOSE, sessionId),

  /**
   * Navigate the active Embedded Browser to an http/https URL.
   * @param {string} sessionId
   * @param {string} url
   * @returns {Promise<object>}
   */
  navigateEmbedded: (sessionId, url) =>
    ipcRenderer.invoke(CHANNELS.EMBEDDED_NAVIGATE, sessionId, url),

  embeddedGoBack: (sessionId) => ipcRenderer.invoke(CHANNELS.EMBEDDED_BACK, sessionId),

  embeddedGoForward: (sessionId) => ipcRenderer.invoke(CHANNELS.EMBEDDED_FORWARD, sessionId),

  embeddedReload: (sessionId) => ipcRenderer.invoke(CHANNELS.EMBEDDED_RELOAD, sessionId),

  setEmbeddedBounds: (sessionId, bounds) =>
    ipcRenderer.invoke(CHANNELS.EMBEDDED_SET_BOUNDS, sessionId, bounds),

  setEmbeddedVisible: (sessionId, visible) =>
    ipcRenderer.invoke(CHANNELS.EMBEDDED_SET_VISIBLE, sessionId, visible),

  getEmbeddedState: (sessionId) => ipcRenderer.invoke(CHANNELS.EMBEDDED_STATE, sessionId),

  openEmbeddedTab: (sessionId, url) =>
    ipcRenderer.invoke(CHANNELS.EMBEDDED_TAB_OPEN, sessionId, url),

  selectEmbeddedTab: (sessionId, tabId) =>
    ipcRenderer.invoke(CHANNELS.EMBEDDED_TAB_SELECT, sessionId, tabId),

  closeEmbeddedTab: (sessionId, tabId) =>
    ipcRenderer.invoke(CHANNELS.EMBEDDED_TAB_CLOSE, sessionId, tabId),

  inspectProfile: (sessionId) => ipcRenderer.invoke(CHANNELS.PROFILES_INSPECT, sessionId),

  getProfileStorageSummary: () => ipcRenderer.invoke(CHANNELS.PROFILES_SUMMARY),

  exportProfile: (sessionId, targetRoot) =>
    ipcRenderer.invoke(CHANNELS.PROFILES_EXPORT, sessionId, targetRoot),

  importProfile: (bundleDir) => ipcRenderer.invoke(CHANNELS.PROFILES_IMPORT, bundleDir),

  previewProfileRetention: (payload) =>
    ipcRenderer.invoke(CHANNELS.PROFILES_RETENTION_PREVIEW, payload),

  applyProfileRetention: (payload) =>
    ipcRenderer.invoke(CHANNELS.PROFILES_RETENTION_APPLY, payload),

  listAccounts: (options) => ipcRenderer.invoke(CHANNELS.ACCOUNTS_LIST, options),

  listAccountGroups: () => ipcRenderer.invoke(CHANNELS.ACCOUNTS_GROUPS),

  createAccount: (payload) => ipcRenderer.invoke(CHANNELS.ACCOUNTS_CREATE, payload),

  updateAccount: (accountId, patch) =>
    ipcRenderer.invoke(CHANNELS.ACCOUNTS_UPDATE, accountId, patch),

  deleteAccount: (accountId) => ipcRenderer.invoke(CHANNELS.ACCOUNTS_DELETE, accountId),

  setAccountCredential: (accountId, secret) =>
    ipcRenderer.invoke(CHANNELS.ACCOUNTS_SET_CREDENTIAL, accountId, secret),

  clearAccountCredential: (accountId) =>
    ipcRenderer.invoke(CHANNELS.ACCOUNTS_CLEAR_CREDENTIAL, accountId),

  linkAccountSession: (accountId, sessionId) =>
    ipcRenderer.invoke(CHANNELS.ACCOUNTS_LINK_SESSION, accountId, sessionId),

  unlinkAccountSession: (sessionId) =>
    ipcRenderer.invoke(CHANNELS.ACCOUNTS_UNLINK_SESSION, sessionId),

  exportAccounts: () => ipcRenderer.invoke(CHANNELS.ACCOUNTS_EXPORT),

  importAccounts: () => ipcRenderer.invoke(CHANNELS.ACCOUNTS_IMPORT),

  onAccountsChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onAccountsChanged callback must be a function');
    }
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(CHANNELS.ACCOUNTS_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.ACCOUNTS_CHANGED, listener);
  },

  listTasks: (options) => ipcRenderer.invoke(CHANNELS.TASKS_LIST, options),

  getTask: (taskId) => ipcRenderer.invoke(CHANNELS.TASKS_GET, taskId),

  createTask: (payload) => ipcRenderer.invoke(CHANNELS.TASKS_CREATE, payload),

  updateTask: (taskId, payload) => ipcRenderer.invoke(CHANNELS.TASKS_UPDATE, taskId, payload),

  deleteTask: (taskId) => ipcRenderer.invoke(CHANNELS.TASKS_DELETE, taskId),

  duplicateTask: (taskId) => ipcRenderer.invoke(CHANNELS.TASKS_DUPLICATE, taskId),

  validateTask: (taskId) => ipcRenderer.invoke(CHANNELS.TASKS_VALIDATE, taskId),

  listTaskRuns: (options) => ipcRenderer.invoke(CHANNELS.TASKS_RUNS, options),

  runTask: (taskId, payload) => ipcRenderer.invoke(CHANNELS.TASKS_RUN, taskId, payload),

  cancelTaskRun: (runId) => ipcRenderer.invoke(CHANNELS.TASKS_CANCEL_RUN, runId),

  listActiveTaskRuns: () => ipcRenderer.invoke(CHANNELS.TASKS_ACTIVE_RUNS),

  onTaskRunsChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onTaskRunsChanged callback must be a function');
    }
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(CHANNELS.TASKS_RUN_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.TASKS_RUN_CHANGED, listener);
  },

  getTaskQueueState: () => ipcRenderer.invoke(CHANNELS.TASKS_QUEUE_STATE),

  enqueueTask: (payload) => ipcRenderer.invoke(CHANNELS.TASKS_QUEUE_ENQUEUE, payload),

  cancelTaskQueueItem: (queueId) => ipcRenderer.invoke(CHANNELS.TASKS_QUEUE_CANCEL, queueId),

  pauseTaskQueueItem: (queueId) => ipcRenderer.invoke(CHANNELS.TASKS_QUEUE_PAUSE, queueId),

  resumeTaskQueueItem: (queueId) => ipcRenderer.invoke(CHANNELS.TASKS_QUEUE_RESUME, queueId),

  createTaskSchedule: (payload) => ipcRenderer.invoke(CHANNELS.TASKS_SCHEDULE_CREATE, payload),

  setTaskScheduleEnabled: (scheduleId, enabled) =>
    ipcRenderer.invoke(CHANNELS.TASKS_SCHEDULE_ENABLE, scheduleId, enabled),

  deleteTaskSchedule: (scheduleId) =>
    ipcRenderer.invoke(CHANNELS.TASKS_SCHEDULE_DELETE, scheduleId),

  getMonitoringSnapshot: () => ipcRenderer.invoke(CHANNELS.MONITORING_SNAPSHOT),

  getMonitoringHistory: (sessionId, limit) =>
    ipcRenderer.invoke(CHANNELS.MONITORING_HISTORY, sessionId, limit),

  getMonitoringEvents: (limit) => ipcRenderer.invoke(CHANNELS.MONITORING_EVENTS, limit),

  listLogFiles: () => ipcRenderer.invoke(CHANNELS.LOGS_LIST_FILES),

  readLogs: (options) => ipcRenderer.invoke(CHANNELS.LOGS_READ, options),

  exportLogs: (options) => ipcRenderer.invoke(CHANNELS.LOGS_EXPORT, options),

  buildDiagnosticBundle: () => ipcRenderer.invoke(CHANNELS.LOGS_BUNDLE),

  pruneLogs: (options) => ipcRenderer.invoke(CHANNELS.LOGS_PRUNE, options),

  clearLogs: () => ipcRenderer.invoke(CHANNELS.LOGS_CLEAR),

  onTasksChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onTasksChanged callback must be a function');
    }
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(CHANNELS.TASKS_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.TASKS_CHANGED, listener);
  },

  onEmbeddedStateChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onEmbeddedStateChanged callback must be a function');
    }
    const listener = (_event, state) => callback(state);
    ipcRenderer.on(CHANNELS.EMBEDDED_STATE_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.EMBEDDED_STATE_CHANGED, listener);
  },

  listProxyBindings: () => ipcRenderer.invoke(CHANNELS.PROXY_LIST_BINDINGS),

  listProxyProviders: () => ipcRenderer.invoke(CHANNELS.PROXY_LIST_PROVIDERS),

  configureProxy: (sessionId, payload) =>
    ipcRenderer.invoke(CHANNELS.PROXY_CONFIGURE, sessionId, payload),

  disconnectProxy: (sessionId) => ipcRenderer.invoke(CHANNELS.PROXY_DISCONNECT, sessionId),

  verifyProxyEgress: (sessionId) => ipcRenderer.invoke(CHANNELS.PROXY_VERIFY, sessionId),

  runLeakTest: (sessionId) => ipcRenderer.invoke(CHANNELS.PROXY_LEAK_TEST, sessionId),

  rotateProxy: (sessionId) => ipcRenderer.invoke(CHANNELS.PROXY_ROTATE, sessionId),

  compareEgressIps: () => ipcRenderer.invoke(CHANNELS.PROXY_COMPARE_EGRESS),

  getTorStatus: () => ipcRenderer.invoke(CHANNELS.TOR_GET_STATUS),

  listProxyLibrary: () => ipcRenderer.invoke(CHANNELS.PROXY_LIBRARY_LIST),

  saveProxyLibraryEntry: (payload) =>
    ipcRenderer.invoke(CHANNELS.PROXY_LIBRARY_SAVE, payload),

  updateProxyLibraryEntry: (libraryId, patch) =>
    ipcRenderer.invoke(CHANNELS.PROXY_LIBRARY_UPDATE, libraryId, patch),

  deleteProxyLibraryEntry: (libraryId) =>
    ipcRenderer.invoke(CHANNELS.PROXY_LIBRARY_DELETE, libraryId),

  testProxyLibraryEntry: (libraryId) =>
    ipcRenderer.invoke(CHANNELS.PROXY_LIBRARY_TEST, libraryId),

  testProxyConnection: (payload) =>
    ipcRenderer.invoke(CHANNELS.PROXY_TEST_CONNECTION, payload),

  assignProxyLibrary: (payload) =>
    ipcRenderer.invoke(CHANNELS.PROXY_LIBRARY_ASSIGN, payload),

  getProxyHealthOverview: () => ipcRenderer.invoke(CHANNELS.PROXY_HEALTH_OVERVIEW),

  listPrivacyStates: () => ipcRenderer.invoke(CHANNELS.PRIVACY_LIST_STATES),

  configurePrivacy: (sessionId, payload) =>
    ipcRenderer.invoke(CHANNELS.PRIVACY_CONFIGURE, sessionId, payload),

  runPrivacyAudit: (sessionId) => ipcRenderer.invoke(CHANNELS.PRIVACY_RUN_AUDIT, sessionId),

  onProxyStateChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onProxyStateChanged callback must be a function');
    }
    const listener = (_event, bindings) => callback(bindings);
    ipcRenderer.on(CHANNELS.PROXY_STATE_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.PROXY_STATE_CHANGED, listener);
  },

  onPrivacyStateChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onPrivacyStateChanged callback must be a function');
    }
    const listener = (_event, profiles) => callback(profiles);
    ipcRenderer.on(CHANNELS.PRIVACY_STATE_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.PRIVACY_STATE_CHANGED, listener);
  },
});

contextBridge.exposeInMainWorld('api', api);
