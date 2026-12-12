// Parameterized SQLite repository for the reusable proxy library.
// Credentials are never stored here - only a has_auth status flag.

import { PROXY_TYPES } from '../../../shared/validation/proxy.js';

function mapRow(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.library_id,
    label: row.label,
    proxyType: row.proxy_type || PROXY_TYPES.UNKNOWN,
    protocol: row.protocol,
    server: row.server,
    bypass: row.bypass || '',
    hasAuth: row.has_auth === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createProxyLibraryRepository(db) {
  function getById(libraryId) {
    return mapRow(db.prepare('SELECT * FROM proxy_profiles WHERE library_id = ?').get(libraryId));
  }

  return {
    create(record) {
      const now = new Date().toISOString();
      try {
        db.prepare(
          `INSERT INTO proxy_profiles (
            library_id, label, proxy_type, protocol, server, bypass, has_auth, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          record.id,
          record.label,
          record.proxyType || PROXY_TYPES.UNKNOWN,
          record.protocol,
          record.server,
          record.bypass || '',
          record.hasAuth ? 1 : 0,
          record.createdAt || now,
          now
        );
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (msg.includes('UNIQUE constraint failed')) {
          throw new Error(`Proxy library entry "${record.id}" already exists.`);
        }
        throw err;
      }
      return getById(record.id);
    },

    getById,

    listAll() {
      return db
        .prepare('SELECT * FROM proxy_profiles ORDER BY label ASC, id ASC')
        .all()
        .map(mapRow);
    },

    findByServer(server) {
      return mapRow(db.prepare('SELECT * FROM proxy_profiles WHERE server = ?').get(server));
    },

    update(libraryId, patch) {
      const existing = getById(libraryId);
      if (!existing) return null;

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE proxy_profiles
         SET label = ?, proxy_type = ?, protocol = ?, server = ?, bypass = ?, has_auth = ?, updated_at = ?
         WHERE library_id = ?`
      ).run(
        patch.label !== undefined ? patch.label : existing.label,
        patch.proxyType !== undefined ? patch.proxyType : existing.proxyType,
        patch.protocol !== undefined ? patch.protocol : existing.protocol,
        patch.server !== undefined ? patch.server : existing.server,
        patch.bypass !== undefined ? patch.bypass : existing.bypass,
        patch.hasAuth !== undefined ? (patch.hasAuth ? 1 : 0) : existing.hasAuth ? 1 : 0,
        now,
        libraryId
      );
      return getById(libraryId);
    },

    deleteById(libraryId) {
      const result = db.prepare('DELETE FROM proxy_profiles WHERE library_id = ?').run(libraryId);
      return Number(result?.changes || 0) > 0;
    },
  };
}
