import { describe, it, expect, beforeEach } from 'vitest';
import { AccountManager } from '../../src/core/account-manager/accountManager.js';

function createFakeRepository() {
  const rows = new Map();
  return {
    rows,
    create(record) {
      const now = new Date().toISOString();
      const row = {
        ...record,
        status: record.status || 'active',
        createdAt: now,
        updatedAt: now,
      };
      rows.set(row.id, row);
      return { ...row };
    },
    getById(id) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    listAll({ search = '', group = '' } = {}) {
      const term = String(search).toLowerCase();
      return [...rows.values()]
        .filter((row) => !group || row.group === group)
        .filter(
          (row) =>
            !term ||
            [row.name, row.username, row.email, row.group].some((value) =>
              String(value || '').toLowerCase().includes(term)
            )
        )
        .map((row) => ({ ...row }));
    },
    listGroups() {
      return [...new Set([...rows.values()].map((row) => row.group).filter(Boolean))];
    },
    update(id, patch) {
      const row = rows.get(id);
      if (!row) return null;
      Object.assign(row, patch, { updatedAt: new Date().toISOString() });
      return { ...row };
    },
    setHasCredential(id, has) {
      const row = rows.get(id);
      if (!row) return false;
      row.hasCredential = has;
      return true;
    },
    deleteById(id) {
      return rows.delete(id);
    },
  };
}

function createFakeSecretStore() {
  const secrets = new Map();
  return {
    secrets,
    saveSecret: (key, value) => secrets.set(key, value),
    loadSecret: (key) => secrets.get(key) || null,
    deleteSecret: (key) => secrets.delete(key),
  };
}

function createFakeSessionLinker() {
  const links = new Map();
  return {
    links,
    link(accountId, sessionId) {
      links.set(sessionId, accountId);
      return { sessionId, accountId };
    },
    unlink(sessionId) {
      const accountId = links.get(sessionId) || null;
      links.delete(sessionId);
      return { sessionId, accountId };
    },
    list(accountId) {
      return [...links.entries()]
        .filter(([, linked]) => linked === accountId)
        .map(([sessionId]) => ({ sessionId }));
    },
    clearLinks(accountId) {
      let cleared = 0;
      for (const [sessionId, linked] of links.entries()) {
        if (linked === accountId) {
          links.delete(sessionId);
          cleared += 1;
        }
      }
      return cleared;
    },
  };
}

describe('AccountManager', () => {
  let repository;
  let secretStore;
  let sessionLinker;
  let manager;

  beforeEach(() => {
    repository = createFakeRepository();
    secretStore = createFakeSecretStore();
    sessionLinker = createFakeSessionLinker();
    manager = new AccountManager({
      accountRepository: repository,
      secretStore,
      sessionLinker,
    });
  });

  it('creates an account and keeps the password only in the vault', () => {
    const account = manager.createAccount({
      name: 'Work account',
      username: 'alice',
      group: 'Clients',
      password: 'super-secret-123',
    });

    expect(account.name).toBe('Work account');
    expect(account.hasCredential).toBe(true);
    expect(JSON.stringify(account)).not.toContain('super-secret-123');
    expect(secretStore.secrets.get(`account_${account.id}`)).toEqual({
      password: 'super-secret-123',
    });
    expect(JSON.stringify(repository.rows.get(account.id))).not.toContain('super-secret-123');
    expect(manager.getCredentialStatus(account.id)).toEqual({
      accountId: account.id,
      hasCredential: true,
    });
  });

  it('rejects invalid metadata and invalid secrets', () => {
    expect(() => manager.createAccount({ name: '' })).toThrow(/required/i);
    expect(() => manager.createAccount({ name: 'Bad', email: 'not-an-email' })).toThrow(/email/i);
    expect(() => manager.createAccount({ name: `Bad${String.fromCharCode(7)}` })).toThrow(
      /control characters/i
    );
    expect(() => manager.createAccount({ name: 'Long', notes: 'x'.repeat(501) })).toThrow(/500/);
    expect(() => manager.createAccount({ name: 'Empty secret', password: '' })).not.toThrow();
    const account = manager.createAccount({ name: 'Secret checks' });
    expect(() => manager.setCredential(account.id, '')).toThrow(/must not be empty/i);
    expect(() => manager.setCredential(account.id, 'x'.repeat(513))).toThrow(/512/);
  });

  it('updates metadata and replaces or clears the vault entry', () => {
    const account = manager.createAccount({ name: 'Before', password: 'one' });

    const updated = manager.updateAccount(account.id, { name: 'After', group: 'G' });
    expect(updated.name).toBe('After');
    expect(updated.hasCredential).toBe(true);

    manager.updateAccount(account.id, { password: 'two' });
    expect(secretStore.secrets.get(`account_${account.id}`)).toEqual({ password: 'two' });

    const cleared = manager.updateAccount(account.id, { password: '' });
    expect(cleared.hasCredential).toBe(false);
    expect(secretStore.secrets.has(`account_${account.id}`)).toBe(false);
  });

  it('deletes the account, its vault entry and its session links', () => {
    const account = manager.createAccount({ name: 'Delete me', password: 'bye' });
    manager.linkSession(account.id, 'sess_1');
    manager.linkSession(account.id, 'sess_2');
    expect(sessionLinker.links.size).toBe(2);

    const result = manager.deleteAccount(account.id);
    expect(result.clearedLinks).toBe(2);
    expect(manager.getAccount(account.id)).toBe(null);
    expect(secretStore.secrets.has(`account_${account.id}`)).toBe(false);
    expect(sessionLinker.links.size).toBe(0);
  });

  it('links and unlinks sessions', () => {
    const account = manager.createAccount({ name: 'Linked' });
    manager.linkSession(account.id, 'sess_1');
    expect(manager.listSessionsForAccount(account.id)).toEqual([{ sessionId: 'sess_1' }]);
    manager.unlinkSession('sess_1');
    expect(manager.listSessionsForAccount(account.id)).toEqual([]);
  });

  it('exports metadata without secrets and imports without restoring credentials', () => {
    manager.createAccount({ name: 'Alpha', username: 'a', email: 'a@example.com', group: 'G1', password: 'alpha-secret' });
    manager.createAccount({ name: 'Beta', username: 'b', group: 'G2' });

    const exported = manager.exportAccounts();
    const serialized = JSON.stringify(exported);
    expect(serialized).not.toContain('alpha-secret');
    expect(exported.secretsIncluded).toBe(false);
    expect(exported.accounts).toHaveLength(2);
    expect(exported.accounts[0].hasCredential).toBe(true);

    const otherRepo = createFakeRepository();
    const otherSecrets = createFakeSecretStore();
    const other = new AccountManager({ accountRepository: otherRepo, secretStore: otherSecrets });
    const result = other.importAccounts(exported);

    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.errors).toEqual([]);
    expect(other.listAccounts().every((account) => account.hasCredential === false)).toBe(true);
    expect(otherSecrets.secrets.size).toBe(0);

    // Re-importing the same file skips duplicates.
    const again = other.importAccounts(exported);
    expect(again.imported).toBe(0);
    expect(again.skipped).toBe(2);
  });

  it('reports invalid rows during import without aborting valid ones', () => {
    const account = manager.createAccount({ name: 'Valid base' });
    expect(account).toBeTruthy();

    const payload = {
      format: 'ak-accounts-export',
      version: 1,
      accounts: [
        { name: 'Good row' },
        { name: '' },
        { name: 'Bad email', email: 'nope' },
      ],
    };
    const result = manager.importAccounts(payload);
    expect(result.imported).toBe(1);
    expect(result.errors).toHaveLength(2);
  });

  it('rejects malformed import payloads', () => {
    expect(() => manager.importAccounts(null)).toThrow(/object/i);
    expect(() => manager.importAccounts({ format: 'other', version: 1, accounts: [] })).toThrow(
      /not an ak accounts export/i
    );
    expect(() => manager.importAccounts({ format: 'ak-accounts-export', version: 9, accounts: [] })).toThrow(
      /unsupported/i
    );
    expect(() =>
      manager.importAccounts({ format: 'ak-accounts-export', version: 1, accounts: 'nope' })
    ).toThrow(/array/i);
  });

  it('generates unique account IDs', () => {
    const ids = new Set(Array.from({ length: 25 }, () => manager.createAccount({ name: 'Same name' }).id));
    expect(ids.size).toBe(25);
  });
});
