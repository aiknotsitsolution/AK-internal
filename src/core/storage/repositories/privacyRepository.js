// Parameterized SQLite repository for per-session Browser Privacy Manager profiles & audits.

import { DEFAULT_PRIVACY_POLICY, PRIVACY_STATUS } from '../../privacy-manager/privacyPolicy.js';
import { runInTransaction } from '../database.js';

function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function mapRow(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    sessionId: row.session_id,
    policy: { ...DEFAULT_PRIVACY_POLICY, ...safeJsonParse(row.policy_json, {}) },
    status: row.status || PRIVACY_STATUS.CONFIGURED,
    lastAudit: safeJsonParse(row.last_audit_json, null),
    lastAuditAt: row.last_audit_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createPrivacyRepository(db) {
  return {
    upsertProfile(profile) {
      const now = new Date().toISOString();
      const policyJson = JSON.stringify({ ...DEFAULT_PRIVACY_POLICY, ...(profile.policy || {}) });
      const createdAt = profile.createdAt || now;

      runInTransaction(db, (txDb) => {
        txDb
          .prepare(
            `INSERT INTO privacy_profiles (
              session_id, policy_json, status, last_audit_json, last_audit_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
              policy_json = excluded.policy_json,
              status = excluded.status,
              last_audit_json = excluded.last_audit_json,
              last_audit_at = excluded.last_audit_at,
              updated_at = excluded.updated_at`
          )
          .run(
            profile.sessionId,
            policyJson,
            profile.status || PRIVACY_STATUS.CONFIGURED,
            profile.lastAudit ? JSON.stringify(profile.lastAudit) : null,
            profile.lastAuditAt || null,
            createdAt,
            now
          );
      });

      return this.getBySessionId(profile.sessionId);
    },

    getBySessionId(sessionId) {
      const row = db
        .prepare('SELECT * FROM privacy_profiles WHERE session_id = ?')
        .get(sessionId);
      return mapRow(row);
    },

    listAll() {
      const rows = db
        .prepare('SELECT * FROM privacy_profiles ORDER BY created_at ASC, id ASC')
        .all();
      return rows.map(mapRow);
    },

    deleteBySessionId(sessionId) {
      const res = db.prepare('DELETE FROM privacy_profiles WHERE session_id = ?').run(sessionId);
      return Number(res.changes || 0) > 0;
    },
  };
}
