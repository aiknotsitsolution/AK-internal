// Explicit IPC handlers for Network Isolation & Proxy Management.
// Enforces canonical sender checks, argument validation, and sanitized errors.

import { ipcMain as defaultIpcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants/ipcChannels.js';
import { redactString } from '../../core/logging/redact.js';

/**
 * @param {{
 *   ipcMain?: { handle: Function },
 *   sessionManager: import('../../core/session-manager/sessionManager.js').SessionManager,
 *   proxyManager: import('../../core/proxy-manager/proxyManager.js').ProxyManager,
 *   assertTrustedSender: (event: any) => void,
 *   assertSessionId: (id: unknown) => string,
 *   assertPayloadObject: (payload: unknown, label: string) => object,
 *   broadcast: (channel: string, payload: unknown) => void
 * }} deps
 */
export function registerProxyIpcHandlers({
  ipcMain = defaultIpcMain,
  sessionManager,
  proxyManager,
  privacyManager = null,
  assertTrustedSender,
  assertSessionId,
  assertPayloadObject,
  broadcast,
}) {
  if (!proxyManager) return () => {};

  function safeCall(fn) {
    return async (event, ...args) => {
      assertTrustedSender(event);
      try {
        return await fn(...args);
      } catch (err) {
        throw new Error(redactString(String((err && err.message) || err)));
      }
    };
  }

  function assertLibraryId(libraryId) {
    if (typeof libraryId !== 'string' || !/^lib_[A-Za-z0-9_]{3,60}$/.test(libraryId.trim())) {
      throw new Error('A valid proxy library ID is required.');
    }
    return libraryId.trim();
  }

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIST_BINDINGS,
    safeCall(() => proxyManager.listBindings())
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIST_PROVIDERS,
    safeCall(() => proxyManager.listProviders())
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_CONFIGURE,
    safeCall((sessionId, payload) =>
      sessionManager.configureSessionProxy(
        assertSessionId(sessionId),
        assertPayloadObject(payload, 'Proxy configuration payload')
      )
    )
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_DISCONNECT,
    safeCall((sessionId) => sessionManager.disconnectSessionProxy(assertSessionId(sessionId)))
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_VERIFY,
    safeCall((sessionId) => sessionManager.verifySessionEgress(assertSessionId(sessionId)))
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LEAK_TEST,
    safeCall((sessionId) => sessionManager.runSessionLeakTest(assertSessionId(sessionId)))
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_ROTATE,
    safeCall((sessionId) => sessionManager.rotateSessionProxy(assertSessionId(sessionId)))
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_COMPARE_EGRESS,
    safeCall(() => proxyManager.compareSessionEgress())
  );

  ipcMain.handle(
    IPC_CHANNELS.TOR_GET_STATUS,
    safeCall(() => proxyManager.getTorStatus())
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIBRARY_LIST,
    safeCall(() => proxyManager.listProxyLibrary())
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIBRARY_SAVE,
    safeCall((payload) =>
      proxyManager.createProxyLibraryEntry(assertPayloadObject(payload, 'Proxy library payload'))
    )
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIBRARY_UPDATE,
    safeCall((libraryId, patch) =>
      proxyManager.updateProxyLibraryEntry(
        assertLibraryId(libraryId),
        assertPayloadObject(patch, 'Proxy library update')
      )
    )
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIBRARY_DELETE,
    safeCall((libraryId) => proxyManager.deleteProxyLibraryEntry(assertLibraryId(libraryId)))
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIBRARY_TEST,
    safeCall((libraryId) => proxyManager.testProxyLibraryEntry(assertLibraryId(libraryId)))
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_TEST_CONNECTION,
    safeCall((payload) =>
      proxyManager.testProxyConnection(assertPayloadObject(payload, 'Proxy test payload'))
    )
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_LIBRARY_ASSIGN,
    safeCall((payload) => {
      const data = assertPayloadObject(payload, 'Proxy assignment payload');
      if (!Array.isArray(data.sessionIds)) {
        throw new Error('sessionIds must be an array.');
      }
      return sessionManager.assignProxyLibraryToSessions(
        assertLibraryId(data.libraryId),
        data.sessionIds.map((id) => assertSessionId(id)),
        {
          sharedAllowed: data.sharedAllowed === true,
          policy: data.policy,
        }
      );
    })
  );

  ipcMain.handle(
    IPC_CHANNELS.PROXY_HEALTH_OVERVIEW,
    safeCall(() => proxyManager.getHealthOverview())
  );

  const unsubscribeProxy = proxyManager.onChange((bindings) => {
    broadcast(IPC_CHANNELS.PROXY_STATE_CHANGED, bindings);
  });

  let unsubscribePrivacy = () => {};
  if (privacyManager) {
    ipcMain.handle(
      IPC_CHANNELS.PRIVACY_LIST_STATES,
      safeCall(() => privacyManager.listProfiles())
    );

    ipcMain.handle(
      IPC_CHANNELS.PRIVACY_CONFIGURE,
      safeCall((sessionId, payload) =>
        sessionManager.configureSessionPrivacy(
          assertSessionId(sessionId),
          assertPayloadObject(payload, 'Privacy policy payload')
        )
      )
    );

    ipcMain.handle(
      IPC_CHANNELS.PRIVACY_RUN_AUDIT,
      safeCall((sessionId) => sessionManager.runSessionPrivacyAudit(assertSessionId(sessionId)))
    );

    unsubscribePrivacy = privacyManager.onChange((profiles) => {
      broadcast(IPC_CHANNELS.PRIVACY_STATE_CHANGED, profiles);
    });
  }

  return () => {
    unsubscribeProxy();
    unsubscribePrivacy();
  };
}
