# AK Internal — RA-21 SQLite Driver Decision & Storage Architecture

**Date:** 2026-12-09  
**Scope:** `RA-21` SQLite driver evaluation inside Electron 45.6.2 (Node 24.23.0) and Phase 2 persistence design.

---

## 1. Driver Comparison

| Criterion | Node built-in `node:sqlite` | `better-sqlite3` |
|---|---|---|
| Electron 45.6.2 / Node 24.23.0 runtime | **Verified working unflagged** (`DatabaseSync`, `backup`, WAL, `VACUUM INTO`) | Requires native C++ compilation & Electron ABI rebuild |
| Synchronous API | Yes (`DatabaseSync`) — matches main-process repository needs | Yes |
| Native module & packaging risk | **Zero** native addons (`package.json` stays lean; no Visual Studio Build Tools or per-OS prebuilds) | High (`electron-rebuild` / CI per OS & ABI) |
| Windows / Linux portability | Uses embedded Node 24.23.0 on both OSes (Linux runtime still pending `RA-19`) | Requires per-OS native binaries |
| Transactions & backups | Verified `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`, `PRAGMA journal_mode = WAL`, `sqlite.backup()`, `VACUUM INTO` | Supported via native bindings |
| Maintenance overhead | Zero external dependency | Tracks Electron V8/ABI updates |

## 2. Decision (`RA-21`)

- **Selected Driver:** **`node:sqlite` (`DatabaseSync`)** embedded in Electron 45.6.2 (`Node 24.23.0`), with no ORM.
- **Verification Evidence (Electron 45.6.2 on Windows 11 x64):**
  - `nodeSqliteAvailable: true`
  - `walSupported: true`
  - `transactionRollbackOk: true`
  - `backupSupported: true`, `backupOk: true`, `vacuumIntoOk: true`
  - `error: null`

## 3. Schema & Security Summary

- **Database Location:** `%APPDATA%\AK Internal\ak-internal.db` (resolved via Electron `app.getPath('userData')`; `$XDG_CONFIG_HOME/AK Internal/ak-internal.db` on Linux).
- **Tables:**
  - `schema_migrations (version PRIMARY KEY, name, applied_at)`
  - `app_metadata (key PRIMARY KEY, value, updated_at)`
  - `sessions (id AUTOINCREMENT, session_id UNIQUE, name, status, profile_id, profile_dir, start_url, proxy_config, created_at, updated_at, last_used_at, last_stopped_at)` with indexes on `session_id`, `status`, `profile_id`
  - `settings (key PRIMARY KEY, value, updated_at)`
- **Secrets & Profiles:** Proxy passwords and usernames are **never** stored in SQLite (`proxy_config` stores sanitized `{ server, hasAuth, bypass }` only); credentials remain encrypted via Electron `safeStorage` (`secrets/`). Deleting session metadata removes only the SQLite row and secret entry while preserving the Chromium profile directory.
- **Legacy Migration:** Existing `sessions.json` is imported idempotently inside a transaction on startup and never deleted or modified.
