import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/core/storage/database.js';
import { runMigrations } from '../../src/core/storage/migrations.js';
import { createSessionRepository } from '../../src/core/storage/repositories/sessionRepository.js';
import { createSettingsRepository } from '../../src/core/storage/repositories/settingsRepository.js';
import { DEFAULT_SETTINGS } from '../../src/shared/validation/settings.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

describe('SessionRepository & SettingsRepository', () => {
  let tempDir;
  let db;
  let sessionRepo;
  let settingsRepo;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-repo-test-'));
    db = openDatabase(path.join(tempDir, 'test.db'));
    runMigrations(db);
    sessionRepo = createSessionRepository(db);
    settingsRepo = createSettingsRepository(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('supports full session CRUD and rejects duplicate IDs or deleting active sessions', () => {
    const created = sessionRepo.create({
      id: 'sess_crud_1',
      name: 'CRUD One',
      profileId: 'sess_crud_1',
      profileDir: path.join(tempDir, 'profiles', 'sess_crud_1'),
      startUrl: 'https://example.com',
      proxy: { server: 'http://127.0.0.1:8080', username: 'u', password: 'secret' },
    });

    expect(created.id).toBe('sess_crud_1');
    expect(created.proxy).toEqual({ server: 'http://127.0.0.1:8080', hasAuth: true, bypass: '' });
    expect(sessionRepo.getById('sess_crud_1').name).toBe('CRUD One');
    expect(sessionRepo.listAll()).toHaveLength(1);

    // Duplicate ID rejected
    expect(() =>
      sessionRepo.create({
        id: 'sess_crud_1',
        name: 'Dup',
        profileId: 'sess_crud_1',
        profileDir: path.join(tempDir, 'profiles', 'sess_crud_1'),
      })
    ).toThrow(/already exists/);

    // Update metadata
    const updated = sessionRepo.updateMetadata('sess_crud_1', {
      name: 'CRUD Renamed',
      startUrl: 'https://example.org',
    });
    expect(updated.name).toBe('CRUD Renamed');
    expect(updated.startUrl).toBe('https://example.org');

    // Active-session deletion rejected
    sessionRepo.updateStatus('sess_crud_1', { status: SESSION_STATUS.RUNNING });
    expect(() => sessionRepo.deleteById('sess_crud_1')).toThrow(/Cannot delete active session/);

    // Reconcile stale running state -> error (not a clean stop), then delete cleanly
    expect(sessionRepo.reconcileRuntimeStates()).toBe(1);
    expect(sessionRepo.getById('sess_crud_1').status).toBe(SESSION_STATUS.ERROR);
    expect(sessionRepo.deleteById('sess_crud_1')).toBe(true);
    expect(sessionRepo.getById('sess_crud_1')).toBe(null);
  });

  it('handles corrupted proxy_config JSON gracefully without failing listAll', () => {
    sessionRepo.create({
      id: 'sess_corrupt_proxy',
      name: 'Corrupt Proxy Row',
      profileId: 'sess_corrupt_proxy',
      profileDir: path.join(tempDir, 'profiles', 'sess_corrupt_proxy'),
    });
    db.prepare('UPDATE sessions SET proxy_config = ? WHERE session_id = ?').run(
      '{bad-json',
      'sess_corrupt_proxy'
    );

    const rows = sessionRepo.listAll();
    expect(rows).toHaveLength(1);
    expect(rows[0].proxy).toBe(null);
  });

  it('persists validated settings, provides defaults, and rejects invalid updates', () => {
    expect(settingsRepo.getAll()).toEqual(DEFAULT_SETTINGS);

    const updated = settingsRepo.update({
      maxConcurrentSessions: 3,
      defaultHeadless: true,
      defaultStartUrl: 'https://example.com',
    });
    expect(updated).toEqual({
      ...DEFAULT_SETTINGS,
      maxConcurrentSessions: 3,
      defaultHeadless: true,
      defaultStartUrl: 'https://example.com/',
    });
    expect(settingsRepo.get('maxConcurrentSessions')).toBe(3);

    expect(() => settingsRepo.update({ egressCheckUrl: 'ftp://bad.local' })).toThrow(/valid http/i);
    expect(() => settingsRepo.update({ egressFallbackUrl: 'javascript:alert(1)' })).toThrow(
      /valid http/i
    );

    expect(() => settingsRepo.update({ maxConcurrentSessions: 0 })).toThrow(/integer between/);
    expect(() => settingsRepo.update({ maxConcurrentSessions: 99 })).toThrow(/integer between/);
    expect(() => settingsRepo.update({ defaultHeadless: 'yes' })).toThrow(/boolean/);
    expect(() => settingsRepo.update({ defaultStartUrl: 'file:///C:/secret' })).toThrow(
      /Only http/
    );
    expect(() => settingsRepo.update({ unknownKey: 123 })).toThrow(/Unknown setting/);
  });
});
