# Phase 4 — Network Isolation & Provider-Independent Proxy Implementation

**Document ID:** DOC-014  
**Date:** 2026-12-09  
**Platform Verified:** Windows 11 x64 (`win32`)  
**Unverified Platforms:** Linux (`Ubuntu LTS` / `Debian Stable`) runtime, Windows 10 runtime  
**Related Documents:**  
- [Initial Network Isolation Audit (DOC-012)](../audits/AK_Internal_Phase_4_Network_Isolation_Audit.md)  
- [Proxy Provider Research (DOC-013)](Phase_4_Proxy_Provider_Research.md)  
- [Phase 4 Final Report (DOC-015)](../audits/AK_Internal_Phase_4_Final_Implementation_Report.md)

---

## 1. Architecture Overview

Phase 4 adds provider-independent per-session proxy allocation, fail-closed launch/navigation policy, real egress IP verification, DNS/WebRTC/fallback leak assessment, bounded health monitoring, and session-wise rotation across both browser engines:

- **External Browser:** `LocalPlaywrightWorker` (`src/core/browser-manager/localPlaywrightWorker.js`) using Playwright persistent Chromium contexts.
- **Embedded Browser:** `EmbeddedWebContentsWorker` (`src/main/browser/embeddedWebContentsWorker.js`) using Electron `WebContentsView` + isolated `session.fromPath()` partitions.

All orchestration lives in `src/core/proxy-manager/` inside the Electron main process. Renderer components (`NetworkPage.jsx`, `useProxyNetwork.js`) communicate exclusively through allow-listed IPC channels (`proxy:*` in `src/shared/constants/ipcChannels.json`) mirrored in the sandboxed preload bridge (`src/preload/index.cjs`).

---

## 2. Proxy Provider Interface & Manual Adapter

### Base Contract (`src/core/proxy-manager/providers/proxyProvider.js`)
Every provider implements `ProxyProvider`:
- `getMetadata()` — `{ id, name, supportedProtocols, supportsAutoAllocation, supportsRotation, supportsStickySessions, note }`
- `allocateProxy(sessionId, options)` -> `{ allocation, credentials }` (main-process only; credentials are never exposed to IPC/renderer/SQLite)
- `releaseProxy(allocationId)`
- `getAllocationStatus(allocationId)`
- `rotateProxy(allocationId, options)`

### Manual Proxy Adapter (`src/core/proxy-manager/providers/manualProxyProvider.js`)
- Supports explicitly configured `http`, `https`, `socks4`, and `socks5` endpoints (`validateProxyConfig()` in `src/shared/validation/proxy.js`).
- Reports `supportsAutoAllocation: false` and `supportsRotation: false`. Calling `rotateProxy()` returns `{ rotated: false, supported: false, reason }` honestly instead of faking IP rotation.
- Prepared for future commercial/API residential providers via `ProxyManager.registerProvider(provider)` without altering session management or UI consumers.

---

## 3. Session-wise Allocation & Anti-Sharing Guard

- **SQLite Schema v2 (`proxy_allocations`):** `src/core/storage/schema.js` adds version `2` (`002_phase4_proxy_isolation`) and transactional backfill from v1 `sessions.proxy_config` (`src/core/storage/migrations.js`) while leaving `sessions` IDs, `profile_dir` paths, and `safeStorage` secrets intact.
- **Strict Isolation (`src/core/proxy-manager/proxyManager.js`):**
  - Each session has at most one active binding keyed by unique `session_id` and `allocation_id`.
  - `_findConflictingByServer()` rejects assigning the same proxy endpoint (`server`) to two sessions unless `sharedAllowed === true` is explicitly set on both bindings.
  - `configureSessionProxy` rejects edits while a session is active (`running`, `starting`, or `stopping`).
  - `deleteSession` releases provider allocations, deletes only that session's `proxy_allocations` row and `secrets/<sessionId>.enc`, and preserves unrelated profiles.

---

## 4. Credential Security (`safeStorage` + Redaction)

- Passwords and usernames remain encrypted at rest in `%APPDATA%\AK Internal\secrets\<sessionId>.enc` via Electron `safeStorage` (`src/main/platform/secretStore.js`).
- `proxy_allocations` stores only sanitized connection metadata (`server`, `bypass`, `has_auth` flag, `provider_id`, `protocol`, `proxy_type`, sanitized JSON policy/leak summary).
- IPC handlers (`src/main/proxy/proxyIpcHandlers.js`) strip/redact any accidental URL credentials with `redactString()` before returning errors, and renderer forms clear `password` state immediately on submit.

---

## 5. Egress IP Verification (`EgressVerifier` + `proxyTransport.js`)

- `src/core/proxy-manager/verification/proxyTransport.js` executes real main-process requests directly over `HTTP`, `HTTPS`, `SOCKS4/4a`, and `SOCKS5` (with RFC 1928/1929 auth) using raw Node networking (`http`, `https`, `net`, `tls`), categorizing failures into `auth_failed`, `proxy_unreachable`, `timeout`, or `endpoint_error`.
- `src/core/proxy-manager/verification/egressVerifier.js` queries `settings.egressCheckUrl` (default `https://api.ipify.org?format=json`) and falls back to `settings.egressFallbackUrl` (default `https://ifconfig.me/ip`) within bounded timeouts.
- Parses IPv4/IPv6 using `node:net` `isIP()`, compares against a direct IP check (only when permitted/available) to flag `direct_detected` if a proxy unexpectedly echoes the local egress IP, and distinguishes `configured`, `verifying`, `verified`, `verification_failed`, `proxy_unavailable`, `direct_detected`, and `not_configured`.
- **Retention:** Only the latest sanitized snapshot (`last_verified_ip`, `last_verified_at`, `last_verification_result`, `last_error_category`) is stored per session in `proxy_allocations`; no historical IP tracking log table is accumulated. Overwritten on next verification or cleared on `disconnectProxy` / `deleteSession`.

---

## 6. Fail-Closed Policy, DNS & WebRTC Findings

- **Default Policy (`DEFAULT_PROXY_POLICY` in `src/shared/validation/proxy.js`):**
  ```js
  {
    proxyRequired: true,
    allowDirectFallback: false,
    verifyEgressOnStart: true,
    verifyEgressAfterRotation: true
  }
  ```
- **Fail-Closed Enforcement:**
  - Pre-launch (`SessionManager._prepareLaunch` -> `ProxyManager.prepareForLaunch`): If `proxyRequired && !allowDirectFallback`, missing credentials, `auth_failed`, or `proxy_unreachable` abort session startup before opening/navigating a window. (Upstream check-URL outage alone with a reachable proxy records `verification_failed` rather than permanently bricking offline tests unless the proxy socket/auth fails.)
  - Mid-session unavailability (`ProxyHealthMonitor` or failed `verifySessionEgress`): invokes `SessionManager.handleProxyUnavailable()`, setting `proxyBlockedReason` on the active worker:
    - `LocalPlaywrightWorker`: `context.route('**/*', ...)` calls `route.abort('connectionfailed')`.
    - `EmbeddedWebContentsWorker`: `will-navigate` cancels navigation and `navigate()` rejects before touching the network.
- **WebRTC (`disable_non_proxied_udp`):**
  - `EmbeddedWebContentsWorker` calls `wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')` on the `WebContentsView` `webContents`.
  - `LocalPlaywrightWorker` passes `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` to Chromium args when launching with a mandatory proxy.
- **DNS Limitation (Honestly Documented):**
  - `SOCKS5` uses remote hostname resolution (`SOCKS5h` / domain ATYP `0x03`) in Chromium/Node. `HTTP`/`HTTPS` proxies forward hostnames inside `CONNECT`/`GET` headers. However, OS-level resolver leaks, DoH bypasses, or third-party QUIC/DNS probes are **not** captured via kernel/packet inspection; therefore leak tests report `pass_with_limitations` and explicitly disclose this limitation.

---

## 7. Health Monitoring & Session-wise Rotation

- `ProxyHealthMonitor` (`src/core/proxy-manager/proxyHealthMonitor.js`) schedules bounded `.unref()` timers (`setInterval`, default 45s) per running proxied session, triggers `onProxyUnavailable` only after consecutive hard failures (`proxy_unreachable` / `auth_failed`), and cleans up reliably on `stopSession()`, unexpected exit, and `shutdownAll()`.
- `ProxyRotationManager` (`src/core/proxy-manager/proxyRotationManager.js`) operates exclusively on one `sessionId` at a time, enforces `supportsRotation`, applies updated proxy/credentials to any running worker (`applyProxy`), and re-verifies egress IP after rotation when `verifyEgressAfterRotation` is enabled (explicitly reporting if `newIp === previousIp`).

---

## 8. Browser Integration Summary

- **Embedded (`EmbeddedWebContentsWorker`):** Uses isolated `session.fromPath(embeddedProfileDir)` per session; applies `Session.setProxy()`, wires main-process `login` auth handler (`safeStorage` credentials without passing secrets to preload/renderer), sets WebRTC policy, enforces fail-closed block flag.
- **External (`LocalPlaywrightWorker`):** Keeps existing Playwright `launchPersistentContext()` and OS process-tree cleanup; injects `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` for mandatory proxies; installs fail-closed `context.route('**/*', ...)` guard. External and embedded profile directories remain strictly separated (`profiles/` vs `embedded-profiles/`).

---

## 9. UI & Settings Integration

- **Network & Proxies (`src/renderer/pages/NetworkPage.jsx`):** Shows every session's mode, proxy status pill, fail-closed vs direct-permitted indicator, duplicate/shared IP warning when multiple verified sessions share the same IP, provider badge, protocol, endpoint (never password), verified egress IP, timestamp, leak summary, diagnostics drawer, and actions (`Configure Proxy`, `Verify Connection`, `Run Leak Test`, `Rotate IP`, `Disconnect Proxy`, `Diagnostics`).
- **Settings (`src/renderer/pages/SettingsPage.jsx`):** Exposes configurable `egressCheckUrl` and `egressFallbackUrl` with `http://`/`https://` URL validation.

---

## 10. Known Limitations & Future Provider Steps

1. **No permanent free residential proxy provider exists:** Provider research (`DOC-013`) verified no free residential service with sticky session-wise independent IPs exists; only `ManualProxyProvider` ships active.
2. **DNS canary verification:** Full OS/packet-level DNS leak proof requires an external DNS canary domain + test harness (future Phase 4B/5).
3. **Linux & Windows 10 runtime:** Architecturally cross-platform, runtime behavior tested only on Windows 11 x64 (`win32`); `RA-19` Linux verification remains `NOT VERIFIED`.
4. **Concurrency:** Verified 2 concurrent sessions on 7.7 GB RAM host; 5–10+ session tests deferred to higher-RAM target hardware.
5. **Next step for commercial provider:** Implement a `ProxyProvider` subclass (e.g., `ResidentialApiProxyProvider`), register via `ProxyManager.registerProvider()`, store API keys using `safeStorage`, and pass provider-allocated `session` sticky endpoints into the unchanged `ProxyManager` + UI flow.
