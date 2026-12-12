// AccountManager: account metadata CRUD, optional OS-encrypted credential vault,
// session linking and secret-free import/export.
//
// The credential value is handed only to the injected secret store. Public
// account objects expose a hasCredential status, never the value.

import {
  ACCOUNT_EXPORT_FORMAT,
  ACCOUNT_EXPORT_VERSION,
  generateAccountId,
  validateAccountImportPayload,
  validateAccountInput,
  validateAccountSecret,
} from '../../shared/validation/account.js';
import { redactString } from '../logging/redact.js';

export class AccountManager {
  /**
   * @param {{
   *   accountRepository: object,
   *   secretStore: { saveSecret: Function, loadSecret: Function, deleteSecret?: Function },
   *   sessionLinker?: {
   *     link?: (accountId: string, sessionId: string) => object,
   *     unlink?: (sessionId: string) => object,
   *     list?: (accountId: string) => Array<object>,
   *     clearLinks?: (accountId: string) => number,
   *   } | null,
   *   logger?: { info: Function, warn: Function, error: Function },
   * }} options
   */
  constructor(options = {}) {
    if (!options.accountRepository) {
      throw new Error('AccountManager requires accountRepository.');
    }
    if (!options.secretStore || typeof options.secretStore.saveSecret !== 'function') {
      throw new Error('AccountManager requires a secretStore.');
    }
    this._repository = options.accountRepository;
    this._secretStore = options.secretStore;
    this._sessionLinker = options.sessionLinker || null;
    this._logger = options.logger || null;
  }

  _secretKey(accountId) {
    return `account_${accountId}`;
  }

  _requireAccount(accountId) {
    const account = this._repository.getById(accountId);
    if (!account) {
      throw new Error(`Account "${accountId}" was not found.`);
    }
    return account;
  }

  /**
   * Sanitized public shape: never includes a credential value.
   * @param {object} account
   */
  _toPublic(account) {
    if (!account) return null;
    return Object.freeze({
      id: account.id,
      name: account.name,
      username: account.username,
      email: account.email,
      group: account.group,
      notes: account.notes,
      hasCredential: Boolean(account.hasCredential),
      status: account.status,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    });
  }

  /**
   * @param {{ search?: string, group?: string }} [options]
   */
  listAccounts(options = {}) {
    return this._repository.listAll(options).map((account) => this._toPublic(account));
  }

  listGroups() {
    return this._repository.listGroups();
  }

  getAccount(accountId) {
    return this._toPublic(this._repository.getById(accountId));
  }

  /**
   * Create an account. An optional `password` is written only to the vault.
   * @param {object} input
   */
  createAccount(input) {
    const check = validateAccountInput(input, { requireName: true });
    if (!check.valid) {
      throw new Error(check.error);
    }

    const id = generateAccountId();
    let hasCredential = false;
    if (input?.password !== undefined && input.password !== null && input.password !== '') {
      const secret = validateAccountSecret(input.password);
      if (!secret.valid) {
        throw new Error(secret.error);
      }
      this._secretStore.saveSecret(this._secretKey(id), { password: secret.value });
      hasCredential = true;
    }

    try {
      const created = this._repository.create({ id, ...check.value, hasCredential });
      return this._toPublic(created);
    } catch (err) {
      if (hasCredential) {
        try {
          this._secretStore.deleteSecret?.(this._secretKey(id));
        } catch {
          // Best-effort rollback of the vault entry.
        }
      }
      throw err;
    }
  }

  /**
   * Update metadata and optionally replace or clear the vault credential.
   * `password: ''` or `null` clears it; any other string replaces it.
   * @param {string} accountId
   * @param {object} patch
   */
  updateAccount(accountId, patch) {
    this._requireAccount(accountId);
    const payload = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const { password, ...metadata } = payload;

    if (Object.keys(metadata).length > 0) {
      const check = validateAccountInput(metadata, { requireName: false });
      if (!check.valid) {
        throw new Error(check.error);
      }
      this._repository.update(accountId, check.value);
    }

    if (password !== undefined) {
      if (password === '' || password === null) {
        this.clearCredential(accountId);
      } else {
        this.setCredential(accountId, password);
      }
    }

    return this.getAccount(accountId);
  }

  /**
   * Store a credential in the vault and flag its presence. Returns status only.
   * @param {string} accountId
   * @param {string} secret
   */
  setCredential(accountId, secret) {
    this._requireAccount(accountId);
    const check = validateAccountSecret(secret);
    if (!check.valid) {
      throw new Error(check.error);
    }
    this._secretStore.saveSecret(this._secretKey(accountId), { password: check.value });
    this._repository.setHasCredential(accountId, true);
    this._logger?.info('Account credential stored in the OS vault', { accountId });
    return { accountId, hasCredential: true };
  }

  /**
   * Remove a stored credential.
   * @param {string} accountId
   */
  clearCredential(accountId) {
    this._requireAccount(accountId);
    try {
      this._secretStore.deleteSecret?.(this._secretKey(accountId));
    } catch (err) {
      this._logger?.warn('Failed to delete an account credential', {
        accountId,
        error: redactString(String((err && err.message) || err)),
      });
      throw err;
    }
    this._repository.setHasCredential(accountId, false);
    return { accountId, hasCredential: false };
  }

  /**
   * Credential presence only - never the value.
   * @param {string} accountId
   */
  getCredentialStatus(accountId) {
    const account = this._requireAccount(accountId);
    return { accountId, hasCredential: Boolean(account.hasCredential) };
  }

  /**
   * Delete an account, its credential and its session links.
   * @param {string} accountId
   */
  deleteAccount(accountId) {
    this._requireAccount(accountId);

    let clearedLinks = 0;
    if (this._sessionLinker?.clearLinks) {
      clearedLinks = this._sessionLinker.clearLinks(accountId) || 0;
    }

    try {
      this._secretStore.deleteSecret?.(this._secretKey(accountId));
    } catch (err) {
      this._logger?.warn('Failed to delete an account credential during deletion', {
        accountId,
        error: redactString(String((err && err.message) || err)),
      });
    }

    this._repository.deleteById(accountId);
    return { deleted: true, accountId, clearedLinks };
  }

  /**
   * Link a session to an account.
   * @param {string} accountId
   * @param {string} sessionId
   */
  linkSession(accountId, sessionId) {
    this._requireAccount(accountId);
    if (!this._sessionLinker?.link) {
      throw new Error('Session linking is not configured.');
    }
    return this._sessionLinker.link(accountId, sessionId);
  }

  /**
   * Remove a session's account link.
   * @param {string} sessionId
   */
  unlinkSession(sessionId) {
    if (!this._sessionLinker?.unlink) {
      throw new Error('Session linking is not configured.');
    }
    return this._sessionLinker.unlink(sessionId);
  }

  /**
   * List sessions linked to an account.
   * @param {string} accountId
   */
  listSessionsForAccount(accountId) {
    this._requireAccount(accountId);
    return this._sessionLinker?.list ? this._sessionLinker.list(accountId) : [];
  }

  /**
   * Metadata export. Credential values are never included; hasCredential is a
   * status flag only.
   */
  exportAccounts() {
    const accounts = this._repository.listAll().map((account) => ({
      name: account.name,
      username: account.username,
      email: account.email,
      group: account.group,
      notes: account.notes,
      status: account.status,
      hasCredential: Boolean(account.hasCredential),
    }));

    return {
      format: ACCOUNT_EXPORT_FORMAT,
      version: ACCOUNT_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      secretsIncluded: false,
      accounts,
    };
  }

  /**
   * Import account metadata from an export payload. Secrets are never imported.
   * Duplicate name+username pairs are skipped.
   * @param {unknown} payload
   */
  importAccounts(payload) {
    const check = validateAccountImportPayload(payload);
    if (!check.valid) {
      throw new Error(check.error);
    }

    const seen = new Set(
      this._repository.listAll().map((account) => `${account.name}\u0000${account.username}`)
    );
    const errors = [];
    let imported = 0;
    let skipped = 0;

    for (let i = 0; i < check.value.accounts.length; i += 1) {
      const entry = check.value.accounts[i];
      const validated = validateAccountInput(entry, { requireName: true });
      if (!validated.valid) {
        errors.push(`Row ${i + 1}: ${validated.error}`);
        continue;
      }

      const key = `${validated.value.name}\u0000${validated.value.username}`;
      if (seen.has(key)) {
        skipped += 1;
        continue;
      }
      seen.add(key);

      try {
        this._repository.create({
          id: generateAccountId(),
          ...validated.value,
          hasCredential: false,
        });
        imported += 1;
      } catch (err) {
        errors.push(`Row ${i + 1}: ${redactString(String((err && err.message) || err))}`);
      }
    }

    return { imported, skipped, errors };
  }
}
