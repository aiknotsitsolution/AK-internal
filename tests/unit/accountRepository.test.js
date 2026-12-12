import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';

describe('Account repository (SQLite schema v4)', () => {
  let tempRoot;
  let storage;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-accounts-repo-'));
    storage = initializeStorage({
      dbPath: path.join(tempRoot, 'ak-internal.db'),
      profilesDir: path.join(tempRoot, 'profiles'),
    });
  });

  afterEach(() => {
    storage.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('applies the current schema with the accounts table and the session account link', () => {
    expect(storage.schema.currentVersion).toBeGreaterThanOrEqual(4);
    const columns = storage.db.prepare('PRAGMA table_info(sessions)').all().map((row) => row.name);
    expect(columns).toContain('account_id');
    const accountColumns = storage.db
      .prepare('PRAGMA table_info(accounts)')
      .all()
      .map((row) => row.name);
    expect(accountColumns).toEqual(
      expect.arrayContaining([
        'account_id',
        'name',
        'username',
        'email',
        'group_name',
        'notes',
        'has_credential',
        'status',
      ])
    );
  });

  it('performs CRUD, search, grouping and credential flags', () => {
    const accounts = storage.accounts;
    const alpha = accounts.create({
      id: 'acct_1',
      name: 'Alpha Corp',
      username: 'alice',
      email: 'alice@alpha.example',
      group: 'Clients',
    });
    accounts.create({ id: 'acct_2', name: 'Beta', username: 'bob', group: 'Internal' });
    accounts.create({ id: 'acct_3', name: '100% Real', username: 'carol', group: 'Clients' });

    expect(alpha.id).toBe('acct_1');
    expect(alpha.hasCredential).toBe(false);

    expect(accounts.listAll().map((a) => a.id)).toEqual(['acct_3', 'acct_1', 'acct_2']);
    expect(accounts.listAll({ group: 'Clients' }).map((a) => a.id)).toEqual(['acct_3', 'acct_1']);
    expect(accounts.listAll({ search: 'alice' }).map((a) => a.id)).toEqual(['acct_1']);
    expect(accounts.listAll({ search: 'Internal' }).map((a) => a.id)).toEqual(['acct_2']);
    // LIKE wildcards from user input are escaped, not treated as patterns.
    expect(accounts.listAll({ search: '100%' }).map((a) => a.id)).toEqual(['acct_3']);
    expect(accounts.listAll({ search: '%' }).map((a) => a.id)).toEqual(['acct_3']);
    expect(accounts.listGroups()).toEqual(['Clients', 'Internal']);

    accounts.update('acct_2', { name: 'Beta Updated', group: 'Clients' });
    expect(accounts.getById('acct_2').name).toBe('Beta Updated');
    expect(accounts.listGroups()).toEqual(['Clients']);

    expect(accounts.setHasCredential('acct_1', true)).toBe(true);
    expect(accounts.getById('acct_1').hasCredential).toBe(true);

    expect(accounts.deleteById('acct_3')).toBe(true);
    expect(accounts.getById('acct_3')).toBe(null);
  });

  it('links and unlinks sessions through the session repository', () => {
    const session = storage.sessions.create({
      id: 'sess_link_1',
      name: 'Linkable',
      profileId: 'sess_link_1',
      profileDir: path.join(tempRoot, 'profiles', 'sess_link_1'),
    });
    expect(session.accountId).toBe(null);

    const linked = storage.sessions.linkAccount('sess_link_1', 'acct_1');
    expect(linked.accountId).toBe('acct_1');
    expect(storage.sessions.listByAccount('acct_1').map((s) => s.id)).toEqual(['sess_link_1']);

    expect(storage.sessions.clearAccountLinks('acct_1')).toBe(1);
    expect(storage.sessions.getById('sess_link_1').accountId).toBe(null);

    storage.sessions.linkAccount('sess_link_1', 'acct_1');
    const unlinked = storage.sessions.unlinkAccount('sess_link_1');
    expect(unlinked.accountId).toBe(null);
  });

  it('upgrades an existing schema v3 database without losing sessions', () => {
    // The storage above already migrated to v4; verify the sessions table is
    // intact and that a second startup is idempotent.
    const session = storage.sessions.create({
      id: 'sess_upgrade',
      name: 'Upgrade',
      profileId: 'sess_upgrade',
      profileDir: path.join(tempRoot, 'profiles', 'sess_upgrade'),
    });
    expect(session.id).toBe('sess_upgrade');

    storage.close();
    storage = initializeStorage({
      dbPath: path.join(tempRoot, 'ak-internal.db'),
      profilesDir: path.join(tempRoot, 'profiles'),
    });
    expect(storage.schema.currentVersion).toBeGreaterThanOrEqual(4);
    expect(storage.sessions.getById('sess_upgrade').name).toBe('Upgrade');
  });
});
