import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/core/storage/database.js';
import { migrateSessionsJson, runMigrations } from '../../src/core/storage/migrations.js';
import { createSessionRepository } from '../../src/core/storage/repositories/sessionRepository.js';

describe('Legacy sessions.json -> SQLite migration', () => {
  let tempDir;
  let profilesDir;
  let dbPath;
  let jsonPath;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-mig-test-'));
    profilesDir = path.join(tempDir, 'profiles');
    dbPath = path.join(tempDir, 'ak-internal.db');
    jsonPath = path.join(tempDir, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('migrates valid sessions idempotently, strips credentials, and preserves original JSON', () => {
    const legacyData = [
      {
        id: 'sess_legacy_01',
        name: 'Legacy Profile One',
        profileId: 'sess_legacy_01',
        startUrl: 'https://example.com/',
        proxy: {
          server: 'http://127.0.0.1:8080',
          username: 'legacy-user-secret',
          password: 'legacy-pass-secret',
          bypass: 'localhost',
        },
        createdAt: '2026-12-09T10:00:00.000Z',
        lastStartedAt: '2026-12-09T10:05:00.000Z',
        lastStoppedAt: '2026-12-09T10:10:00.000Z',
      },
    ];
    const originalContent = JSON.stringify(legacyData, null, 2);
    fs.writeFileSync(jsonPath, originalContent, 'utf8');

    const db = openDatabase(dbPath);
    try {
      runMigrations(db);
      const repo = createSessionRepository(db);

      // Pre-existing record with same ID tests duplicate prevention even on first migration run.
      const res1 = migrateSessionsJson(db, { jsonFilePath: jsonPath, profilesDir });
      expect(res1).toEqual({ status: 'migrated', imported: 1, skipped: 0 });

      // Second run is idempotent.
      const res2 = migrateSessionsJson(db, { jsonFilePath: jsonPath, profilesDir });
      expect(res2).toEqual({ status: 'already_migrated', imported: 0, skipped: 0 });

      const all = repo.listAll();
      expect(all).toHaveLength(1);
      expect(all[0].id).toBe('sess_legacy_01');
      expect(all[0].name).toBe('Legacy Profile One');
      expect(all[0].status).toBe('stopped');
      expect(all[0].proxy).toEqual({
        server: 'http://127.0.0.1:8080',
        hasAuth: true,
        bypass: 'localhost',
      });

      // Confirm plaintext credentials were never written into SQLite.
      const rawRow = db
        .prepare('SELECT proxy_config FROM sessions WHERE session_id = ?')
        .get('sess_legacy_01');
      expect(rawRow.proxy_config).not.toContain('legacy-user-secret');
      expect(rawRow.proxy_config).not.toContain('legacy-pass-secret');

      // Confirm original JSON file is untouched.
      expect(fs.existsSync(jsonPath)).toBe(true);
      expect(fs.readFileSync(jsonPath, 'utf8')).toBe(originalContent);
    } finally {
      db.close();
    }
  });

  it('handles empty JSON files cleanly and preserves original file', () => {
    fs.writeFileSync(jsonPath, '   ', 'utf8');
    const db = openDatabase(dbPath);
    try {
      runMigrations(db);
      const res = migrateSessionsJson(db, { jsonFilePath: jsonPath, profilesDir });
      expect(res).toEqual({ status: 'migrated', imported: 0, skipped: 0 });
      expect(fs.readFileSync(jsonPath, 'utf8')).toBe('   ');
    } finally {
      db.close();
    }
  });

  it('skips duplicate session IDs already present in SQLite without error', () => {
    fs.writeFileSync(
      jsonPath,
      JSON.stringify([
        { id: 'sess_dup', name: 'From JSON' },
        { id: 'sess_new', name: 'Brand New' },
      ]),
      'utf8'
    );

    const db = openDatabase(dbPath);
    try {
      runMigrations(db);
      const repo = createSessionRepository(db);
      repo.create({
        id: 'sess_dup',
        name: 'Already In DB',
        profileId: 'sess_dup',
        profileDir: path.join(profilesDir, 'sess_dup'),
      });

      const res = migrateSessionsJson(db, { jsonFilePath: jsonPath, profilesDir });
      expect(res).toEqual({ status: 'migrated', imported: 1, skipped: 1 });
      expect(repo.getById('sess_dup').name).toBe('Already In DB');
      expect(repo.getById('sess_new').name).toBe('Brand New');
    } finally {
      db.close();
    }
  });

  it('rolls back on invalid JSON or mid-batch errors, preserves JSON, and recovers on retry', () => {
    const errors = [];
    const fakeLogger = {
      info: () => {},
      warn: () => {},
      error: (msg, meta) => errors.push({ msg, meta }),
    };

    // 1. Invalid JSON syntax
    fs.writeFileSync(jsonPath, '{ broken json', 'utf8');
    const db = openDatabase(dbPath);
    try {
      runMigrations(db);
      const failedSyntax = migrateSessionsJson(db, {
        jsonFilePath: jsonPath,
        profilesDir,
        logger: fakeLogger,
      });
      expect(failedSyntax.status).toBe('failed');
      expect(fs.readFileSync(jsonPath, 'utf8')).toBe('{ broken json');

      // 2. Partial batch failure (1st valid, 2nd missing name) must roll back 1st item cleanly.
      fs.writeFileSync(
        jsonPath,
        JSON.stringify([{ id: 'sess_first', name: 'Valid First' }, { id: 'sess_bad' }]),
        'utf8'
      );
      const failedBatch = migrateSessionsJson(db, {
        jsonFilePath: jsonPath,
        profilesDir,
        logger: fakeLogger,
      });
      expect(failedBatch.status).toBe('failed');
      const repo = createSessionRepository(db);
      expect(repo.listAll()).toHaveLength(0);

      // 3. Recovery: once valid JSON is present, migration succeeds without stale flag blocking it.
      fs.writeFileSync(
        jsonPath,
        JSON.stringify([{ id: 'sess_recovered', name: 'Recovered' }]),
        'utf8'
      );
      const recovered = migrateSessionsJson(db, {
        jsonFilePath: jsonPath,
        profilesDir,
        logger: fakeLogger,
      });
      expect(recovered).toEqual({ status: 'migrated', imported: 1, skipped: 0 });
      expect(repo.listAll()).toHaveLength(1);
      expect(errors.length).toBe(2);
    } finally {
      db.close();
    }
  });
});
