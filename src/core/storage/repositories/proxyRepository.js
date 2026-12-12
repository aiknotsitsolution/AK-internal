// Parameterized SQLite repository for session-wise proxy allocations,
// network policies, sanitized verification snapshots, and leak test summaries.
// Never stores plaintext proxy passwords or usernames.

import { DEFAULT_PROXY_POLICY, PROXY_STATUS, PROXY_TYPES } from '../../../shared/validation/proxy.js';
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
    allocationId: row.allocation_id,
    sessionId: row.session_id,
    providerId: row.provider_id,
    proxyType: row.proxy_type || PROXY_TYPES.UNKNOWN,
    protocol: row.protocol,
    server: row.server,
    bypass: row.bypass || '',
    hasAuth: Boolean(row.has_auth),
    stickySession: Boolean(row.sticky_session),
    sharedAllowed: Boolean(row.shared_allowed),
    policy: { ...DEFAULT_PROXY_POLICY, ...safeJsonParse(row.policy_json, {}) },
    status: row.status || PROXY_STATUS.CONFIGURED,
    healthStatus: row.health_status || 'unknown',
    lastVerifiedIp: row.last_verified_ip || null,
    lastVerifiedAt: row.last_verified_at || null,
    lastVerificationResult: row.last_verification_result || null,
    lastErrorCategory: row.last_error_category || null,
    leakSummary: safeJsonParse(row.leak_summary_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createProxyRepository(db) {
  return {
    upsertAllocation(binding) {
      const now = new Date().toISOString();
      const policyJson = JSON.stringify({ ...DEFAULT_PROXY_POLICY, ...(binding.policy || {}) });
      const createdAt = binding.createdAt || now;

      runInTransaction(db, (txDb) => {
        txDb
          .prepare(
            `INSERT INTO proxy_allocations (
              allocation_id, session_id, provider_id, proxy_type, protocol, server, bypass,
              has_auth, sticky_session, shared_allowed, policy_json, status, health_status,
              last_verified_ip, last_verified_at, last_verification_result, last_error_category,
              leak_summary_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
              allocation_id = excluded.allocation_id,
              provider_id = excluded.provider_id,
              proxy_type = excluded.proxy_type,
              protocol = excluded.protocol,
              server = excluded.server,
              bypass = excluded.bypass,
              has_auth = excluded.has_auth,
              sticky_session = excluded.sticky_session,
              shared_allowed = excluded.shared_allowed,
              policy_json = excluded.policy_json,
              status = excluded.status,
              health_status = excluded.health_status,
              last_verified_ip = excluded.last_verified_ip,
              last_verified_at = excluded.last_verified_at,
              last_verification_result = excluded.last_verification_result,
              last_error_category = excluded.last_error_category,
              leak_summary_json = excluded.leak_summary_json,
              updated_at = excluded.updated_at`
          )
          .run(
            binding.allocationId,
            binding.sessionId,
            binding.providerId || 'manual',
            binding.proxyType || PROXY_TYPES.UNKNOWN,
            binding.protocol,
            binding.server,
            binding.bypass || '',
            binding.hasAuth ? 1 : 0,
            binding.stickySession ? 1 : 0,
            binding.sharedAllowed ? 1 : 0,
            policyJson,
            binding.status || PROXY_STATUS.CONFIGURED,
            binding.healthStatus || 'unknown',
            binding.lastVerifiedIp || null,
            binding.lastVerifiedAt || null,
            binding.lastVerificationResult || null,
            binding.lastErrorCategory || null,
            binding.leakSummary ? JSON.stringify(binding.leakSummary) : null,
            createdAt,
            now
          );
      });

      return this.getBySessionId(binding.sessionId);
    },

    getBySessionId(sessionId) {
      const row = db
        .prepare('SELECT * FROM proxy_allocations WHERE session_id = ?')
        .get(sessionId);
      return mapRow(row);
    },

    getByAllocationId(allocationId) {
      const row = db
        .prepare('SELECT * FROM proxy_allocations WHERE allocation_id = ?')
        .get(allocationId);
      return mapRow(row);
    },

    findConflictingByServer(server, excludeSessionId = null) {
      const rows = db
        .prepare('SELECT * FROM proxy_allocations WHERE server = ?')
        .all(server);
      return rows
        .map(mapRow)
        .filter((row) => row.sessionId !== excludeSessionId);
    },

    listAll() {
      const rows = db.prepare('SELECT * FROM proxy_allocations ORDER BY created_at ASC, id ASC').all();
      return rows.map(mapRow);
    },

    updateVerification(sessionId, snapshot) {
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE proxy_allocations
         SET status = ?, health_status = ?, last_verified_ip = ?, last_verified_at = ?,
             last_verification_result = ?, last_error_category = ?, updated_at = ?
         WHERE session_id = ?`
      ).run(
        snapshot.status,
        snapshot.healthStatus || 'unknown',
        snapshot.observedIp || null,
        snapshot.verifiedAt || now,
        snapshot.result || null,
        snapshot.errorCategory || null,
        now,
        sessionId
      );
      return this.getBySessionId(sessionId);
    },

    updateHealth(sessionId, { healthStatus, status, errorCategory }) {
      const now = new Date().toISOString();
      const existing = this.getBySessionId(sessionId);
      if (!existing) return null;

      db.prepare(
        `UPDATE proxy_allocations
         SET health_status = ?, status = ?, last_error_category = ?, updated_at = ?
         WHERE session_id = ?`
      ).run(
        healthStatus || existing.healthStatus,
        status || existing.status,
        errorCategory !== undefined ? errorCategory : existing.lastErrorCategory,
        now,
        sessionId
      );
      return this.getBySessionId(sessionId);
    },

    updateLeakSummary(sessionId, leakSummary) {
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE proxy_allocations
         SET leak_summary_json = ?, updated_at = ?
         WHERE session_id = ?`
      ).run(leakSummary ? JSON.stringify(leakSummary) : null, now, sessionId);
      return this.getBySessionId(sessionId);
    },

    deleteBySessionId(sessionId) {
      const res = db
        .prepare('DELETE FROM proxy_allocations WHERE session_id = ?')
        .run(sessionId);
      return Number(res?.changes || 0) > 0;
    },
  };
}
