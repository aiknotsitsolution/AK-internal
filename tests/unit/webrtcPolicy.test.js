import { describe, it, expect } from 'vitest';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { runWebRtcAudit } from '../../src/core/privacy-manager/checks/webrtcAudit.js';
import { WEBRTC_POLICIES } from '../../src/core/privacy-manager/privacyPolicy.js';

function createFakeContext() {
  const listeners = {};
  return {
    pages: () => [],
    on: (event, fn) => {
      (listeners[event] ||= []).push(fn);
    },
    route: async () => {},
    clearPermissions: async () => {},
    browser: () => ({ process: () => ({ pid: 4321 }) }),
    close: async () => {
      for (const fn of listeners.close || []) fn();
    },
  };
}

function captureLaunch() {
  const captured = [];
  const worker = new LocalPlaywrightWorker({
    chromiumLauncher: {
      launchPersistentContext: async (_dir, options) => {
        captured.push(options);
        return createFakeContext();
      },
    },
    terminateProcessTree: async () => {},
    isProcessAlive: () => false,
  });
  return { worker, captured };
}

describe('External WebRTC launch policy', () => {
  it('passes the real Chromium switch, not the non-existent force variant', async () => {
    const { worker, captured } = captureLaunch();
    await worker.launch({
      profileDir: 'C:/tmp/profile-a',
      privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
    });

    expect(captured[0].args).toContain(
      `--webrtc-ip-handling-policy=${WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP}`
    );
    expect(captured[0].args.some((arg) => arg.includes('force-webrtc-ip-handling-policy'))).toBe(
      false
    );
    // Headed launch keeps the default engine.
    expect(captured[0].channel).toBe(undefined);
    await worker.close();
  });

  it('uses the full Chromium channel for headless sessions with a non-default policy', async () => {
    const { worker, captured } = captureLaunch();
    await worker.launch({
      profileDir: 'C:/tmp/profile-headless',
      headless: true,
      privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
    });

    expect(captured[0].headless).toBe(true);
    expect(captured[0].channel).toBe('chromium');
    await worker.close();
  });

  it('preserves an explicit executable path and the default policy without a channel', async () => {
    const withExecutable = captureLaunch();
    await withExecutable.worker.launch({
      profileDir: 'C:/tmp/profile-exe',
      headless: true,
      executablePath: 'C:/custom/chrome.exe',
      privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
    });
    expect(withExecutable.captured[0].channel).toBe(undefined);
    expect(withExecutable.captured[0].executablePath).toBe('C:/custom/chrome.exe');
    await withExecutable.worker.close();

    const defaultPolicy = captureLaunch();
    await defaultPolicy.worker.launch({
      profileDir: 'C:/tmp/profile-default',
      headless: true,
      privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.DEFAULT },
    });
    expect(defaultPolicy.captured[0].channel).toBe(undefined);
    await defaultPolicy.worker.close();
  });

  it('maps the partial policy and omits the switch for the engine default', async () => {
    const { worker, captured } = captureLaunch();
    await worker.launch({
      profileDir: 'C:/tmp/profile-b',
      privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.PUBLIC_INTERFACE_ONLY },
    });
    await worker.close();

    expect(captured[0].args).toContain(
      `--webrtc-ip-handling-policy=${WEBRTC_POLICIES.PUBLIC_INTERFACE_ONLY}`
    );

    const second = captureLaunch();
    await second.worker.launch({
      profileDir: 'C:/tmp/profile-c',
      privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.DEFAULT },
    });
    await second.worker.close();

    expect(second.captured[0].args.some((arg) => arg.includes('webrtc-ip-handling-policy'))).toBe(
      false
    );
  });
});

describe('External permission launch policy', () => {
  it('auto-denies prompts by default and omits the switch when blocking is disabled', async () => {
    const enabled = captureLaunch();
    await enabled.worker.launch({
      profileDir: 'C:/tmp/perm-a',
      privacyOptions: { blockPermissions: true },
    });
    expect(enabled.captured[0].args).toContain('--deny-permission-prompts');
    await enabled.worker.close();

    const disabled = captureLaunch();
    await disabled.worker.launch({
      profileDir: 'C:/tmp/perm-b',
      privacyOptions: { blockPermissions: false },
    });
    expect(disabled.captured[0].args).not.toContain('--deny-permission-prompts');
    await disabled.worker.close();
  });
});

describe('WebRTC audit honesty', () => {
  it('never reports external mitigation as verified without ICE evidence', () => {
    const audit = runWebRtcAudit({
      policy: { webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
      runtimeMode: 'external',
      runtimeHealth: { running: true, webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
    });

    expect(audit.status).toBe('unverified');
    expect(audit.mitigationStatus).toBe('unverified');
    expect(audit.policyReadBack).toBe(false);
    expect(audit.iceTested).toBe(false);
    expect(audit.externalMitigationVerified).toBe(false);
    expect(audit.runtimeRunning).toBe(true);
  });

  it('accepts an embedded read-back as policy verification but still flags no ICE test', () => {
    const audit = runWebRtcAudit({
      policy: { webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
      runtimeMode: 'embedded',
      runtimeHealth: { running: true, webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
    });

    expect(audit.status).toBe('pass');
    expect(audit.mitigationStatus).toBe('verified');
    expect(audit.policyReadBack).toBe(true);
    expect(audit.verificationBasis).toBe('engine_policy_readback');
    expect(audit.iceTested).toBe(false);
  });

  it('reports an unrestricted or mismatched read-back as failed', () => {
    const unrestricted = runWebRtcAudit({
      policy: { webRtcPolicy: WEBRTC_POLICIES.DEFAULT },
      runtimeMode: 'embedded',
      runtimeHealth: { running: true, webRtcPolicy: WEBRTC_POLICIES.DEFAULT },
    });
    expect(unrestricted.status).toBe('fail');
    expect(unrestricted.mitigationStatus).toBe('failed');

    const mismatch = runWebRtcAudit({
      policy: { webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
      runtimeMode: 'embedded',
      runtimeHealth: { running: true, webRtcPolicy: WEBRTC_POLICIES.DEFAULT },
    });
    expect(mismatch.status).toBe('fail');
    expect(mismatch.mitigationStatus).toBe('failed');
  });
});
