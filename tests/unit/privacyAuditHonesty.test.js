import { describe, it, expect } from 'vitest';
import { runPermissionAudit } from '../../src/core/privacy-manager/checks/permissionAudit.js';
import { runNetworkExposureAudit } from '../../src/core/privacy-manager/checks/networkExposureAudit.js';
import { PrivacyManager } from '../../src/core/privacy-manager/privacyManager.js';
import { PRIVACY_STATUS } from '../../src/core/privacy-manager/privacyPolicy.js';

describe('Privacy audit honesty', () => {
  it('never claims permission denial for the external engine', () => {
    const embedded = runPermissionAudit({
      policy: { blockPermissions: true },
      runtimeMode: 'embedded',
    });
    expect(embedded.permissionDenialEnforced).toBe(true);
    expect(embedded.gpcHeaderOnly).toBe(true);

    const external = runPermissionAudit({
      policy: { blockPermissions: true },
      runtimeMode: 'external',
    });
    expect(external.permissionDenialEnforced).toBe(false);
    expect(external.externalPromptAutoDeny).toBe(true);
    expect(external.notes.join(' ')).toMatch(/auto-deny/i);
  });

  it('separates acknowledged direct routing from an unrecorded decision', () => {
    const unacknowledged = runNetworkExposureAudit({
      binding: null,
      policy: { directConnectivityAcknowledged: false },
    });
    expect(unacknowledged.directDecision).toBe('unacknowledged');
    expect(unacknowledged.status).toBe('warn');

    const acknowledged = runNetworkExposureAudit({
      binding: null,
      policy: { directConnectivityAcknowledged: true },
    });
    expect(acknowledged.directDecision).toBe('acknowledged');
    expect(acknowledged.status).toBe('warn');

    const proxied = runNetworkExposureAudit({
      binding: {
        sessionId: 's1',
        server: 'http://127.0.0.1:3128',
        providerId: 'manual',
        proxyType: 'datacenter',
        protocol: 'http',
        status: 'verified',
        lastVerifiedIp: '198.51.100.9',
        policy: { proxyRequired: true, allowDirectFallback: false },
      },
      policy: {},
    });
    expect(proxied.directDecision).toBe('not_applicable');
  });

  it('persists a limited pass as audited_pass_with_limitations, not audited_pass', () => {
    const manager = new PrivacyManager({ profilesDir: '/tmp/p', embeddedProfilesDir: '/tmp/e' });
    const session = { id: 's1', name: 'S', profileId: 's1', profileDir: '/tmp/p/s1' };

    const audit = manager.runAudit({
      session,
      allSessions: [session],
      runtimeMode: 'embedded',
      runtimeHealth: { running: true, webRtcPolicy: 'disable_non_proxied_udp' },
      proxyBinding: {
        sessionId: 's1',
        server: 'http://127.0.0.1:3128',
        providerId: 'manual',
        proxyType: 'datacenter',
        protocol: 'http',
        status: 'verified',
        lastVerifiedIp: '198.51.100.9',
        policy: { proxyRequired: true, allowDirectFallback: false },
      },
      egressComparison: { sessions: [] },
    });

    expect(audit.overallStatus).toBe('pass_with_limitations');
    expect(manager.getProfile('s1').status).toBe(PRIVACY_STATUS.AUDITED_PASS_WITH_LIMITATIONS);
  });
});
