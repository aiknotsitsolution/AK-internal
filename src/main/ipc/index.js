// IPC registration. Only explicitly named channels from the shared constants
// file are registered, and every handler validates its sender frame and arguments.
import { app, BrowserWindow, ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants/ipcChannels.js';
import { DEV_SERVER_URL } from '../../shared/constants/defaults.js';
import { shouldUseDevServer } from '../app/config.js';
import { rendererIndexFile } from '../app/paths.js';
import { isTrustedIpcEvent } from '../security/originPolicy.js';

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

function assertPayloadObject(payload, label) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`${label} must be an object.`);
  }
  return payload;
}

/**
 * Register IPC handlers for application info, session management, settings, and embedded browser POC.
 * @param {{
 *   sessionManager?: import('../../core/session-manager/sessionManager.js').SessionManager,
 *   getOriginOptions?: () => object
 * }} [deps]
 */
export function registerIpcHandlers(deps = {}) {
  const { sessionManager, getOriginOptions = defaultOriginOptions } = deps;

  function assertTrustedSender(event) {
    if (!isTrustedIpcEvent(event, getOriginOptions())) {
      throw new Error('IPC sender is not trusted');
    }
  }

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

  ipcMain.handle(IPC_CHANNELS.SESSIONS_DELETE, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.deleteSession(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_START, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.startSession(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.SESSIONS_STOP, (event, sessionId) => {
    assertTrustedSender(event);
    return sessionManager.stopSession(assertSessionId(sessionId));
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, (event) => {
    assertTrustedSender(event);
    return sessionManager.getSettings();
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (event, patch) => {
    assertTrustedSender(event);
    return sessionManager.updateSettings(assertPayloadObject(patch, 'Settings payload'));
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

  const broadcast = (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  };

  const unsubscribeSessions = sessionManager.onChange((sessions) => {
    broadcast(IPC_CHANNELS.SESSIONS_CHANGED, sessions);
  });

  const unsubscribeEmbedded = sessionManager.onEmbeddedStateChange((state) => {
    broadcast(IPC_CHANNELS.EMBEDDED_STATE_CHANGED, state);
  });

  return () => {
    unsubscribeSessions();
    unsubscribeEmbedded();
  };
}
