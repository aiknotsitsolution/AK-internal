// Parameterized SQLite repository for account metadata.
// Credential values are never stored here - only a has_credential status flag.

const ACCOUNT_STATUSES = new Set(['active', 'disabled']);

function mapRow(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.account_id,
    name: row.name,
    username: row.username,
    email: row.email,
    group: row.group_name,
    notes: row.notes,
    hasCredential: row.has_credential === 1,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function escapeLike(term) {
  return String(term).replace(/[\\%_]/g, (match) => `\\${match}`);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createAccountRepository(db) {
  function getById(accountId) {
    const row = db.prepare('SELECT * FROM accounts WHERE account_id = ?').get(accountId);
    return mapRow(row);
  }

  return {
    create(record) {
      const now = new Date().toISOString();
      const status = ACCOUNT_STATUSES.has(record.status) ? record.status : 'active';
      try {
        db.prepare(
          `INSERT INTO accounts (
            account_id, name, username, email, group_name, notes,
            has_credential, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          record.id,
          record.name,
          record.username || '',
          record.email || '',
          record.group || '',
          record.notes || '',
          record.hasCredential ? 1 : 0,
          status,
          record.createdAt || now,
          now
        );
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (msg.includes('UNIQUE constraint failed')) {
          throw new Error(`Account "${record.id}" already exists.`);
        }
        throw err;
      }
      return getById(record.id);
    },

    getById,

    listAll({ search = '', group = '' } = {}) {
      const clauses = [];
      const params = [];

      const term = String(search || '').trim();
      if (term) {
        const like = `%${escapeLike(term)}%`;
        clauses.push(
          `(name LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR group_name LIKE ? ESCAPE '\\')`
        );
        params.push(like, like, like, like);
      }
      const groupFilter = String(group || '').trim();
      if (groupFilter) {
        clauses.push('group_name = ?');
        params.push(groupFilter);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = db
        .prepare(`SELECT * FROM accounts ${where} ORDER BY group_name ASC, name ASC, id ASC`)
        .all(...params);
      return rows.map(mapRow);
    },

    listGroups() {
      return db
        .prepare(
          "SELECT DISTINCT group_name FROM accounts WHERE group_name <> '' ORDER BY group_name ASC"
        )
        .all()
        .map((row) => row.group_name);
    },

    update(accountId, patch) {
      const existing = getById(accountId);
      if (!existing) return null;

      const now = new Date().toISOString();
      const next = {
        name: patch.name !== undefined ? patch.name : existing.name,
        username: patch.username !== undefined ? patch.username : existing.username,
        email: patch.email !== undefined ? patch.email : existing.email,
        group: patch.group !== undefined ? patch.group : existing.group,
        notes: patch.notes !== undefined ? patch.notes : existing.notes,
        status:
          patch.status !== undefined && ACCOUNT_STATUSES.has(patch.status)
            ? patch.status
            : existing.status,
      };

      db.prepare(
        `UPDATE accounts
         SET name = ?, username = ?, email = ?, group_name = ?, notes = ?, status = ?, updated_at = ?
         WHERE account_id = ?`
      ).run(next.name, next.username, next.email, next.group, next.notes, next.status, now, accountId);

      return getById(accountId);
    },

    setHasCredential(accountId, hasCredential) {
      const result = db
        .prepare('UPDATE accounts SET has_credential = ?, updated_at = ? WHERE account_id = ?')
        .run(hasCredential ? 1 : 0, new Date().toISOString(), accountId);
      return Number(result?.changes || 0) > 0;
    },

    deleteById(accountId) {
      const result = db.prepare('DELETE FROM accounts WHERE account_id = ?').run(accountId);
      return Number(result?.changes || 0) > 0;
    },
  };
}
