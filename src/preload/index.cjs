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
   * Start an existing browser session in a visible external Chromium window.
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

  onEmbeddedStateChanged: (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('onEmbeddedStateChanged callback must be a function');
    }
    const listener = (_event, state) => callback(state);
    ipcRenderer.on(CHANNELS.EMBEDDED_STATE_CHANGED, listener);
    return () => ipcRenderer.removeListener(CHANNELS.EMBEDDED_STATE_CHANGED, listener);
  },
});

contextBridge.exposeInMainWorld('api', api);
