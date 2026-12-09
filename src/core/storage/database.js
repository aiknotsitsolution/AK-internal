// Electron-independent SQLite connection wrapper powered by Node 24's node:sqlite.
// Handles directory creation, WAL mode, integrity verification, and transactions.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Open and configure the SQLite database at dbPath.
 * @param {string} dbPath
 * @returns {DatabaseSync}
 */
export function openDatabase(dbPath) {
  if (!dbPath || typeof dbPath !== 'string') {
    throw new Error('A valid database file path is required.');
  }

  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  let db;
  try {
    db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('PRAGMA busy_timeout = 5000;');

    const check = db.prepare('PRAGMA quick_check;').get();
    const checkVal = check ? Object.values(check)[0] : null;
    if (String(checkVal).toLowerCase() !== 'ok') {
      throw new Error(`SQLite integrity check failed: ${checkVal}`);
    }
    return db;
  } catch (err) {
    try {
      db?.close();
    } catch {
      // Ignore secondary close error.
    }
    throw new Error(`Failed to open SQLite database: ${String((err && err.message) || err)}`);
  }
}

/**
 * Execute fn inside an IMMEDIATE transaction, rolling back automatically on error.
 * @template T
 * @param {DatabaseSync} db
 * @param {(database: DatabaseSync) => T} fn
 * @returns {T}
 */
export function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if connection already aborted.
    }
    throw err;
  }
}
