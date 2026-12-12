import { describe, it, expect } from 'vitest';
import { applySessionScopedPolicies } from '../../src/main/security/sessionPolicyRegistry.js';

function createFakeSession() {
  const listeners = { 'will-download': [] };
  const state = {
    permissionRequest: undefined,
    permissionCheck: undefined,
    headerHandler: undefined,
  };
  return {
    listeners,
    state,
    on(event, fn) {
      (listeners[event] ||= []).push(fn);
    },
    removeListener(event, fn) {
      listeners[event] = (listeners[event] || []).filter((f) => f !== fn);
    },
    setPermissionRequestHandler(fn) {
      state.permissionRequest = fn;
    },
    setPermissionCheckHandler(fn) {
      state.permissionCheck = fn;
    },
    webRequest: {
      onBeforeSendHeaders(fn) {
        state.headerHandler = fn;
      },
    },
  };
}

describe('Embedded session policy idempotency', () => {
  it('registers session handlers once across repeated launches', () => {
    const session = createFakeSession();
    for (let i = 0; i < 5; i += 1) {
      applySessionScopedPolicies(session, {
        blockPermissions: true,
        restrictDownloads: true,
        sendGlobalPrivacyControl: true,
      });
    }

    expect(session.listeners['will-download']).toHaveLength(1);
    expect(typeof session.state.headerHandler).toBe('function');
    expect(typeof session.state.permissionRequest).toBe('function');
    expect(typeof session.state.permissionCheck).toBe('function');
  });

  it('removes the GPC header handler when the policy turns it off', () => {
    const session = createFakeSession();
    applySessionScopedPolicies(session, { sendGlobalPrivacyControl: true });
    expect(typeof session.state.headerHandler).toBe('function');

    applySessionScopedPolicies(session, { sendGlobalPrivacyControl: false });
    expect(session.state.headerHandler).toBe(null);
    expect(session.listeners['will-download']).toHaveLength(1);
  });

  it('clears permission handlers when blocking is disabled', () => {
    const session = createFakeSession();
    applySessionScopedPolicies(session, { blockPermissions: true });
    expect(typeof session.state.permissionRequest).toBe('function');

    applySessionScopedPolicies(session, { blockPermissions: false });
    expect(session.state.permissionRequest).toBe(null);
    expect(session.state.permissionCheck).toBe(null);
  });

  it('injects Sec-GPC through the registered header handler', () => {
    const session = createFakeSession();
    applySessionScopedPolicies(session, { sendGlobalPrivacyControl: true });

    let seen = null;
    session.state.headerHandler(
      { requestHeaders: { Accept: '*/*' } },
      (result) => {
        seen = result.requestHeaders;
      }
    );
    expect(seen['Sec-GPC']).toBe('1');
    expect(seen.Accept).toBe('*/*');
  });
});
