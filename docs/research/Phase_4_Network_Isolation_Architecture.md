# Phase 4 Network Isolation Architecture (`4A` – `4D`)

**Document ID:** DOC-017  
**Version:** v1.0  
**Date:** 2026-12-10  
**Related Documents:** [DOC-014](Phase_4_Network_Isolation_Implementation.md), [DOC-016](Network_Privacy_and_Tor_Strategy.md), [DOC-015](../audits/AK_Internal_Phase_4_Final_Implementation_Report.md)

---

## 1. Unified Main-Process Architecture

AK Internal isolates network routing, egress verification, credential encryption, and browser privacy controls cleanly inside the Electron main process (`src/core/proxy-manager/`, `src/core/privacy-manager/`, `src/core/storage/`), keeping both Chromium engines (`LocalPlaywrightWorker` and `EmbeddedWebContentsWorker`) behind normalized session lifecycle hooks in `SessionManager`.

```text
SessionManager (per sessionId)
 ├── ProxyManager (src/core/proxy-manager/proxyManager.js)
 │    ├── ManualProxyProvider  (HTTP, HTTPS, SOCKS4, SOCKS5)
 │    ├── TorProvider          (Shared Tor Service + TorSocksBridge -> SOCKS5h IsolateSOCKSAuth)
 │    ├── ProxyHealthMonitor   (bounded intervals, fail-closed callback)
 │    ├── ProxyRotationManager (single-session rotation + post-rotation IP re-check)
 │    ├── EgressVerifier       (observed public IP check + cross-session comparison)
 │    └── LeakTestRunner       (DNS posture, WebRTC policy, direct fallback audit)
 └── PrivacyManager (src/core/privacy-manager/privacyManager.js)
      ├── Standard non-spoofing policy (privacyPolicy.js)
      ├── SQLite v3 persistence (privacy_profiles via privacyRepository.js)
      ├── Worker enforcement (WebRTC UDP policy, Sec-GPC, permissions, downloads)
      └── Multi-check diagnostics (permissions, storage, WebRTC, network exposure)
```

---

## 2. Fail-Closed Enforcement & Cross-Session IP Comparison

- **Pre-Launch Gate (`SessionManager._prepareLaunch` -> `ProxyManager.prepareForLaunch`):**
  - Resolves encrypted credentials from `safeStorage` (`secrets/<sessionId>.enc`) without touching SQLite or renderer IPC.
  - For Tor bindings, acquires the Shared Tor Service (`TorService.acquireConsumer`) and starts a per-session loopback `TorSocksBridge`.
  - Runs egress check when `proxyRequired || verifyEgressOnStart`; aborts browser launch (and releases temporary runtime bridges) on `auth_failed`, `proxy_unreachable`, or missing Tor runtime unless `allowDirectFallback === true`.
- **Mid-Session Fail-Closed Gate:** `ProxyHealthMonitor` or manual verification marks blocked routes via `SessionManager.handleProxyUnavailable()`, blocking requests in Playwright (`context.route('**/*', route.abort())`) and Electron (`will-navigate` / `navigate()`).
- **Cross-Session Comparison (`ProxyManager.compareSessionEgress`):** Compares verified public IPs across all configured sessions, flags `sharedIpGroups`, and sets `separationVerified = true` only when `>= 2` verified sessions report distinct public IPs.

---

## 3. Database & Security Boundaries

- **SQLite Schema v3 (`src/core/storage/schema.js`):**
  - `sessions` (v1) + `proxy_allocations` (v2) + `privacy_profiles` (v3).
  - Transactional migrations (`migrations.js`) preserve all v1/v2 records, `session_id` values, `profile_dir` paths, and encrypted `safeStorage` files.
- **Preserved Electron Hardening:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, W-1 header CSP, W-2 canonical origin/frame IPC validation (`senderFrame.parent === null`), and credential redaction (`redactString`).
