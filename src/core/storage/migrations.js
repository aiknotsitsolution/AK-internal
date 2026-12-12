// Schema migration runner and idempotent sessions.json -> SQLite importer.

import fs from 'node:fs';
import path from 'node:path';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from './schema.js';
import { runInTransaction } from './database.js';
import {
  DEFAULT_PROXY_POLICY,
  PROXY_STATUS,
  PROXY_TYPES,
  sanitizeProxyConfig,
} from '../../shared/validation/proxy.js';
import { redactString } from '../logging/redact.js';

const JSON_MIGRATION_KEY = 'sessions_json_migration_v1';

function backfillSessionProxyAllocations(txDb) {
  const rows = txDb
    .prepare('SELECT session_id, proxy_config, created_at FROM sessions WHERE proxy_config IS NOT NULL')
    .all();

  if (rows.length === 0) return;

  const insertStmt = txDb.prepare(`
    INSERT OR IGNORE INTO proxy_allocations (
      allocation_id, session_id, provider_id, proxy_type, protocol, server, bypass,
      has_auth, sticky_session, shared_allowed, policy_json, status, health_status,
      created_at, updated_at
    ) VALUES (?, ?, 'manual', ?, ?, ?, ?, ?, 0, 0, ?, ?, 'unknown', ?, ?)
  `);

  const now = new Date().toISOString();
  const defaultPolicyJson = JSON.stringify(DEFAULT_PROXY_POLICY);

  for (const row of rows) {
    let parsed;
    try {
      parsed = sanitizeProxyConfig(JSON.parse(row.proxy_config));
    } catch {
      parsed = null;
    }
    if (!parsed || !parsed.server) continue;

    let protocol = 'http';
    try {
      protocol = new URL(parsed.server).protocol.replace(':', '');
    } catch {
      // Fallback safely.
    }

    insertStmt.run(
      `alloc_${row.session_id}`,
      row.session_id,
      PROXY_TYPES.UNKNOWN,
      protocol,
      parsed.server,
      parsed.bypass || '',
      parsed.hasAuth ? 1 : 0,
      defaultPolicyJson,
      PROXY_STATUS.CONFIGURED,
      row.created_at || now,
      now
    );
  }
}

/**
 * Ensure the schema_migrations table exists and apply all pending migrations.
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {{ currentVersion: number, appliedCount: number }}
 */
export function runMigrations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all();
  const applied = new Set(appliedRows.map((row) => row.version));

  let appliedCount = 0;
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;

    runInTransaction(db, (txDb) => {
      for (const sql of migration.statements) {
        txDb.exec(sql);
      }
      if (migration.version === 2) {
        backfillSessionProxyAllocations(txDb);
      }
      txDb
        .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(migration.version, migration.name, new Date().toISOString());
    });
    appliedCount += 1;
  }

  return {
    currentVersion: getSchemaVersion(db),
    appliedCount,
  };
}

/**
 * Return the highest applied schema version (0 if none).
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {number}
 */
export function getSchemaVersion(db) {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  if (!table) return 0;

  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
  return row && typeof row.version === 'number' ? row.version : 0;
}

export { CURRENT_SCHEMA_VERSION };

/**
 * Idempotently migrate legacy sessions.json metadata into SQLite inside a transaction.
 * Never deletes or modifies the original JSON file and never stores plaintext proxy credentials.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{
 *   jsonFilePath: string,
 *   profilesDir: string,
 *   logger?: { info: Function, warn: Function, error: Function }
 * }} options
 * @returns {{ status: 'already_migrated'|'no_file'|'migrated'|'failed', imported: number, skipped: number, error?: string }}
 */
export function migrateSessionsJson(db, { jsonFilePath, profilesDir, logger = null }) {
  const existingState = db
    .prepare('SELECT value FROM app_metadata WHERE key = ?')
    .get(JSON_MIGRATION_KEY);

  if (existingState && existingState.value === 'completed') {
    return { status: 'already_migrated', imported: 0, skipped: 0 };
  }

  if (!jsonFilePath || !fs.existsSync(jsonFilePath)) {
    return { status: 'no_file', imported: 0, skipped: 0 };
  }

  let parsedRecords;
  try {
    const raw = fs.readFileSync(jsonFilePath, 'utf8');
    if (!raw.trim()) {
      parsedRecords = [];
    } else {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error('Legacy sessions.json root value must be an array.');
      }
      parsedRecords = parsed;
    }
  } catch (err) {
    const safeError = redactString(String((err && err.message) || err));
    logger?.error('Legacy sessions.json validation failed; original file preserved', {
      error: safeError,
    });
    return { status: 'failed', imported: 0, skipped: 0, error: safeError };
  }

  try {
    const counts = runInTransaction(db, (txDb) => {
      const checkStmt = txDb.prepare('SELECT 1 FROM sessions WHERE session_id = ?');
      const insertStmt = txDb.prepare(`
        INSERT INTO sessions (
          session_id, name, status, profile_id, profile_dir,
          start_url, proxy_config, created_at, updated_at, last_used_at, last_stopped_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let imported = 0;
      let skipped = 0;
      const now = new Date().toISOString();

      for (let i = 0; i < parsedRecords.length; i += 1) {
        const record = parsedRecords[i];
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
          throw new Error(`Invalid session entry at index ${i}.`);
        }

        const sessionId = typeof record.id === 'string' ? record.id.trim() : '';
        const name = typeof record.name === 'string' ? record.name.trim() : '';
        if (!sessionId || !name) {
          throw new Error(`Session entry at index ${i} is missing required id or name.`);
        }

        const exists = checkStmt.get(sessionId);
        if (exists) {
          skipped += 1;
          continue;
        }

        const profileId = path.basename(
          typeof record.profileId === 'string' && record.profileId.trim()
            ? record.profileId.trim()
            : sessionId
        );
        const profileDir = path.join(profilesDir, profileId);
        const startUrl =
          typeof record.startUrl === 'string' && record.startUrl.trim()
            ? record.startUrl.trim()
            : 'about:blank';

        // Strip any accidental credential fields before saving into SQLite.
        const safeProxy = sanitizeProxyConfig(record.proxy);
        const proxyJson = safeProxy ? JSON.stringify(safeProxy) : null;
        const createdAt =
          typeof record.createdAt === 'string' && record.createdAt ? record.createdAt : now;
        const lastUsedAt =
          typeof record.lastStartedAt === 'string' && record.lastStartedAt
            ? record.lastStartedAt
            : null;
        const lastStoppedAt =
          typeof record.lastStoppedAt === 'string' && record.lastStoppedAt
            ? record.lastStoppedAt
            : null;

        insertStmt.run(
          sessionId,
          name,
          'stopped',
          profileId,
          profileDir,
          startUrl,
          proxyJson,
          createdAt,
          now,
          lastUsedAt,
          lastStoppedAt
        );
        imported += 1;
      }

      txDb
        .prepare(
          `INSERT INTO app_metadata (key, value, updated_at)
           VALUES (?, 'completed', ?)
           ON CONFLICT(key) DO UPDATE SET value = 'completed', updated_at = excluded.updated_at`
        )
        .run(JSON_MIGRATION_KEY, now);

      return { imported, skipped };
    });

    logger?.info('Migrated legacy sessions.json to SQLite', {
      imported: counts.imported,
      skipped: counts.skipped,
    });

    return {
      status: 'migrated',
      imported: counts.imported,
      skipped: counts.skipped,
    };
  } catch (err) {
    const safeError = redactString(String((err && err.message) || err));
    logger?.error('Legacy sessions.json migration rolled back; original file preserved', {
      error: safeError,
    });
    return { status: 'failed', imported: 0, skipped: 0, error: safeError };
  }
}
