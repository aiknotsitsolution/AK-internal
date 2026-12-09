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
   * @returns {Promise<object>}
   */
  deleteSession(sessionId) {
    try {
      return requireBridge().deleteSession(sessionId);
    } catch (err) {
      return Promise.reject(err);
    }
  },

  /**
   * @param {string} sessionId
   * @returns {Promise<object>}
   */
  startSession(sessionId) {
    try {
      return requireBridge().startSession(sessionId);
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
};
