import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { ProfileLockManager } from '../../src/core/session-manager/profileLock.js';

function fakeWorker() {
  return {
    async launch() {
      return { pid: 4242, startedAt: new Date().toISOString() };
    },
    async close() {},
    onUnexpectedExit: () => () => {},
    getHealth: () => ({ running: true, pid: 4242 }),
  };
}

describe('Profile purge on session deletion', () => {
  let tempRoot;
  let profilesDir;
  let embeddedProfilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-purge-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    embeddedProfilesDir = path.join(tempRoot, 'embedded-profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function createManager() {
    return new SessionManager({
      profilesDir,
      embeddedProfilesDir,
      sessionsFile,
      createWorker: () => fakeWorker(),
    });
  }

  function seedProfileData(session) {
    const external = path.join(profilesDir, session.profileId);
    const embedded = path.join(embeddedProfilesDir, session.profileId);
    fs.mkdirSync(external, { recursive: true });
    fs.mkdirSync(embedded, { recursive: true });
    fs.writeFileSync(path.join(external, 'Cookies'), 'test-cookie-data');
    fs.writeFileSync(path.join(embedded, 'Local Storage'), 'test-storage-data');
    return { external, embedded };
  }

  it('keeps both profile directories on normal metadata deletion', () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Keep profile' });
    const dirs = seedProfileData(session);

    const result = manager.deleteSession(session.id);

    expect(result.profilePreserved).toBe(true);
    expect(result.purgedDirs).toEqual([]);
    expect(fs.existsSync(dirs.external)).toBe(true);
    expect(fs.existsSync(dirs.embedded)).toBe(true);
  });

  it('permanently removes only the target session directories when purging', () => {
    const manager = createManager();
    const target = manager.createSession({ name: 'Purge me' });
    const other = manager.createSession({ name: 'Keep me' });
    const targetDirs = seedProfileData(target);
    const otherDirs = seedProfileData(other);

    const result = manager.deleteSession(target.id, { purgeProfile: true });

    expect(result.profilePreserved).toBe(false);
    expect(result.purgedDirs).toHaveLength(2);
    expect(fs.existsSync(targetDirs.external)).toBe(false);
    expect(fs.existsSync(targetDirs.embedded)).toBe(false);
    expect(fs.existsSync(otherDirs.external)).toBe(true);
    expect(fs.existsSync(otherDirs.embedded)).toBe(true);
    expect(manager.getSession(target.id)).toBe(null);
    expect(manager.getSession(other.id)).not.toBe(null);
  });

  it('refuses to purge a profile that a live process still owns', () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Locked profile' });
    const dirs = seedProfileData(session);

    const owner = new ProfileLockManager();
    const lock = owner.acquire(dirs.external, 'other-owner');
    try {
      expect(() => manager.deleteSession(session.id, { purgeProfile: true })).toThrow(
        /already in use/i
      );
      // Failure happens before metadata deletion.
      expect(manager.getSession(session.id)).not.toBe(null);
      expect(fs.existsSync(dirs.external)).toBe(true);
    } finally {
      lock.release();
    }
  });

  it('refuses to purge while the session is running', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Running profile' });
    await manager.startSession(session.id, { confirmDirect: true });

    expect(() => manager.deleteSession(session.id, { purgeProfile: true })).toThrow(
      /Cannot delete active session/i
    );

    await manager.stopSession(session.id);
  });

  it('refuses to purge a path outside the managed profile roots', () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Path guard' });
    seedProfileData(session);
    const originalProfileId = session.profileId;
    manager._sessions.get(session.id).profileId = '..';

    expect(() => manager.deleteSession(session.id, { purgeProfile: true })).toThrow(
      /outside the managed profile directories/i
    );
    expect(manager.getSession(session.id)).not.toBe(null);

    manager._sessions.get(session.id).profileId = originalProfileId;
    manager.deleteSession(session.id);
  });

  it('archives profile data as a restorable bundle instead of deleting it', () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Archive me' });
    const dirs = seedProfileData(session);

    const result = manager.deleteSession(session.id, { archiveProfile: true });

    expect(result.profilePreserved).toBe(true);
    expect(result.purgedDirs).toEqual([]);
    expect(result.archivedDirs).toHaveLength(1);
    expect(fs.existsSync(dirs.external)).toBe(false);
    expect(fs.existsSync(dirs.embedded)).toBe(false);

    const archiveDir = result.archivedDirs[0];
    expect(fs.readFileSync(path.join(archiveDir, 'external', 'Cookies'), 'utf8')).toBe(
      'test-cookie-data'
    );
    expect(fs.readFileSync(path.join(archiveDir, 'embedded', 'Local Storage'), 'utf8')).toBe(
      'test-storage-data'
    );
    expect(manager.getProfileStorageSummary().archiveCount).toBe(1);
  });

  it('inspects, exports and imports a profile round trip into a new session', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Round trip' });
    seedProfileData(session);

    const inspection = manager.inspectSessionProfile(session.id);
    expect(inspection.totalSizeBytes).toBeGreaterThan(0);
    expect(inspection.external.fileCount).toBe(1);
    expect(inspection.lockState).toBe('unlocked');

    const exportRoot = path.join(tempRoot, 'export-target');
    fs.mkdirSync(exportRoot);
    const exported = manager.exportSessionProfile(session.id, exportRoot);
    expect(exported.bundleDir).toContain('ak-profile-Round-trip');

    const imported = await manager.importSessionProfile(exported.bundleDir);
    expect(imported.sessionId).not.toBe(session.id);
    expect(imported.imported).toEqual({ external: true, embedded: true });

    const importedSession = manager.getSession(imported.sessionId);
    expect(importedSession.name).toBe('Round trip (imported)');
    expect(
      fs.readFileSync(path.join(profilesDir, importedSession.profileId, 'Cookies'), 'utf8')
    ).toBe('test-cookie-data');
    expect(
      fs.readFileSync(
        path.join(embeddedProfilesDir, importedSession.profileId, 'Local Storage'),
        'utf8'
      )
    ).toBe('test-storage-data');
    // The source session and its data are untouched.
    expect(fs.existsSync(path.join(profilesDir, session.profileId, 'Cookies'))).toBe(true);
  });

  it('refuses profile export while the session is running', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Running export' });
    seedProfileData(session);
    await manager.startSession(session.id, { confirmDirect: true });

    expect(() => manager.exportSessionProfile(session.id, tempRoot)).toThrow(/Stop session/);

    await manager.stopSession(session.id);
  });

  it('applies retention only to old stopped profiles and only with confirmation', async () => {
    const manager = createManager();
    const oldSession = manager.createSession({ name: 'Old profile' });
    const youngSession = manager.createSession({ name: 'Young profile' });
    seedProfileData(oldSession);
    seedProfileData(youngSession);
    manager._sessions.get(oldSession.id).lastUsedAt = '2026-01-01T00:00:00.000Z';

    const preview = manager.previewProfileRetention({ olderThanDays: 30 });
    expect(preview.map((c) => c.sessionId)).toContain(oldSession.id);
    expect(preview.map((c) => c.sessionId)).not.toContain(youngSession.id);

    await expect(
      manager.applyProfileRetention({ olderThanDays: 30, mode: 'archive', confirm: false })
    ).rejects.toThrow(/confirmation/);

    const applied = await manager.applyProfileRetention({
      olderThanDays: 30,
      mode: 'archive',
      confirm: true,
    });
    expect(applied.results.some((r) => r.sessionId === oldSession.id && r.ok)).toBe(true);
    expect(fs.existsSync(path.join(profilesDir, oldSession.profileId))).toBe(false);
    expect(fs.existsSync(path.join(profilesDir, youngSession.profileId))).toBe(true);
    // Metadata is kept for both sessions.
    expect(manager.getSession(oldSession.id)).not.toBe(null);
    expect(manager.getSession(youngSession.id)).not.toBe(null);
  });
});
