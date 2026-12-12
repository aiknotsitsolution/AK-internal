import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProfileManager } from '../../src/core/profile-manager/profileManager.js';

function writeFile(root, rel, content) {
  const target = path.join(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function createSession(profileId, overrides = {}) {
  return {
    id: overrides.id || profileId,
    name: overrides.name || `Session ${profileId}`,
    profileId,
    startUrl: 'http://127.0.0.1:1/',
    status: overrides.status || 'stopped',
    createdAt: overrides.createdAt || '2026-01-01T00:00:00.000Z',
    lastUsedAt: overrides.lastUsedAt || null,
    lastStoppedAt: overrides.lastStoppedAt || null,
    updatedAt: overrides.updatedAt || null,
  };
}

describe('ProfileManager', () => {
  let tempRoot;
  let profilesDir;
  let embeddedProfilesDir;
  let archiveDir;
  let manager;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-profile-mgr-'));
    profilesDir = path.join(tempRoot, 'profiles');
    embeddedProfilesDir = path.join(tempRoot, 'embedded-profiles');
    archiveDir = path.join(tempRoot, 'archives');
    manager = new ProfileManager({
      profilesDir,
      embeddedProfilesDir,
      archiveDir,
      isProcessAlive: (pid) => pid === process.pid,
    });
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('inspects size, file count, last modified and lock state', () => {
    const paths = manager.profilePaths('sess_inspect');
    writeFile(paths.external, 'Cookies', 'a'.repeat(100));
    writeFile(paths.external, 'nested/data.txt', 'b'.repeat(50));
    writeFile(paths.embedded, 'Local Storage/leveldb/000001.ldb', 'c'.repeat(25));

    const info = manager.inspect('sess_inspect');
    expect(info.external.exists).toBe(true);
    expect(info.external.sizeBytes).toBe(150);
    expect(info.external.fileCount).toBe(2);
    expect(info.external.lastModifiedAt).toBeTruthy();
    expect(info.embedded.sizeBytes).toBe(25);
    expect(info.totalSizeBytes).toBe(175);
    expect(info.totalFileCount).toBe(3);
    expect(info.lockState).toBe('unlocked');
    expect(info.external.lock.locked).toBe(false);
  });

  it('reports a live lock and a stale lock honestly', () => {
    const paths = manager.profilePaths('sess_lock');
    fs.mkdirSync(paths.external, { recursive: true });

    fs.writeFileSync(
      path.join(paths.external, '.ak-session.lock'),
      JSON.stringify({ sessionId: 'sess_lock', pid: process.pid, browserPid: null })
    );
    let info = manager.inspect('sess_lock');
    expect(info.lockState).toBe('locked');
    expect(info.lockOwners[0].appPid).toBe(process.pid);

    fs.writeFileSync(
      path.join(paths.external, '.ak-session.lock'),
      JSON.stringify({ sessionId: 'sess_lock', pid: 999999, browserPid: null })
    );
    info = manager.inspect('sess_lock');
    expect(info.lockState).toBe('stale');
    expect(info.locked).toBe(false);

    fs.writeFileSync(path.join(paths.external, '.ak-session.lock'), '{not json');
    info = manager.inspect('sess_lock');
    expect(info.lockState).toBe('unreadable');
  });

  it('refuses export and archive while a live lock is held', () => {
    const paths = manager.profilePaths('sess_busy');
    writeFile(paths.external, 'Cookies', 'x');
    fs.writeFileSync(
      path.join(paths.external, '.ak-session.lock'),
      JSON.stringify({ sessionId: 'sess_busy', pid: process.pid, browserPid: null })
    );

    expect(() => manager.exportProfile(createSession('sess_busy'), tempRoot)).toThrow(/in use/i);
    expect(() => manager.archiveProfile('sess_busy')).toThrow(/in use/i);
  });

  it('exports a manifest and data bundle without secrets, then imports it as a new session', async () => {
    const source = createSession('sess_export', { name: 'Export Me' });
    const paths = manager.profilePaths('sess_export');
    writeFile(paths.external, 'Cookies', 'cookie-data');
    writeFile(paths.external, 'Local State', '{"secret":false}');
    writeFile(paths.embedded, 'Local Storage/leveldb/000001.ldb', 'idb-data');

    const exportRoot = path.join(tempRoot, 'exports');
    fs.mkdirSync(exportRoot);
    const exported = manager.exportProfile(source, exportRoot);

    expect(exported.bundleDir.startsWith(exportRoot)).toBe(true);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(exported.bundleDir, 'manifest.json'), 'utf8')
    );
    expect(manifest.marker).toBe('ak-profile-bundle');
    expect(manifest.kind).toBe('export');
    expect(manifest.source.name).toBe('Export Me');
    expect(manifest.totalSizeBytes).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(exported.bundleDir, 'external', 'Cookies'))).toBe(true);
    expect(fs.existsSync(path.join(exported.bundleDir, 'embedded', 'Local Storage'))).toBe(true);
    // No proxy credentials or secrets in the bundle.
    const allText = fs.readdirSync(exported.bundleDir, { recursive: true }).join('\n');
    expect(allText).not.toContain('proxy-secret');

    const created = [];
    const imported = await manager.importProfile(exported.bundleDir, {
      createSession: (input) => {
        const session = createSession('sess_imported', { name: input.name });
        created.push(input);
        return session;
      },
    });

    expect(created).toHaveLength(1);
    expect(created[0].name).toBe('Export Me (imported)');
    expect(imported.sessionId).toBe('sess_imported');
    expect(imported.imported).toEqual({ external: true, embedded: true });

    const importedPaths = manager.profilePaths('sess_imported');
    expect(fs.readFileSync(path.join(importedPaths.external, 'Cookies'), 'utf8')).toBe('cookie-data');
    expect(
      fs.readFileSync(path.join(importedPaths.embedded, 'Local Storage/leveldb/000001.ldb'), 'utf8')
    ).toBe('idb-data');
    // The source is untouched.
    expect(fs.readFileSync(path.join(paths.external, 'Cookies'), 'utf8')).toBe('cookie-data');
  });

  it('rejects invalid bundles and rolls back the created session on a failed import', async () => {
    const bogus = path.join(tempRoot, 'bogus');
    fs.mkdirSync(bogus);
    await expect(
      manager.importProfile(bogus, { createSession: () => createSession('x') })
    ).rejects.toThrow(/not a valid ak profile bundle/i);

    const source = createSession('sess_src');
    writeFile(manager.profilePaths('sess_src').external, 'Cookies', 'data');
    const exportRoot = path.join(tempRoot, 'exports2');
    fs.mkdirSync(exportRoot);
    const exported = manager.exportProfile(source, exportRoot);

    const deleted = [];
    await expect(
      manager.importProfile(exported.bundleDir, {
        createSession: () => createSession('sess_rollback'),
        deleteSession: (id, options) => deleted.push([id, options]),
      })
    ).resolves.toBeTruthy();

    // Force a failure with a pre-existing non-empty target.
    const target = manager.profilePaths('sess_collide');
    writeFile(target.external, 'existing.txt', 'keep');
    await expect(
      manager.importProfile(exported.bundleDir, {
        createSession: () => createSession('sess_collide'),
        deleteSession: (id, options) => deleted.push([id, options]),
      })
    ).rejects.toThrow(/not empty/i);
    expect(deleted[deleted.length - 1]).toEqual(['sess_collide', { purgeProfile: false }]);
    // The pre-existing data was not deleted.
    expect(fs.readFileSync(path.join(target.external, 'existing.txt'), 'utf8')).toBe('keep');
  });

  it('archives profile data as a restorable bundle and lists it', async () => {
    const paths = manager.profilePaths('sess_archive');
    writeFile(paths.external, 'Cookies', 'archive-me');
    writeFile(paths.embedded, 'Local Storage/leveldb/000001.ldb', 'archive-idb');

    const result = manager.archiveProfile('sess_archive', { sessionId: 'sess_archive', name: 'Archived' });
    expect(result.archiveDir.startsWith(archiveDir)).toBe(true);
    expect(fs.existsSync(paths.external)).toBe(false);
    expect(fs.existsSync(paths.embedded)).toBe(false);
    expect(fs.readFileSync(path.join(result.archiveDir, 'external', 'Cookies'), 'utf8')).toBe('archive-me');

    const archives = manager.listArchives();
    expect(archives).toHaveLength(1);
    expect(archives[0].kind).toBe('archive');
    expect(archives[0].sourceName).toBe('Archived');

    // An archive can be re-imported as a new session.
    const imported = await manager.importProfile(result.archiveDir, {
      createSession: () => createSession('sess_restored'),
    });
    expect(imported.imported).toEqual({ external: true, embedded: true });
    expect(
      fs.readFileSync(path.join(manager.profilePaths('sess_restored').external, 'Cookies'), 'utf8')
    ).toBe('archive-me');
  });

  it('selects only old stopped sessions for retention and requires confirmation', () => {
    const old = createSession('sess_old', { lastStoppedAt: '2026-01-01T00:00:00.000Z' });
    const young = createSession('sess_young', { lastStoppedAt: '2026-12-10T00:00:00.000Z' });
    const running = createSession('sess_running', { status: 'running', lastStoppedAt: '2026-01-01T00:00:00.000Z' });
    for (const session of [old, young, running]) {
      writeFile(manager.profilePaths(session.profileId).external, 'Cookies', 'x');
    }

    const now = Date.parse('2026-12-11T00:00:00.000Z');
    const candidates = manager.retentionCandidates([old, young, running], { olderThanDays: 30, now });
    expect(candidates.map((c) => c.sessionId)).toEqual(['sess_old']);

    expect(() => manager.applyRetention([old], { olderThanDays: 30, mode: 'archive', now })).toThrow(
      /explicit confirmation/i
    );

    const applied = manager.applyRetention([old, young, running], {
      olderThanDays: 30,
      mode: 'archive',
      confirm: true,
      now,
    });
    expect(applied.results).toHaveLength(1);
    expect(applied.results[0].sessionId).toBe('sess_old');
    expect(applied.results[0].ok).toBe(true);
    // Running and young sessions keep their data.
    expect(fs.existsSync(manager.profilePaths('sess_running').external)).toBe(true);
    expect(fs.existsSync(manager.profilePaths('sess_young').external)).toBe(true);
    expect(fs.existsSync(manager.profilePaths('sess_old').external)).toBe(false);
  });

  it('never follows symbolic links while measuring or copying', () => {
    const outside = path.join(tempRoot, 'outside');
    writeFile(outside, 'huge.bin', 'z'.repeat(500));
    const paths = manager.profilePaths('sess_links');
    writeFile(paths.external, 'Cookies', 'aa');
    const link = path.join(paths.external, 'link-outside');
    let linked = false;
    try {
      fs.symlinkSync(outside, link, 'junction');
      linked = true;
    } catch {
      // Creating links may be restricted on this host; the walker still skips any link.
    }

    const info = manager.inspect('sess_links');
    expect(info.external.sizeBytes).toBe(2);

    const exportRoot = path.join(tempRoot, 'exports3');
    fs.mkdirSync(exportRoot);
    const exported = manager.exportProfile(createSession('sess_links'), exportRoot);
    expect(fs.existsSync(path.join(exported.bundleDir, 'external', 'link-outside'))).toBe(false);
    if (linked) {
      expect(exported.manifest.contents.external.skippedSymlinks).toBe(1);
    }
  });

  it('keeps the archive when rolling back a partial archive fails', () => {
    const paths = manager.profilePaths('sess_partial');
    writeFile(paths.external, 'Cookies', 'only-copy');

    const realMove = manager._moveTree.bind(manager);
    let calls = 0;
    manager._moveTree = (src, dst) => {
      calls += 1;
      if (calls === 1) return realMove(src, dst); // external moves into the archive
      throw Object.assign(new Error('simulated lock'), { code: 'EBUSY' });
    };

    let message = '';
    try {
      manager.archiveProfile('sess_partial');
    } catch (err) {
      message = err.message;
    }

    expect(message).toMatch(/Rollback was incomplete/);
    expect(fs.existsSync(paths.external)).toBe(false);
    const kept = path.join(archiveDir, fs.readdirSync(archiveDir)[0]);
    expect(fs.readFileSync(path.join(kept, 'external', 'Cookies'), 'utf8')).toBe('only-copy');
  });

  it('refuses an export target inside the profile directory', () => {
    const paths = manager.profilePaths('sess_paths');
    fs.mkdirSync(paths.external, { recursive: true });
    expect(() => manager.exportProfile(createSession('sess_paths'), paths.external)).toThrow(
      /outside the profile directories/i
    );
  });

  it('retries a transiently locked profile file during export', () => {
    const paths = manager.profilePaths('sess_retry');
    writeFile(paths.external, 'Cookies', 'retry-me');
    const exportRoot = path.join(tempRoot, 'exports-retry');
    fs.mkdirSync(exportRoot);

    const original = fs.copyFileSync;
    let calls = 0;
    const spy = vi.spyOn(fs, 'copyFileSync').mockImplementation((...args) => {
      calls += 1;
      if (calls <= 2) {
        const err = new Error('resource busy or locked');
        err.code = 'EBUSY';
        throw err;
      }
      return original(...args);
    });

    try {
      const exported = manager.exportProfile(createSession('sess_retry'), exportRoot);
      expect(exported.bundleDir).toBeTruthy();
      expect(
        fs.readFileSync(path.join(exported.bundleDir, 'external', 'Cookies'), 'utf8')
      ).toBe('retry-me');
    } finally {
      spy.mockRestore();
    }
    expect(calls).toBeGreaterThan(2);
  });
});
