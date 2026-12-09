# AK Internal — Phase 3B Embedded Browser POC

**Date:** 2026-12-09  
**Baseline:** `99cdbdc` (`feat: establish AK Internal foundation and browser session management baseline`)

---

## 1. Architecture & Implementation

- **Worker Implementation:** `EmbeddedWebContentsWorker` (`src/main/browser/embeddedWebContentsWorker.js`) implements the `BrowserWorker` contract (`launch`, `close`, `getHealth`, `getCapabilities`, `onUnexpectedExit`) using Electron 45.6.2's **`WebContentsView`** attached to `mainWindow.contentView` (no deprecated `<webview>` tag).
- **Persistent Session & Proxy:** Uses `session.fromPath(embeddedProfileDir)` and `embSession.setProxy(...)` before the first navigation. Proxy `407` authentication is handled in main via `webContents.on('login')` using OS-encrypted `safeStorage` credentials; credentials never touch renderer state, IPC responses, SQLite, or logs.
- **SessionManager Integration:** `SessionManager.startEmbeddedSession()` reuses existing logical session IDs and SQLite metadata while enforcing **one active worker per session** (preventing simultaneous External + Embedded launch for the same session).
- **UI & Controls:** `SessionsPage` adds **Open Embedded** on stopped sessions and renders `EmbeddedBrowserPanel` with `Back`, `Forward`, `Reload`, `http://` / `https://` address bar, error feedback, `Close Embedded`, and dynamic viewport bounds synchronization (`ResizeObserver` + scroll clamping).

## 2. Profile Separation (External vs. Embedded)

| Engine | Worker | Physical Profile Directory |
|---|---|---|
| External (Playwright Chromium) | `LocalPlaywrightWorker` | `%APPDATA%\AK Internal\profiles\<profileId>` |
| Embedded (Electron `WebContentsView`) | `EmbeddedWebContentsWorker` | `%APPDATA%\AK Internal\embedded-profiles\<profileId>` |

Playwright Chromium and Electron Chromium profiles are **never** shared or migrated automatically; closing or deleting session metadata preserves both profile directories on disk.

## 3. Security Controls (Including W-2 / RA-24 Hardening)

- Embedded `WebContentsView` uses `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, and **no preload script**.
- `src/main/security/originPolicy.js` and `src/main/security/permissions.js` enforce:
  - **Canonical app origin validation (W-2 / RA-24):** Dev mode requires exact `new URL(url).origin === DEV_SERVER_URL` (rejecting prefix collisions like `:51730` and embedded credentials); production (`!shouldUseDevServer()`) requires exact `file:` pathname equality with `dist/renderer/index.html` (case-normalized on Windows, case-sensitive on POSIX; rejects arbitrary `file://` files and dev server URLs).
  - **Top-level IPC frame validation:** `isTrustedIpcEvent` requires `event.senderFrame?.parent === null` and a canonical trusted URL.
  - **Embedded navigation & redirect rules:** `will-navigate` allows `http:`, `https:`, and initial `about:blank` only; `will-redirect` strictly allows `http:` and `https:` only (blocking redirects to `about:blank`, `file:`, `javascript:`, `data:`).
  - **Window & webview denials:** `embSession` denies all permissions by default; `window.open` and `<webview>` attachment (`will-attach-webview`) are denied globally.
- `src/main/lifecycle/shutdown.js` ensures active External and Embedded workers shut down intentionally on `mainWindow` `close` before `WebContentsView` teardown and deduplicates quit cleanup.
- `validateEmbeddedUrl()` and `validateEmbeddedBounds()` validate navigation URLs and view bounds before reaching Electron APIs.

## 4. POC Verification Results (Windows 11 x64)

- **Lint (`npm run lint`):** PASS (0 errors).
- **Unit & Integration (`npm run test:run`):** PASS — 12 test files, 46 tests passed (43 unit + 3 Playwright/SQLite integration tests).
- **Build (`npm run build`):** PASS (39 modules).
- **Electron Smoke Test (`electron.exe . --smoke-test`):** PASS (`EXIT=0`, `ok: true`).
- **Electron Embedded E2E (`verify_phase3b_embedded_e2e.mjs`):** PASS (`E2E_EXIT=0`):
  - `WebContentsView` attached on open (`children: 1`) and detached on close (`children: 0`).
  - HTTP navigation, `Back` / `Forward` / `Reload`, and `localStorage` persistence across reopen verified.
  - Authenticated `407` HTTP proxy verified before navigation with zero credential leakage.
  - `javascript:` / `file://` URLs rejected; `window.open` denied; `process` / `require` / `window.api` absent inside embedded page; unauthorized IPC sender rejected; `W-1` production CSP intact.

## 5. Known Limitations & Next Steps

- **OS Coverage:** Verified on **Windows 11 x64 (`10.0.26300`)** only. **Windows 10 and Linux (`Ubuntu LTS` / `Debian Stable`) compatibility remain unverified** until tested on target OS environments (`RA-19`).
- **POC Scope:** Single embedded viewport at a time (no multi-tab UI, no hybrid mode switcher UI, no cross-engine cookie migration, no automation inside embedded views yet).
- **Next Step:** Build the hybrid session mode selector & multi-session embedded tab/switcher UI (or proceed to Phase 4 network/egress verification and `RA-19` Linux CI verification).
