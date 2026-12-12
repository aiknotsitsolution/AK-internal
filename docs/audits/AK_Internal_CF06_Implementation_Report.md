# AK Internal — CF-06 Implementation and Testing Report

**Document ID:** DOC-035
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-06
**Scope:** Account Manager only (schema v4, CRUD, session link, optional safeStorage vault,
search/group, import/export without secrets). No unrelated features.

---

## 1. Summary

CF-06 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-06 | Schema v4: `accounts` table, nullable `sessions.account_id` | Implemented + migration tested |
| CF-06 | Account repository with escaped search and grouping | Implemented + tested |
| CF-06 | AccountManager CRUD, grouping, search | Implemented + tested |
| CF-06 | Optional credential vault through the OS secret store | Implemented + tested with real safeStorage |
| CF-06 | Session link / unlink / clear-on-delete | Implemented + tested |
| CF-06 | Metadata import/export that never includes credentials | Implemented + tested |
| CF-06 | Accounts page (list, filters, create/edit, vault actions, linking) | Implemented; UI not automated |
| CF-05 follow-up | Independent audit + archive rollback fix | Audit recorded in DOC-034 v1.1 |

Verification gate: **ESLint clean**, **43 test files / 194 tests pass** (was 40 / 176),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**25 PASS / 0 FAIL / 1 BLOCKED** (was 23 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-05)

DOC-030 acceptance criteria for the Account Manager:

> CRUD + link/unlink + search/group; secrets only via safeStorage; no secret in
> SQLite/logs/IPC; import/export excludes secrets by default; tests.

| Criterion | Implementation |
|---|---|
| CRUD | `AccountManager` create/read/update/delete with validation |
| Link/unlink | `sessions.account_id`, `SessionManager.linkSessionToAccount` / `unlinkSessionFromAccount` / `clearAccountLinks` |
| Search/group | Parameterized SQL `LIKE ... ESCAPE` over name/username/email/group; group filter and distinct groups |
| Secrets only via safeStorage | Password handed to the injected secret store (`createSecretStore` -> `safeStorage`); SQLite stores only `has_credential` |
| No secret in SQLite/logs/IPC | Verified by E2E-23 and the integration test; public objects expose `hasCredential` only |
| Import/export excludes secrets | `exportAccounts()` writes metadata plus `hasCredential`; import always creates accounts without credentials |
| Tests | Repository, validation, manager, integration with SQLite + SessionManager, real-Electron vault E2E |

---

## 3. Implementation

### 3.1 Storage (schema v4)

**Files:** `src/core/storage/schema.js`, `src/core/storage/repositories/accountRepository.js`,
`src/core/storage/repositories/sessionRepository.js`, `src/core/storage/index.js`

- Migration `004_account_manager` creates `accounts` (id, name, username, email, group_name,
  notes, has_credential, status, timestamps) with indexes, adds `account_id` to `sessions`
  and indexes it.
- Upgrade from v3 is idempotent and preserves existing sessions (tested).
- The account repository uses parameterized SQL only. Search input is escaped so `%` and `_`
  are literal characters, not wildcards.
- Session rows now map `accountId`; link/unlink/list-by-account/clear-links are provided for
  both SQLite and the legacy JSON store (which persists `accountId` through `SessionStore`).

### 3.2 AccountManager and vault

**Files:** `src/core/account-manager/accountManager.js`,
`src/shared/validation/account.js`

- Validation: name required (<=60, no control characters), username <=120, email format,
  group <=40, notes <=500, status `active|disabled`, secret 1..512 characters.
- Credential handling is write-only: `createAccount({password})`, `setCredential`,
  `clearCredential`, `getCredentialStatus` (never the value).
- Deleting an account clears its session links and vault entry first.
- Import validates the export marker/version/row limit, reports per-row errors, skips
  duplicates by name+username, and never restores credentials.
- IDs are `acct_<timestamp>_<random>`.

### 3.3 IPC, bridge and UI

- Twelve allow-listed channels (`accounts:*`) with sender validation, account/session ID
  validation and payload validation. Export/import use native save/open dialogs - the
  renderer never supplies a file path.
- Preload mirrors the channels (`tests/unit/ipcChannels.test.js` enforces parity); the
  renderer client forwards every argument (pinned by `rendererApiBridge.test.js`).
- `useAccounts` hook and a new **Accounts** route/page: search, group filter, account cards,
  create/edit form, vault status with set/replace/clear, session link/unlink, confirmed
  delete, metadata export/import.

---

## 4. Security properties

- No password, token or decrypted vault value is written to SQLite, logs, IPC responses or
  export files. Only `has_credential` crosses the database boundary.
- The UI never displays a stored credential; inputs are `type="password"` and cleared after
  use.
- Vault files are written by `safeStorage.encryptString` with mode 0600; the E2E confirmed
  the plaintext is absent from the encrypted file.
- The account link is metadata only: it associates a session with an account record; it does
  not inject credentials into a browser or automate logins.
- The vault inherits safeStorage's OS-user boundary (a same-user process can decrypt).

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/storage/schema.js` | Source | Schema v4 migration |
| `src/core/storage/repositories/accountRepository.js` | Source (new) | Account metadata CRUD/search/groups |
| `src/core/storage/repositories/sessionRepository.js` | Source | `account_id` mapping and link methods |
| `src/core/storage/index.js` | Source | Expose the account repository |
| `src/core/account-manager/accountManager.js` | Source (new) | CRUD, vault, links, import/export |
| `src/shared/validation/account.js` | Source (new) | Account/secret/export validation |
| `src/core/session-manager/sessionManager.js` | Source | Link/unlink/list/clear account methods |
| `src/core/session-manager/sessionStore.js` | Source | Persist `accountId` in the JSON fallback |
| `src/main/index.js` | Main | Wire AccountManager + session linker |
| `src/main/ipc/index.js` | Main | Account channels, validation, dialogs |
| `src/preload/index.cjs` | Bridge | Account methods/channels |
| `src/renderer/services/api.js` | Bridge | Account wrappers |
| `src/renderer/hooks/useAccounts.js` | UI (new) | Account state and actions |
| `src/renderer/pages/AccountsPage.jsx` + `.module.css` | UI (new) | Accounts page |
| `src/renderer/app/routes.jsx` | UI | Accounts route |
| `src/shared/constants/ipcChannels.json` | Config | Twelve account channels |
| `tests/unit/accountManager.test.js` | Test (new) | 9 tests |
| `tests/unit/accountRepository.test.js` | Test (new) | 4 tests (schema v4, CRUD/search, links, upgrade) |
| `tests/integration/accountsLifecycle.test.js` | Test (new) | 5 tests (vault, links, delete, restart, export) |
| `tests/unit/proxyIpcAndMigration.test.js` | Test | Schema version expectation updated to v4 |
| `tests/e2e/embedded/main.js` | Test | E2E-23/23b real safeStorage vault |

---

## 6. Testing evidence

### 6.1 Developer testing

- Account manager, repository, proxy migration and storage lifecycle suites pass.
- Integration stack (SQLite v4 + SessionManager + AccountManager) passes 5/5.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **43 files / 194 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **25 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 6.3 Real Electron vault test (E2E-23)

With the real `safeStorage` (DPAPI) in the Electron main process:

- account created with a password, session linked;
- SQLite `accounts` rows and the metadata export do not contain the password;
- the vault file exists but does not contain the plaintext password;
- credential status is `true`, the link is visible on the session;
- deleting the account removed the vault file and the link.

---

## 7. Remaining limitations

1. The Accounts UI has no automated renderer test (no UI test framework yet; planned CF-16). It is covered by the production build and smoke load only.
2. The vault inherits safeStorage's same-user boundary; if OS encryption is unavailable, the secret store falls back to memory for the current run only.
3. Import/export is metadata only by design; profiles are exported separately (CF-05).
4. Linking is metadata only - it does not automate logins or transfer credentials to a browser.
5. Credentials cannot be viewed or copied by design; only replaced or cleared.
6. Trusted-certificate embedded HTTPS remains BLOCKED; the geolocation callback stays pending; capacity above 2 sessions is unmeasured; Windows 11 only.
7. From the CF-05 audit: stale lock files in bundles, empty-bundle import and raw `EBUSY` messages remain open for CF-14/CF-18.

---

## 8. Documentation and tracking updates

- This report is **DOC-035**, registered in `docs/Document_Register.xlsx` (v2.8; v2.7 archived).
- `docs/audits/AK_Internal_CF05_Implementation_Report.md` (DOC-034) moves to **v1.1** with the
  independent audit findings and the archive rollback fix.
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.4** with the
  CF-06 re-run; earlier sections are retained.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Security & Audit, Decisions, Release Readiness and Dashboard.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 10. Next step

Awaiting owner approval of CF-06. The next roadmap package is **CF-07** (Network core
completion) and has not been started.
