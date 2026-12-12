// Parameterized SQLite repository for session metadata.
// Never stores plaintext proxy credentials and never deletes filesystem profile directories.

import { sanitizeProxyConfig } from '../../../shared/validation/proxy.js';
import { SESSION_STATUS } from '../../../shared/validation/session.js';
import { runInTransaction } from '../database.js';
import { redactString } from '../../logging/redact.js';

const ACTIVE_STATUSES = new Set([
  SESSION_STATUS.RUNNING,
  SESSION_STATUS.STARTING,
  SESSION_STATUS.STOPPING,
]);

function parseProxyJson(raw, sessionId, logger) {
  if (!raw) return null;
  try {
    return sanitizeProxyConfig(JSON.parse(raw));
  } catch (err) {
    logger?.warn('Corrupted proxy_config JSON in database; falling back to null', {
      sessionId,
      error: redactString(String((err && err.message) || err)),
    });
    return null;
  }
}

function mapRow(row, logger) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.session_id,
    name: row.name,
    status: row.status,
    profileId: row.profile_id,
    profileDir: row.profile_dir,
    startUrl: row.start_url,
    proxy: parseProxyJson(row.proxy_config, row.session_id, logger),
    accountId: row.account_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
    lastStartedAt: row.last_used_at,
    lastStoppedAt: row.last_stopped_at,
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ logger?: { warn: Function } }} [options]
 */
export function createSessionRepository(db, options = {}) {
  const logger = options.logger || null;

  return {
    create(record) {
      const now = new Date().toISOString();
      const safeProxy = sanitizeProxyConfig(record.proxy);
      const proxyJson = safeProxy ? JSON.stringify(safeProxy) : null;
      const status = record.status || SESSION_STATUS.STOPPED;
      const createdAt = record.createdAt || now;

      try {
        db.prepare(
          `INSERT INTO sessions (
            session_id, name, status, profile_id, profile_dir,
            start_url, proxy_config, account_id, created_at, updated_at, last_used_at, last_stopped_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          record.id,
          record.name,
          status,
          record.profileId,
          record.profileDir,
          record.startUrl || 'about:blank',
          proxyJson,
          record.accountId || null,
          createdAt,
          now,
          record.lastUsedAt || record.lastStartedAt || null,
          record.lastStoppedAt || null
        );
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (msg.includes('UNIQUE constraint failed')) {
          throw new Error(`Session "${record.id}" already exists.`);
        }
        throw err;
      }

      return this.getById(record.id);
    },

    getById(sessionId) {
      const row = db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId);
      return mapRow(row, logger);
    },

    listAll() {
      const rows = db.prepare('SELECT * FROM sessions ORDER BY created_at ASC, id ASC').all();
      return rows.map((row) => mapRow(row, logger));
    },

    updateMetadata(sessionId, patch) {
      const existing = this.getById(sessionId);
      if (!existing) return null;

      const now = new Date().toISOString();
      const nextName = patch.name !== undefined ? patch.name : existing.name;
      const nextStartUrl = patch.startUrl !== undefined ? patch.startUrl : existing.startUrl;
      const nextProxy =
        patch.proxy !== undefined ? sanitizeProxyConfig(patch.proxy) : existing.proxy;
      const nextProxyJson = nextProxy ? JSON.stringify(nextProxy) : null;

      db.prepare(
        `UPDATE sessions
         SET name = ?, start_url = ?, proxy_config = ?, updated_at = ?
         WHERE session_id = ?`
      ).run(nextName, nextStartUrl, nextProxyJson, now, sessionId);

      return this.getById(sessionId);
    },

    updateStatus(sessionId, { status, lastUsedAt, lastStoppedAt }) {
      const existing = this.getById(sessionId);
      if (!existing) return null;

      const now = new Date().toISOString();
      const nextLastUsed = lastUsedAt !== undefined ? lastUsedAt : existing.lastUsedAt;
      const nextLastStopped = lastStoppedAt !== undefined ? lastStoppedAt : existing.lastStoppedAt;

      db.prepare(
        `UPDATE sessions
         SET status = ?, updated_at = ?, last_used_at = ?, last_stopped_at = ?
         WHERE session_id = ?`
      ).run(status, now, nextLastUsed, nextLastStopped, sessionId);

      return this.getById(sessionId);
    },

    reconcileRuntimeStates() {
      const now = new Date().toISOString();
      return runInTransaction(db, (txDb) => {
        // A session that was still running/starting/stopping when the
        // application exited did not stop cleanly. Record `error`, not
        // `stopped`, so the UI can distinguish a crash from a clean stop.
        const result = txDb
          .prepare(
            `UPDATE sessions
             SET status = ?, updated_at = ?
             WHERE status IN ('running', 'starting', 'stopping')`
          )
          .run(SESSION_STATUS.ERROR, now);
        return Number(result?.changes || 0);
      });
    },

    linkAccount(sessionId, accountId) {
      const result = db
        .prepare('UPDATE sessions SET account_id = ?, updated_at = ? WHERE session_id = ?')
        .run(accountId, new Date().toISOString(), sessionId);
      return Number(result?.changes || 0) > 0 ? this.getById(sessionId) : null;
    },

    unlinkAccount(sessionId) {
      const result = db
        .prepare('UPDATE sessions SET account_id = NULL, updated_at = ? WHERE session_id = ?')
        .run(new Date().toISOString(), sessionId);
      return Number(result?.changes || 0) > 0 ? this.getById(sessionId) : null;
    },

    listByAccount(accountId) {
      const rows = db
        .prepare('SELECT * FROM sessions WHERE account_id = ? ORDER BY created_at ASC, id ASC')
        .all(accountId);
      return rows.map((row) => mapRow(row, logger));
    },

    clearAccountLinks(accountId) {
      const result = db
        .prepare('UPDATE sessions SET account_id = NULL, updated_at = ? WHERE account_id = ?')
        .run(new Date().toISOString(), accountId);
      return Number(result?.changes || 0);
    },

    deleteById(sessionId) {
      return runInTransaction(db, (txDb) => {
        const row = txDb
          .prepare('SELECT session_id, status FROM sessions WHERE session_id = ?')
          .get(sessionId);

        if (!row) return false;

        if (ACTIVE_STATUSES.has(row.status)) {
          throw new Error(
            `Cannot delete active session "${sessionId}" while it is ${row.status}. Stop the session first.`
          );
        }

        const result = txDb.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId);
        return Number(result?.changes || 0) > 0;
      });
    },
  };
}
