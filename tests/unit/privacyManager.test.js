import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/core/storage/database.js';
import { runMigrations } from '../../src/core/storage/migrations.js';
import { createPrivacyRepository } from '../../src/core/storage/repositories/privacyRepository.js';
import { PrivacyManager } from '../../src/core/privacy-manager/privacyManager.js';
import { PRIVACY_STATUS, WEBRTC_POLICIES, validatePrivacyPolicy } from '../../src/core/privacy-manager/privacyPolicy.js';

describe('Phase 4C Browser Privacy Manager & SQLite v3 persistence', () => {
  let tempDir;
  let db;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-priv-unit-'));
    db = openDatabase(path.join(tempDir, 'privacy.db'));
    runMigrations(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('validates standard privacy policies and rejects random fingerprint spoofing', () => {
    const valid = validatePrivacyPolicy({
      blockPermissions: true,
      restrictDownloads: true,
      webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP,
      sendGlobalPrivacyControl: true,
    });
    expect(valid.valid).toBe(true);
    expect(valid.value.randomizeFingerprint).toBe(false);

    const invalidSpoof = validatePrivacyPolicy({ randomizeFingerprint: true });
    expect(invalidSpoof.valid).toBe(false);
    expect(invalidSpoof.error).toMatch(/Random fingerprint spoofing/i);

    expect(validatePrivacyPolicy({ webRtcPolicy: 'invalid_mode' }).valid).toBe(false);
  });

  it('persists privacy profiles, runs honest diagnostics across checks & fingerprint surfaces, and cleans up safely', () => {
    const repo = createPrivacyRepository(db);
    const profilesDir = path.join(tempDir, 'profiles');
    const embeddedDir = path.join(tempDir, 'embedded-profiles');

    const mgr = new PrivacyManager({
      privacyRepository: repo,
      profilesDir,
      embeddedProfilesDir: embeddedDir,
    });

    const configured = mgr.configurePrivacy('s1', {
      webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP,
      restrictDownloads: true,
      sendGlobalPrivacyControl: true,
    });
    expect(configured.policy.webRtcPolicy).toBe(WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP);

    const launchOpts = mgr.getLaunchOptions('s1');
    expect(launchOpts.randomizeFingerprint).toBe(false);
    expect(launchOpts.blockPermissions).toBe(true);

    const session = { id: 's1', name: 'Session One', profileId: 's1' };
    const audit = mgr.runAudit({
      session,
      allSessions: [session],
      runtimeMode: 'embedded',
      runtimeHealth: { running: true, webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
      proxyBinding: {
        sessionId: 's1',
        providerId: 'tor',
        proxyType: 'tor',
        protocol: 'socks5',
        server: 'socks5://127.0.0.1:9050',
        policy: { proxyRequired: true, allowDirectFallback: false },
        status: 'verified',
        lastVerifiedIp: '198.51.100.88',
      },
      egressComparison: {
        sessions: [{ sessionId: 's1', sharedWithSessionIds: [] }],
      },
    });

    expect(audit.overallStatus).toBe('pass_with_limitations');
    expect(audit.randomizeFingerprint).toBe(false);
    expect(audit.checks.permissions.status).toBe('pass');
    expect(audit.checks.storageIsolation.separateEngineDirs).toBe(true);
    expect(audit.checks.webrtc.status).toBe('pass');
    expect(audit.checks.networkExposure.dnsPosture).toBe('tor_remote_onion_dns_expected');
    expect(audit.fingerprintSurfaces.length).toBeGreaterThanOrEqual(8);

    const reloaded = repo.getBySessionId('s1');
    expect(reloaded.status).toBe(PRIVACY_STATUS.AUDITED_PASS_WITH_LIMITATIONS);
    expect(reloaded.lastAudit.sessionId).toBe('s1');

    mgr.cleanupForDeletedSession('s1');
    expect(repo.getBySessionId('s1')).toBe(null);
  });
});
