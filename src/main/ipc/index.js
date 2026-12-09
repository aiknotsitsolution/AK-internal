// IPC registration. Only explicitly named channels from the shared constants
// file are registered, and every handler validates its sender and arguments.
import { app, BrowserWindow, ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants/ipcChannels.js';
import { DEV_SERVER_URL } from '../../shared/constants/defaults.js';

function isTrustedSender(senderUrl) {
  if (typeof senderUrl !== 'string' || senderUrl.length === 0) return false;
  return senderUrl.startsWith('file://') || senderUrl.startsWith(DEV_SERVER_URL);
}

function assertTrustedSender(event) {
  if (!isTrustedSender(event.senderFrame?.url)) {
    throw new Error('IPC sender is not trusted');
  }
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
 * Register IPC handlers for application info, session management, and settings.
 * @param {{ sessionManager?: import('../../core/session-manager/sessionManager.js').SessionManager }} [deps]
 */
export function registerIpcHandlers(deps = {}) {
  const { sessionManager } = deps;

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

  const unsubscribe = sessionManager.onChange((sessions) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.SESSIONS_CHANGED, sessions);
      }
    }
  });

  return unsubscribe;
}
