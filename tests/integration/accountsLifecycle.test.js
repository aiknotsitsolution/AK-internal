import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { AccountManager } from '../../src/core/account-manager/accountManager.js';

function fakeWorker() {
  return {
    async launch() {
      return { pid: 4242, startedAt: new Date().toISOString() };
    },
    async close() {},
    onUnexpectedExit: () => () => {},
    getHealth: () => ({ running: true, pid: 4242 }),
  };
}

function createSecretStore() {
  const secrets = new Map();
  return {
    secrets,
    saveSecret: (key, value) => secrets.set(key, value),
    loadSecret: (key) => secrets.get(key) || null,
    deleteSecret: (key) => secrets.delete(key),
  };
}

describe('Account lifecycle integration (SQLite v4 + sessions + vault)', () => {
  let tempRoot;
  let profilesDir;
  let embeddedProfilesDir;
  let dbPath;
  let storage;
  let secretStore;
  let sessionManager;
  let accountManager;

  function openStack() {
    storage = initializeStorage({ dbPath, profilesDir });
    secretStore = secretStore || createSecretStore();
    sessionManager = new SessionManager({
      profilesDir,
      embeddedProfilesDir,
      sessionRepository: storage.sessions,
      settingsRepository: storage.settings,
      secretStore,
      createWorker: () => fakeWorker(),
    });
    accountManager = new AccountManager({
      accountRepository: storage.accounts,
      secretStore,
      sessionLinker: {
        link: (accountId, sessionId) => sessionManager.linkSessionToAccount(sessionId, accountId),
        unlink: (sessionId) => sessionManager.unlinkSessionFromAccount(sessionId),
        list: (accountId) => sessionManager.listSessionsByAccount(accountId),
        clearLinks: (accountId) => sessionManager.clearAccountLinks(accountId),
      },
    });
  }

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-accounts-int-'));
    profilesDir = path.join(tempRoot, 'profiles');
    embeddedProfilesDir = path.join(tempRoot, 'embedded-profiles');
    dbPath = path.join(tempRoot, 'ak-internal.db');
    secretStore = null;
    openStack();
  });

  afterEach(() => {
    storage.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('stores credentials only in the vault, never in SQLite or exports', () => {
    const password = 'integration-secret-42';
    const account = accountManager.createAccount({
      name: 'Production',
      username: 'prod-user',
      password,
    });

    expect(secretStore.secrets.get(`account_${account.id}`)).toEqual({ password });
    expect(account.hasCredential).toBe(true);
    expect(JSON.stringify(account)).not.toContain(password);

    const dbDump = JSON.stringify(storage.db.prepare('SELECT * FROM accounts').all());
    expect(dbDump).not.toContain(password);
    expect(JSON.stringify(accountManager.exportAccounts())).not.toContain(password);
    expect(accountManager.getCredentialStatus(account.id)).toEqual({
      accountId: account.id,
      hasCredential: true,
    });
  });

  it('links a session to an account and unlinks it cleanly', () => {
    const account = accountManager.createAccount({ name: 'Linked account' });
    const session = sessionManager.createSession({ name: 'Linked session' });

    accountManager.linkSession(account.id, session.id);
    expect(sessionManager.getSession(session.id).accountId).toBe(account.id);
    expect(accountManager.listSessionsForAccount(account.id).map((s) => s.id)).toEqual([
      session.id,
    ]);
    expect(storage.sessions.listByAccount(account.id)).toHaveLength(1);

    accountManager.unlinkSession(session.id);
    expect(sessionManager.getSession(session.id).accountId).toBe(null);
    expect(storage.sessions.listByAccount(account.id)).toHaveLength(0);
  });

  it('deleting an account clears its links and vault entry', () => {
    const account = accountManager.createAccount({ name: 'Delete', password: 'bye' });
    const session = sessionManager.createSession({ name: 'Attached' });
    accountManager.linkSession(account.id, session.id);

    const result = accountManager.deleteAccount(account.id);
    expect(result.clearedLinks).toBe(1);
    expect(storage.accounts.getById(account.id)).toBe(null);
    expect(secretStore.secrets.has(`account_${account.id}`)).toBe(false);
    expect(sessionManager.getSession(session.id).accountId).toBe(null);
  });

    it('persists account metadata across a storage restart', () => {
    const account = accountManager.createAccount({ name: 'Persisted', password: 'vault-only' });
    storage.close();

    openStack();
    const reloaded = accountManager.getAccount(account.id);
    expect(reloaded.name).toBe('Persisted');
    expect(reloaded.hasCredential).toBe(true);
    // The vault value is loaded from the (kept) secret store, not from SQLite.
    expect(JSON.stringify(reloaded)).not.toContain('vault-only');
  });

  it('exports metadata from one database and imports it into another', () => {
    accountManager.createAccount({ name: 'Alpha', username: 'a', group: 'G1', password: 's1' });
    accountManager.createAccount({ name: 'Beta', username: 'b', group: 'G2' });
    const exported = accountManager.exportAccounts();

    const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-accounts-int2-'));
    const otherStorage = initializeStorage({ dbPath: path.join(otherRoot, 'ak-internal.db'), profilesDir: path.join(otherRoot, 'profiles') });
    const otherSecrets = createSecretStore();
    const other = new AccountManager({ accountRepository: otherStorage.accounts, secretStore: otherSecrets });
    try {
      const result = other.importAccounts(exported);
      expect(result).toEqual({ imported: 2, skipped: 0, errors: [] });
      expect(other.listAccounts()).toHaveLength(2);
      expect(otherSecrets.secrets.size).toBe(0);
      expect(other.listAccounts().every((account) => account.hasCredential === false)).toBe(true);
    } finally {
      otherStorage.close();
      fs.rmSync(otherRoot, { recursive: true, force: true });
    }
  });
});
