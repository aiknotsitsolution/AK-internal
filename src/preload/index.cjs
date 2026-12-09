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
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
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
   * Delete metadata for a stopped browser session (profile directory is preserved).
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  deleteSession: (sessionId) => ipcRenderer.invoke(CHANNELS.SESSIONS_DELETE, sessionId),

  /**
   * Start an existing browser session in a visible Chromium window.
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  startSession: (sessionId) => ipcRenderer.invoke(CHANNELS.SESSIONS_START, sessionId),

  /**
   * Stop a running browser session cleanly.
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  stopSession: (sessionId) => ipcRenderer.invoke(CHANNELS.SESSIONS_STOP, sessionId),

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
});

contextBridge.exposeInMainWorld('api', api);
