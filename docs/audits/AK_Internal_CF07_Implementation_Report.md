# AK Internal — CF-07 Implementation and Testing Report

**Document ID:** DOC-036
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-07
**Scope:** Network core completion only (proxy library, bulk assignment, pre-save connection
test, health clarity). No unrelated features.

---

## 1. Summary

CF-07 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-07 | Schema v5 `proxy_profiles` library table | Implemented + migration tested |
| CF-07 | Proxy library CRUD with vault-backed credentials | Implemented + tested |
| CF-07 | Pre-save / saved-entry connection test (success, auth failure, unreachable) | Implemented + tested against real local proxies |
| CF-07 | Bulk assignment to stopped sessions with explicit-sharing rule and pre-validation | Implemented + tested |
| CF-07 | Health clarity: one consistent label, verified vs stale IP, last error category | Implemented + E2E |
| CF-07 | Network page library panel, test buttons, bulk form and health list | Implemented; UI not automated |

Verification gate: **ESLint clean**, **44 test files / 200 tests pass** (was 43 / 194),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**26 PASS / 0 FAIL / 1 BLOCKED** (was 25 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-06)

DOC-030 acceptance criteria:

> Proxy library CRUD; assign to one/many sessions; pre-save connection test reports
> success/auth failure; fail-closed/egress regressions stay green.

| Criterion | Implementation |
|---|---|
| Library CRUD | `proxy_profiles` repository + `ProxyManager` create/update/delete/list |
| Assign to one/many | `SessionManager.assignProxyLibraryToSessions` |
| Pre-save test reports success/auth failure | `ProxyManager.testProxyConnection` returns `connected`, `auth_failed`, `proxy_unreachable` or `timeout` |
| Fail-closed/egress regressions green | Full suite passes, including the existing proxy isolation, WebRTC and fail-closed tests |

---

## 3. Implementation

### 3.1 Storage (schema v5)

**Files:** `src/core/storage/schema.js`,
`src/core/storage/repositories/proxyLibraryRepository.js`, `src/core/storage/index.js`

- Migration `005_proxy_library` creates `proxy_profiles` (label, type, protocol, server,
  bypass, has_auth, timestamps) with indexes. Credentials are never stored in SQLite.
- Existing v4 databases upgrade in place and keep all accounts and sessions (the v3 -> v5
  path is covered by the storage lifecycle and account repository tests).

### 3.2 Proxy library and connection test

**File:** `src/core/proxy-manager/proxyManager.js`

- `createProxyLibraryEntry`, `updateProxyLibraryEntry`, `deleteProxyLibraryEntry`,
  `listProxyLibrary`, `getProxyLibraryEntry`.
- Labels are validated (1-60 characters, no control characters); endpoints use the existing
  proxy URL validation; duplicate servers are rejected.
- Credentials are saved under `proxy_library_<id>` in the injected secret store; public
  entries expose `hasAuth` only. Deleting an entry deletes its vault value.
- `resolveProxyLibraryEntry` is main-process-only and returns credentials to the caller
  (never over IPC).
- `testProxyConnection({ proxy, credentials, targetUrl, timeoutMs })` opens a real tunnel
  through HTTP/HTTPS/SOCKS4/SOCKS5 using the existing `fetchViaProxy` transport and returns
  a sanitized result. `targetUrl` defaults to the configured egress check URL; the UI omits
  it.
- `getHealthOverview()` maps each binding to one label: Healthy, Degraded, Unreachable,
  Verified (no live monitor), Configured not verified, Not configured or Unknown, with
  verified IP, stale-IP flag and last error category.

### 3.3 Bulk assignment

**File:** `src/core/session-manager/sessionManager.js`

- `assignProxyLibraryToSessions(libraryId, sessionIds, { sharedAllowed, policy })`.
- Validates the whole request first: 1-50 unique session IDs, every session exists and is
  stopped, and one endpoint can only go to several sessions with explicit sharing.
- Rejects a target if the endpoint is bound elsewhere without sharing; permits it when
  every existing binding is explicitly shared.
- Applies through the existing `configureSessionProxy` path, so uniqueness, secret
  handling and metadata persistence are unchanged. A partial failure returns a clear
  aggregated error.

### 3.4 IPC, bridge and UI

- Eight allow-listed channels: `proxy:libraryList`, `proxy:librarySave`,
  `proxy:libraryUpdate`, `proxy:libraryDelete`, `proxy:libraryTest`,
  `proxy:testConnection`, `proxy:libraryAssign`, `proxy:healthOverview`.
  Every handler validates the sender, the library ID (`lib_...`), session IDs and payloads.
- `useProxyLibrary` hook + `ProxyLibraryPanel` on the Network page: saved endpoints,
  test/edit/delete, a draft form with **Test connection** before saving, bulk assignment
  with session checkboxes and a sharing checkbox, and a session health list.

---

## 4. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/storage/schema.js` | Source | Schema v5 migration |
| `src/core/storage/repositories/proxyLibraryRepository.js` | Source (new) | Library metadata CRUD |
| `src/core/storage/index.js` | Source | Expose the library repository |
| `src/core/proxy-manager/proxyManager.js` | Source | Library, vault, connection test, health labels |
| `src/core/session-manager/sessionManager.js` | Source | Bulk assignment with pre-validation |
| `src/shared/validation/proxy.js` | Source | Library label validation |
| `src/main/index.js` | Main | Wire the library repository |
| `src/main/proxy/proxyIpcHandlers.js` | Main | Eight channels + validation |
| `src/preload/index.cjs` | Bridge | Library methods/channels |
| `src/renderer/services/api.js` | Bridge | Library wrappers |
| `src/renderer/hooks/useProxyLibrary.js` | UI (new) | Library state and actions |
| `src/renderer/components/ProxyLibraryPanel.jsx` + `.module.css` | UI (new) | Library, test, bulk, health |
| `src/renderer/pages/NetworkPage.jsx` | UI | Renders the panel |
| `src/shared/constants/ipcChannels.json` | Config | Eight proxy channels |
| `tests/unit/proxyLibrary.test.js` | Test (new) | 6 tests: CRUD, vault, real connection test, bulk rules, atomic pre-check |
| `tests/unit/accountRepository.test.js`, `tests/unit/proxyIpcAndMigration.test.js` | Test | Schema version assertions |
| `tests/e2e/embedded/main.js` | Test | E2E-24 library/test/bulk/health; E2E-04 now waits for navigation |

No secret-handling code was changed beyond adding the library vault key namespace.

---

## 5. Testing evidence

### 5.1 Developer testing

- `proxyLibrary.test.js` (6): library CRUD/vault, duplicate/label/URL rejection, update/clear
  credentials, real authenticated proxy test (success + `auth_failed` + unreachable port),
  sharing rule, atomic pre-validation.
- Schema upgrade assertions updated for v5.

### 5.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **44 files / 200 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **26 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 5.3 Real browser testing

E2E-24 in the real Electron runtime: an authenticated local proxy was saved to the
library, tested successfully with credentials and reported `auth_failed` without them, then
assigned to two stopped sessions with explicit sharing; both bindings appeared in the
health overview with labels. E2E-04 was made deterministic by waiting for the navigation
state instead of a fixed delay (pre-existing flake, no product change).

---

## 6. Remaining limitations

1. The Network page library UI is not covered by an automated renderer test (no UI test
   framework; planned CF-16).
2. Library entries are manual proxy endpoints only; Tor bindings are still configured per
   session.
3. The connection test proves reachability and authentication, not the final egress IP;
   use Verify Egress for that.
4. Sharing the same endpoint across sessions is an explicit opt-in; it is still one exit.
5. Vault credentials inherit the safeStorage OS-user boundary.
6. Trusted-certificate embedded HTTPS remains BLOCKED; the geolocation callback stays
   pending; capacity above 2 sessions is unmeasured; Windows 11 only.

---

## 7. Documentation and tracking updates

- This report is **DOC-036**, registered in `docs/Document_Register.xlsx` (v2.9; v2.8
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.5** with
  the CF-07 re-run; earlier sections are retained.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Security & Audit, Decisions, Release Readiness and Dashboard.

---

## 8. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 9. Next step

Awaiting owner approval of CF-07. The next roadmap package is **CF-08** (Task Manager) and
has not been started.
