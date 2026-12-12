import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { DEFAULT_SETTINGS } from '../../src/shared/validation/settings.js';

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

describe('Settings persistence and reset', () => {
  let tempRoot;
  let dbPath;
  let storage;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-settings-'));
    dbPath = path.join(tempRoot, 'ak-internal.db');
    storage = initializeStorage({ dbPath, profilesDir: path.join(tempRoot, 'profiles') });
  });

  afterEach(() => {
    storage.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('persists the new settings keys across a restart', () => {
    storage.settings.update({
      automationStepTimeoutMs: 45000,
      monitoringSampleIntervalMs: 3000,
      monitoringRetentionDays: 14,
      logRetentionDays: 30,
      logMaxTotalMb: 120,
      backupRetentionCount: 8,
      backupIncludeProfiles: true,
    });

    const loaded = storage.settings.getAll();
    expect(loaded.automationStepTimeoutMs).toBe(45000);
    expect(loaded.monitoringSampleIntervalMs).toBe(3000);
    expect(loaded.logRetentionDays).toBe(30);
    expect(loaded.backupIncludeProfiles).toBe(true);

    storage.close();
    storage = initializeStorage({ dbPath, profilesDir: path.join(tempRoot, 'profiles') });
    const afterRestart = storage.settings.getAll();
    expect(afterRestart.automationStepTimeoutMs).toBe(45000);
    expect(afterRestart.backupRetentionCount).toBe(8);
    expect(afterRestart.backupIncludeProfiles).toBe(true);
  });

  it('resets every setting to its default', () => {
    storage.settings.update({ maxConcurrentSessions: 2, logRetentionDays: 60 });
    expect(storage.settings.getAll().logRetentionDays).toBe(60);

    const reset = storage.settings.reset();
    expect(reset).toEqual(DEFAULT_SETTINGS);
    expect(storage.settings.getAll()).toEqual(DEFAULT_SETTINGS);
  });

  it('applies a reset to the live SessionManager guardrails', () => {
    const manager = new SessionManager({
      profilesDir: path.join(tempRoot, 'profiles'),
      embeddedProfilesDir: path.join(tempRoot, 'embedded-profiles'),
      sessionRepository: storage.sessions,
      settingsRepository: storage.settings,
      createWorker: () => fakeWorker(),
    });

    manager.updateSettings({ maxConcurrentSessions: 2, defaultHeadless: true });
    expect(manager.getSettings().maxConcurrentSessions).toBe(2);
    expect(manager._maxConcurrentSessions).toBe(2);
    expect(manager._defaultHeadless).toBe(true);

    const reset = manager.resetSettings();
    expect(reset).toEqual(DEFAULT_SETTINGS);
    expect(manager._maxConcurrentSessions).toBe(DEFAULT_SETTINGS.maxConcurrentSessions);
    expect(manager._defaultHeadless).toBe(DEFAULT_SETTINGS.defaultHeadless);
  });
});
