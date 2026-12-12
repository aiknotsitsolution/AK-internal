# AK Internal — Phase 4 Network Isolation & Proxy Architecture Audit

**Date:** 2026-12-09  
**Baseline:** `5629e38` (`master`)  
**Scope:** Pre-implementation read-only audit of existing proxy, browser, storage, and security paths.

---

## 1. Existing Implementation & Reusable Components

- **Proxy validation & sanitization:** `src/shared/validation/proxy.js` (`validateProxyConfig`, `sanitizeProxyConfig`) supports `http:`, `https:`, `socks4:`, `socks5:`, rejects embedded `user:pass@` in server URLs, and strips `username`/`password` from persisted/IPC shapes.
- **Encrypted secret storage:** `src/main/platform/secretStore.js` wraps Electron `safeStorage` (`DPAPI` on Windows, `libsecret`/`kwallet` on Linux) under `%APPDATA%\AK Internal\secrets\<sessionId>.bin`, with an explicit non-disk fallback only when OS encryption is unavailable.
- **Secret redaction:** `src/core/logging/redact.js` masks sensitive object keys (`password`, `proxyPassword`, `token`, `cookie`, etc.) and inline URL credentials (`user:pass@host`).
- **External browser worker:** `src/core/browser-manager/localPlaywrightWorker.js` passes `{ server, username, password, bypass }` to `chromium.launchPersistentContext()` before initial navigation.
- **Embedded browser worker:** `src/main/browser/embeddedWebContentsWorker.js` configures `embSession.setProxy(...)` before `loadURL()` and responds to `407` proxy challenges via `webContents.on('login')` (capped at 2 auth attempts).
- **SQLite persistence:** `src/core/storage/` (`database.js`, `schema.js`, `migrations.js`, `sessionRepository.js`, `settingsRepository.js`) uses `node:sqlite` (`WAL`, parameterized SQL, transactions) and stores sanitized JSON `{ server, hasAuth, bypass }` in `sessions.proxy_config`.
- **Canonical security boundary:** `src/main/security/originPolicy.js`, `permissions.js`, `csp.js`, `ipc/index.js`, and `src/preload/index.cjs` enforce `W-1` CSP, `W-2` exact origin/top-level frame checks, deny-by-default permissions, and restricted redirects.

---

## 2. Answers to the 12 Audit Questions

1. **How are proxy configurations currently created and validated?**  
   At session creation (`createSession`) or update (`updateSession`) via `validateProxyConfig()` in `src/shared/validation/proxy.js`, and re-validated in `SessionManager._prepareLaunch()` right before launch.
2. **How are proxy credentials encrypted and decrypted?**  
   In main process only via `createSecretStore()` (`Electron safeStorage.encryptString` / `decryptString`), stored in `secrets/<sessionId>.bin`.
3. **How does the external browser apply HTTP/HTTPS/SOCKS proxies?**  
   `LocalPlaywrightWorker.launch()` passes `buildProxyOption(proxy)` to `chromium.launchPersistentContext(profileDir, launchOptions)`.
4. **How does the embedded browser apply proxies through `session.setProxy()`?**  
   `EmbeddedWebContentsWorker.launch()` converts `proxy` via `buildElectronProxyConfig()` (`mode: 'fixed_servers'`, `proxyRules`, optional `proxyBypassRules`, or `mode: 'direct'`) and awaits `embSession.setProxy(proxyConfig)`.
5. **Does proxy configuration happen before the first navigation?**  
   **Yes** in both engines: Playwright receives `proxy` at process launch; Electron awaits `embSession.setProxy()` before `loadURL()`.
6. **Can an active session accidentally fall back to a direct connection?**  
   **Yes (Gap).** There is currently no `proxyRequired` / `allowDirectFallback` policy or runtime connectivity/auth fail-closed gate: if `proxy` is configured without auth or fails mid-session, or if a user configures `bypass` or proxy becomes unreachable without strict blocking, Chromium errors on that request or bypasses rules without explicit policy enforcement or egress verification.
7. **Can two sessions unintentionally share the same proxy allocation?**  
   **Yes (Gap).** Two sessions can specify the exact same `server` URL with no allocation ID, binding table, or shared-allocation guard.
8. **How are proxy authentication failures handled?**  
   - *Embedded:* `webContents.on('login')` supplies credentials up to 2 attempts, then sets `lastError = 'Proxy authentication failed after multiple attempts.'`, but does not block subsequent navigation attempts if `proxyRequired` is enabled.
   - *External:* Playwright surfaces Chromium `ERR_PROXY_AUTH_REQUESTED` / `ERR_TUNNEL_CONNECTION_FAILED` on initial `startUrl` navigation; if `startUrl === 'about:blank'`, startup succeeds without verifying proxy auth.
9. **What happens when a proxy becomes unavailable?**  
   No periodic health monitor or mid-session failover/block exists; individual page loads fail at Chromium's network layer while the session remains `running`.
10. **Are proxy settings preserved across application restarts?**  
    **Yes.** Sanitized `proxy_config` persists in SQLite (`sessions`), and encrypted credentials persist in `secrets/<sessionId>.bin`.
11. **Are proxy credentials excluded from IPC responses, SQLite, logs, and renderer state?**  
    **Yes.** `sanitizeProxyConfig()` removes `username` and `password` before persistence, `SessionStore`, SQLite, and IPC responses; `SessionsPage` clears `proxyPassword` immediately on submit.
12. **Are there any differences in proxy behavior between embedded and external sessions?**  
    **Yes.** External Playwright uses Chromium's process-wide `--proxy-server` equivalent via Playwright `launchPersistentContext`, whereas Embedded uses Electron `session.fromPath()` + `Session.setProxy()` + `webContents.on('login')`. Note also that Electron `WebContentsView` does not currently set `setWebRTCIPHandlingPolicy('disable_non_proxied_udp')`, and Playwright does not pass WebRTC leak-mitigation flags yet.

---

## 3. Identified Gaps & Required Phase 4 Changes

| Area | Gap Identified | Phase 4 Requirement |
|---|---|---|
| Provider abstraction | Proxy config is a raw `{ server, ... }` blob on `sessions` | Introduce `ProxyProvider` interface (`allocateProxy`, `releaseProxy`, `getAllocationStatus`, `rotateProxy`) + `ManualProxyProvider` |
| Session-wise binding | No `allocation_id`, no anti-sharing guard | Add `ProxySessionBinding` + SQLite `proxy_allocations` table (schema v2) |
| Fail-closed policy | No `proxyRequired` / `allowDirectFallback` enforcement | Enforce fail-closed pre-launch and active-navigation blocking when `proxyRequired && !allowDirectFallback` |
| Egress verification | Proxy is assumed working if launch succeeds | Add `EgressVerifier` (configurable primary + fallback endpoints, IP parsing, timeout, direct vs proxy comparison) |
| Leak mitigation | No WebRTC IP handling policy or DNS/leak runner | Set `disable_non_proxied_udp` in both Embedded and External modes + `LeakTestRunner` with honest DNS/WebRTC reporting |
| Health & rotation | No health monitor or per-session rotation hook | Add bounded `ProxyHealthMonitor` (cleanup on stop) and `ProxyRotationManager` |
| UI & IPC | No proxy diagnostics, verify, leak test, or rotate actions | Add Network & Proxies dashboard section and validated `proxy:*` IPC channels |

## 4. Backward Compatibility & Test Coverage Gaps

- **Backward compatibility:** Existing SQLite v1 `sessions` rows with `proxy_config` and `secrets/<sessionId>.bin` must migrate cleanly into schema v2 `proxy_allocations` without resetting the DB or losing profiles.
- **Test coverage gaps:** No tests yet for provider allocation/release, anti-sharing isolation, egress IP verification, fail-closed direct-fallback blocking, WebRTC policy enforcement, proxy health monitor timer cleanup, or SQLite v1 → v2 migration.
