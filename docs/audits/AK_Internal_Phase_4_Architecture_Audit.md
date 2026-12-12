# AK Internal — Phase 4 Master Architecture Audit

**Date:** 2026-12-10  
**Git Baseline Verified:** `5629e38cbd92e9b4b661cf88cd05c3b9811aef9d` (`master...origin/master`, intact in history alongside uncommitted Phase 1–4 incremental work)  
**Scope:** Pre-implementation read-only audit of existing Phase 4A/4B components prior to integrating Tor (`Shared Tor Service` + `Dedicated` contract), Cross-Session IP Comparison, DNS/WebRTC Exposure Hardening, Browser Privacy Manager (Phase 4C), and Residential Provider Research (Phase 4D).

---

## 1. Existing Architecture Assessment (10 Audit Questions)

1. **How are proxy settings currently applied?**
   - `SessionManager._prepareLaunch()` calls `ProxyManager.prepareForLaunch(sessionId)`.
   - `ProxyManager` resolves the `proxy_allocations` binding (from SQLite schema v2 via `proxyRepository.js`), decrypts credentials on demand from `secretStore` (`safeStorage`), optionally runs pre-launch egress verification (`verifyEgressOnStart || proxyRequired`), and passes sanitized runtime options into the worker.
2. **Does proxy setup happen before navigation?**
   - **Yes.** `LocalPlaywrightWorker.launch()` passes `proxy` directly into `chromium.launchPersistentContext()`. `EmbeddedWebContentsWorker.launch()` awaits `embSession.setProxy(buildElectronProxyConfig(proxy))` before creating `WebContentsView` or navigating to `startUrl`.
3. **Are credentials stored securely?**
   - **Yes.** Usernames and passwords are stored encrypted via Electron `safeStorage` (`secrets/<sessionId>.enc`) and never written to SQLite (`proxy_allocations` stores `has_auth` only), IPC payloads, logs (`redactString()`), or React state (form clears passwords on submit).
4. **Can sessions share proxy allocations accidentally?**
   - Prevented by `ProxyManager._findConflictingByServer()` (`proxy_allocations.session_id UNIQUE`, `allocation_id UNIQUE`), which rejects reuse of the same `server` across sessions unless `sharedAllowed === true` is explicitly configured on both bindings.
   - **Gap for Shared Tor Service:** A single local Tor SOCKS5 listener (`127.0.0.1:9050`) is intentionally shared across sessions using distinct SOCKS5 identities (`IsolateSOCKSAuth`). `ProxyManager` and `TorProvider` must permit controlled local Tor service sharing while preserving unique per-session SOCKS identities and still checking actual exit IPs.
5. **Can a proxy failure cause silent direct network fallback?**
   - **No for mandatory manual proxies (`proxyRequired: true, allowDirectFallback: false`).** Pre-launch failures abort `SessionManager._prepareLaunch()`. Mid-session failures call `SessionManager.handleProxyUnavailable()`, setting `proxyBlockedReason`: `LocalPlaywrightWorker` aborts routes via `context.route('**/*')`, and `EmbeddedWebContentsWorker` cancels `will-navigate` and rejects `navigate()`.
6. **How do embedded sessions apply `session.setProxy()`?**
   - Dedicated isolated Electron partition `session.fromPath(embeddedProfileDir)` calls `embSession.setProxy({ mode: 'fixed_servers', proxyRules, proxyBypassRules })` and handles proxy auth challenges on `webContents.on('login')` with retry throttling (`max 2`).
7. **How does Playwright apply proxy configuration?**
   - `LocalPlaywrightWorker.launch()` passes `{ server, username, password, bypass }` to `launchPersistentContext()` alongside `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`.
   - **SOCKS5 Auth Nuance:** Upstream Chromium/Playwright does not natively transmit RFC 1929 SOCKS5 `username`/`password` for `socks5://` URLs. For `Shared Tor Service` (`IsolateSOCKSAuth`), a main-process loopback HTTP-CONNECT-to-SOCKS5h bridge per active Tor session lets both Embedded and Playwright Chromium pass standard authenticated `http://127.0.0.1:<port>` traffic cleanly while forwarding domain ATYP `0x03` hostnames and unique SOCKS5 credentials into Tor `127.0.0.1:9050` with zero host DNS leakage.
8. **Are browser profiles properly isolated?**
   - **Yes.** External Playwright uses `%APPDATA%\AK Internal\profiles\<profileId>`, Embedded uses `%APPDATA%\AK Internal\embedded-profiles\<profileId>`, guarded by `ProfileLockManager` (`.ak-session.lock`). No directory sharing occurs between engines or sessions.
9. **How does application shutdown release resources?**
   - `shutdownCoordinator` triggers `SessionManager.shutdownAll()`, which stops `ProxyHealthMonitor` timers and closes all external Playwright processes (`terminateProcessTree`) and embedded `WebContentsView`s (`close({ force: true })`) before closing SQLite storage. Any Shared Tor daemon managed by AK Internal must plug into this same coordinated shutdown hook.
10. **What can be reused for Tor integration, IP comparison, and Privacy Manager?**
    - `ProxyProvider` base contract + `ProxyManager` provider registry (`registerProvider()`).
    - `proxyTransport.js` RFC 1929 SOCKS5 + HTTP CONNECT engine and `EgressVerifier`.
    - `safeStorage` credential vault and SQLite migration framework (`schema.js` / `migrations.js`).
    - `permissions.js` (`applyEmbeddedSecurityPolicies`, `applySecurityPolicies`) and `redact.js`.

---

## 2. Identified Implementation Gaps Addressed by Phase 4 Master Plan

| Area | Current State | Phase 4 Master Target |
|---|---|---|
| **Tor Runtime & Provider (`4A`)** | Missing (`tor` not installed globally on Win11 host) | Add `TorProvider` (`Shared Tor Service` primary + `Dedicated Tor Instance` contract), managed loopback daemon/external daemon support, actionable missing-binary guidance, loopback HTTP→SOCKS5h stream-isolation bridge, clean ref-counted shutdown |
| **Provider Contract Extensions (`4A/4D`)** | `getMetadata`, `allocateProxy`, `releaseProxy`, `getAllocationStatus`, `rotateProxy` | Add `validateConfiguration()` and `connect()` cleanly on `ProxyProvider`, keeping full backward compatibility |
| **Cross-Session IP Comparison & DNS Probe (`4B`)** | Individual session `lastVerifiedIp` + duplicate count badge in UI; static DNS note | Add structured `compareSessionEgress()` API + DNS resolution diagnostic probe in `LeakTestRunner` + Connect/Disconnect/Verify UX |
| **Browser Privacy Manager (`4C`)** | Ad-hoc WebRTC policy on workers + default permission deny | Dedicated `src/core/privacy-manager/` with SQLite `v3` `privacy_profiles`, standardized non-spoofing privacy policies, download safety, `permissionAudit`, `storageIsolationAudit`, `webrtcAudit`, `networkExposureAudit`, and worker enforcement |
| **Residential Research (`4D`)** | Initial `DOC-013` comparison | Dedicated `docs/research/Phase_4_Residential_Proxy_Provider_Research.md` with commercial + Tor + trial comparison |
