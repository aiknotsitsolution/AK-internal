// Session-scoped security handlers for embedded browser sessions.
// Kept free of Electron imports so the registration logic can be unit tested.
//
// session.fromPath() returns the same cached Session for a profile path, so a
// repeated launch would otherwise accumulate will-download listeners and
// webRequest header hooks. Handlers are registered once per policy signature.

const appliedSessionPolicies = new WeakMap();

export function disposeSessionPolicies(embSession, state) {
  if (!embSession || !state) return;
  try {
    if (state.downloadHandler) {
      embSession.removeListener('will-download', state.downloadHandler);
    }
  } catch {
    // Ignore teardown errors; the session may already be gone.
  }
  try {
    embSession.webRequest?.onBeforeSendHeaders(null);
  } catch {
    // Ignore teardown errors.
  }
  try {
    embSession.setPermissionRequestHandler(null);
    embSession.setPermissionCheckHandler(null);
  } catch {
    // Ignore teardown errors.
  }
}

/**
 * Apply session-scoped privacy handlers, replacing any previous registration
 * only when the effective policy changes.
 * @param {object} embSession Electron Session-like object
 * @param {{blockPermissions?: boolean, restrictDownloads?: boolean, sendGlobalPrivacyControl?: boolean}} options
 * @returns {boolean} true when handlers were (re)registered
 */
export function applySessionScopedPolicies(embSession, options = {}) {
  if (!embSession) return false;

  const blockPermissions = options.blockPermissions !== false;
  const restrictDownloads = options.restrictDownloads !== false;
  const sendGpc = options.sendGlobalPrivacyControl !== false;
  const signature = JSON.stringify({ blockPermissions, restrictDownloads, sendGpc });

  const previous = appliedSessionPolicies.get(embSession);
  if (previous && previous.signature === signature) {
    return false;
  }

  disposeSessionPolicies(embSession, previous);
  const state = { signature, downloadHandler: null };

  if (blockPermissions) {
    embSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
    embSession.setPermissionCheckHandler(() => false);
  }

  if (restrictDownloads) {
    state.downloadHandler = (event) => {
      event.preventDefault();
    };
    embSession.on('will-download', state.downloadHandler);
  }

  if (sendGpc && embSession.webRequest) {
    embSession.webRequest.onBeforeSendHeaders((details, callback) => {
      callback({
        requestHeaders: {
          ...details.requestHeaders,
          'Sec-GPC': '1',
        },
      });
    });
  }

  appliedSessionPolicies.set(embSession, state);
  return true;
}
