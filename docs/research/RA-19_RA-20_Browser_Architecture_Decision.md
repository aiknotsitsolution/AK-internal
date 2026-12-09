# AK Internal — Phase 1B Research & Browser Architecture Decision (`RA-19`, `RA-20`, `RA-01`)

**Date:** 2026-12-09  
**Scope:** Time-boxed Stage 1 research (`RA-19`, `RA-20`) and initial browser architecture selection (`RA-01` / `RA-04`) to unblock Phase 1B implementation.

---

## 1. `RA-19` — Linux Runtime Baseline (Official Docs / Architecture Assessment)

> **Verification boundary:** Linux runtime checks were **not executed locally** on this Windows 11 laptop. Findings below come from official Playwright / Electron documentation and must be verified on an Ubuntu LTS / Debian Stable host or CI runner before claiming Linux compatibility.

- **Supported Linux distributions (Playwright):** Ubuntu 22.04 LTS, 24.04 LTS, 26.04 LTS and Debian 12, 13 (x86-64 / arm64). Kali Linux is not an officially listed Playwright target (compatibility-testing only).
- **System dependencies:** Headed and headless Chromium on Ubuntu/Debian require native OS libraries (`libgbm1`, `libnss3`, `libgtk-3-0`, `libasound2`, `libx11-*`, etc.), installed via `npx playwright-core install-deps chromium`.
- **Chromium/Electron sandbox:** Ubuntu 23.10+/24.04 restricts unprivileged user namespaces via AppArmor. Production Linux packaging (`.deb` in Phase 7 / `RA-23`) must configure the SUID `chrome-sandbox` helper or user-namespace policy rather than shipping `--no-sandbox`.
- **Display & runtime paths:** Windows always provides a compositor; Linux runs X11, Wayland, or headless (Xvfb in CI). `app.getPath('userData')` resolves to `$XDG_CONFIG_HOME/AK Internal` (typically `~/.config/AK Internal`).
- **Process/lock portability:** POSIX uses advisory file locks and process groups, whereas Windows uses mandatory locks and `taskkill /T` / Job Objects. Both `ProfileLockManager` (`wx` lock file + PID liveness check) and `src/main/platform/processControl.js` follow this split.

---

## 2. `RA-20` — Playwright & Chromium Compatibility

- **Package choice:** **`playwright-core` (`1.65.2`)** selected over `playwright` so the Electron app does not pull `@playwright/test` or auto-download unused Firefox/WebKit binaries.
- **Chromium binary management:** `npx playwright-core install chromium` provisions Chrome for Testing `159.0.8154.6` (`chromium-1255`), discovered via `chromium.executablePath()`. Development uses the standard Playwright browser cache; Phase 7 packaging (`RA-23`) will bundle/manage an app-owned browser directory instead of runtime downloads.
- **Windows status:** Official Playwright docs list Windows 11+ / Server 2019+ / WSL. **Windows 11 (build 10.0.26300, x64) is verified** locally; Windows 10 remains unverified on real hardware.

---

## 3. Browser Architecture Decision (`RA-01` / `RA-04`)

### Comparison (for initial 5–10 session target)

| Criterion | Separate Chromium Processes (`launchPersistentContext`) | Shared Browser + Multiple Contexts (`newContext`) |
|---|---|---|
| Session & storage isolation | Full process + disk profile isolation | Context-level cookie/storage isolation only |
| Persistent disk profiles | Native (`userDataDir` per session) | Requires manual storageState export/import |
| Per-session proxy | Native per launch (`proxy` option) | Supported per context, shares network service process |
| Independent visible windows | Independent OS window per session (`headless: false`) | Multiple windows share one browser process |
| Crash & fault isolation | One session crash/close leaves others unaffected | Browser process crash terminates all sessions |
| Resource usage | Higher (~185–305 MB delta/session observed) | Lower |
| Cleanup & lock model | Dedicated OS PID + profile lock per session | Shared browser lifecycle |

### Selected Approach

- **Process-per-session via `chromium.launchPersistentContext()`** with `headless: false` (visible windows) and `viewport: null`.
- **BrowserWorker seam:** All Playwright-specific calls are isolated inside `LocalPlaywrightWorker` (`src/core/browser-manager/localPlaywrightWorker.js`) implementing the `BrowserWorker` contract (`src/core/browser-manager/browserWorker.js`). `SessionManager` depends only on the worker contract so remote workers can be added later without rewriting session management.
- **Browser PID discovery:** In `playwright-core@1.65.2`, `context.browser()?.process()` returns `null` for `launchPersistentContext()`. `LocalPlaywrightWorker` resolves the real browser OS PID via `browser.newBrowserCDPSession()` -> `SystemInfo.getProcessInfo`.
- **Pre-SQLite metadata & secrets:** Session metadata is stored sanitized in `%APPDATA%\AK Internal\sessions.json` (`RA-21` SQLite decision remains deferred). Proxy credentials are stored encrypted via Electron `safeStorage` (`src/main/platform/secretStore.js`) and never exposed via IPC or logs.

---

## 4. Windows Verification & Resource Observations

- **Verified machine:** Windows 11 x64 (`10.0.26300`), 8 CPUs, `7,886 MB` total RAM (`~829 MB` free before integration run).
- **Measured integration run (2 concurrent visible Chromium sessions):**
  - Startup time (Session 1): `1,243 ms`
  - Distinct OS browser PIDs: `1528` and `26188`
  - System free memory delta: `829 MB` -> `524 MB` after 1st session (`-305 MB`) -> `339 MB` after 2nd session (`-185 MB` incremental, `-490 MB` combined).
  - Profile persistence (`localStorage` across `SessionManager` restart), authenticated HTTP proxy (`407` challenge -> `Basic` auth), and post-shutdown process termination all verified passing.
- **Limitation:** Because the dev machine has `7.7 GB` total RAM (`~0.8 GB` free baseline), `DEFAULT_MAX_CONCURRENT_SESSIONS = 5` remains a conservative guardrail; 5–10 concurrent sessions were not stress-tested on this 8 GB host to avoid memory exhaustion.
