import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, runInTransaction } from '../../src/core/storage/database.js';
import { getSchemaVersion, runMigrations } from '../../src/core/storage/migrations.js';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from '../../src/core/storage/schema.js';

describe('SQLite database and schema migrations', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-db-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('initializes database, enables WAL, and applies versioned schema idempotently', () => {
    const dbPath = path.join(tempDir, 'nested', 'ak-internal.db');
    const db = openDatabase(dbPath);
    try {
      expect(fs.existsSync(dbPath)).toBe(true);
      expect(getSchemaVersion(db)).toBe(0);

      const first = runMigrations(db);
      expect(first.currentVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(first.appliedCount).toBe(MIGRATIONS.length);

      const second = runMigrations(db);
      expect(second.currentVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(second.appliedCount).toBe(0);

      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => r.name);
      expect(tables).toContain('sessions');
      expect(tables).toContain('proxy_allocations');
      expect(tables).toContain('settings');
      expect(tables).toContain('schema_migrations');
      expect(tables).toContain('app_metadata');

      const journal = db.prepare('PRAGMA journal_mode;').get();
      expect(String(journal.journal_mode).toLowerCase()).toBe('wal');
    } finally {
      db.close();
    }
  });

  it('rolls back failed transactions atomically', () => {
    const db = openDatabase(path.join(tempDir, 'tx.db'));
    try {
      runMigrations(db);

      expect(() =>
        runInTransaction(db, (txDb) => {
          txDb
            .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
            .run('maxConcurrentSessions', '3', new Date().toISOString());
          throw new Error('Abort transaction');
        })
      ).toThrow(/Abort transaction/);

      const rows = db.prepare('SELECT * FROM settings').all();
      expect(rows).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('rejects corrupted non-SQLite database files cleanly', () => {
    const corruptPath = path.join(tempDir, 'corrupt.db');
    fs.writeFileSync(corruptPath, 'NOT_A_VALID_SQLITE_HEADER_BYTES_123456', 'utf8');
    expect(() => openDatabase(corruptPath)).toThrow(/Failed to open SQLite database/);
  });
});
