# AK Internal - Project Foundation Setup Report

**Date:** 2026-12-09
**Project root:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Task:** Approved project foundation, folder structure and development environment setup
**Status:** Foundation completed. One environment item (system-wide Node switch) requires owner action - see B and K.

---

## A. Pre-execution condition

| Item | Value |
|---|---|
| Git | Branch `master`, no commits, no remote, nothing staged, all files untracked |
| Existing files | `.editorconfig`, `.gitignore`, `.nvmrc` (24.23.0), `README.md`, `desktop.ini` (hidden system file) |
| Existing folders | `docs/` (5 current documents + `archive/` + `audits/`), empty legacy `Frontend/` and `Backend-Server/` |
| PATH Node.js | v26.14.0 (`C:\Program Files\nodejs` symlink) |
| nvm-windows | Installed (`NVM_HOME=C:\Users\91626\AppData\Roaming\nvm`); manages v20.2.0, v21.7.1, v22.23.1 |
| Environment issue found | The nvm `v22.23.1` folder actually contains **Node v26.14.0** binaries (upgraded in place), and npm under it is broken (`Class extends value undefined is not a constructor or null`) |
| Standalone Node.js | v24.23.0 at `C:\Users\91626\AppData\Local\Programs\node-v24.23.0` with working npm 11.21.3 |
| OS | Windows 11 Home Single Language, 64-bit, build 10.0.26300 |
| RAM / Disk | 7.7 GB total RAM; 175.1 GB free on E: |

## B. Node.js setup

| Item | Result |
|---|---|
| Previous PATH Node | v26.14.0 (broken npm) |
| `nvm install 24.23.0` | **Failed** - nvm.exe produced no output in this non-interactive shell and created no version folder. The shell is **not elevated** (`IsInRole(Administrator) = False`), and nvm-windows needs elevation to re-point the `C:\Program Files\nodejs` symlink. |
| `nvm use 24.23.0` | Not possible for the same reason (no admin rights). |
| Node used for all project work | **v24.23.0** (existing standalone installation; session-scoped PATH only - no global PATH, registry or installation changes were made) |
| npm used | 11.21.3 (works correctly under Node 24.23.0) |
| Validation | `node -v` → `v24.23.0`; `npm -v` → `11.21.3`; `npm view electron version` → `45.6.2` |

**Owner recovery options (not executed):** in an elevated terminal run `nvm install 24.23.0` then `nvm use 24.23.0`; or set the standalone Node 24 installation as the PATH default; or keep using nvm interactively. Do not uninstall other versions.

## C. Created folder structure

```text
Ak-Internal/
├── .editorconfig  .gitattributes  .gitignore  .nvmrc
├── README.md
├── eslint.config.js  package.json  package-lock.json
├── vite.config.js  vitest.config.js
├── scripts/
│   └── dev.js                      Vite + Electron dev launcher
├── src/
│   ├── main/
│   │   ├── index.js                entry: lifecycle, IPC, security, window
│   │   ├── app/config.js           identity/isDev; userData = %APPDATA%\AK Internal
│   │   ├── app/paths.js            central runtime path resolution
│   │   ├── ipc/index.js            IPC registration + sender validation
│   │   ├── windows/mainWindow.js   BrowserWindow (secure webPreferences)
│   │   ├── lifecycle/singleInstance.js
│   │   ├── lifecycle/smokeTest.js  automated foundation verification
│   │   ├── security/csp.js        Content-Security-Policy
│   │   └── security/permissions.js permission/navigation hardening
│   ├── preload/
│   │   └── index.cjs               sandboxed contextBridge (CommonJS required)
│   ├── renderer/
│   │   ├── index.html  main.jsx
│   │   ├── app/{App.jsx, routes.jsx}
│   │   ├── layouts/DashboardLayout.jsx (+ .module.css)
│   │   ├── pages/{OverviewPage, SettingsPage}.jsx (+ .module.css)
│   │   ├── components/StatusPill.jsx (+ .module.css)
│   │   ├── hooks/useAppInfo.js
│   │   ├── services/api.js        ONLY module touching window.api
│   │   └── styles/{theme.css, global.css}
│   ├── core/
│   │   ├── logging/{logger.js, redact.js}
│   │   └── storage/README.md      placeholder - SQLite driver pending
│   └── shared/
│       ├── constants/{ipcChannels.json, ipcChannels.js, defaults.js}
│       └── utils/format.js
└── tests/unit/
    ├── format.test.js   redact.test.js   ipcChannels.test.js
```

**Purpose:** `main/` = Electron plumbing; `preload/` = minimal audited bridge; `renderer/` = React UI; `core/` = Electron-independent business logic; `shared/` = cross-layer constants/utilities.

**Deviations from the requested tree (reported, not silent):**

- Preload is `src/preload/index.cjs` (not `.js`) - sandboxed preloads cannot use ESM.
- Added `vitest.config.js` (Vitest otherwise inherits Vite's `root: src/renderer` and finds no tests) and `scripts/dev.js` (no extra dev-server dependencies).
- `.env.example` was **not created**: no configuration variables exist yet (nothing invented).

**Deferred folders (not created):** `src/core/{browser-manager, session-manager, network-manager, automation-engine, task-manager, monitoring}/`, `resources/`, `playwright.config.js`, `electron-builder.yml`, `docs/research/*`, `docs/architecture/`, `docs/decisions/ADR/`, `docs/specifications/`, `docs/testing/`, `tests/{integration,e2e,performance,security}/`.

## D. Dependency report

| Package | Installed | Type | Compatibility verified |
|---|---|---|---|
| electron | **45.6.2** | dev | Latest stable; embeds **Node 24.23.0** + Chromium 156 - matches project baseline exactly |
| react | **19.3.1** | prod | Latest stable |
| react-dom | **19.3.1** | prod | Peer requires react ^19.3.1 - matches |
| vite | **8.4.2** | dev | Requires Node 20.19+/22.12+ - satisfied by 24.23.0 |
| @vitejs/plugin-react | **6.3.1** | dev | Peer requires vite ^8.0.0 - matches |
| eslint | **10.16.0** | dev | Flat-config only (used) |
| vitest | **5.1.2** | dev | Integrates with Vite 8 |

- All versions are **exact pins** (no `^`/`~`) in `package.json`.
- `npm ls --depth=0`: clean tree, no missing/invalid packages, no peer warnings.
- `npm audit`: **0 vulnerabilities** (both full and `--omit=dev`).
- Not installed (intentional): Playwright/Chromium, SQLite driver, electron-builder/Forge, Tailwind/styled-components/Emotion, Redux/Zustand.
- Note: Electron's binary (~158 MB) download is flaky on this connection; it was fetched from the official npmmirror Electron mirror and extracted into `node_modules\electron\dist` (checksum-free size match: 158,448,164 bytes). This is outside the repository and reproducible via `npm rebuild electron` when the network allows.

## E. Electron architecture

| Layer | Implementation |
|---|---|
| Main | `src/main/index.js` - identity config → single-instance lock → `app.whenReady()` → security policies → CSP → IPC registration → main window; `window-all-closed` quits; startup errors logged and exit(1) |
| Window | `BrowserWindow` 1280x800 (min 960x600), `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, no remote module; loads Vite URL in dev, `dist/renderer/index.html` in production |
| Preload | `contextBridge` exposes one frozen object `window.api = { getAppInfo() }`; never `ipcRenderer`; channel names mirrored from shared JSON (enforced by a unit test because sandboxed preloads cannot require local files) |
| IPC | Named channel `app:info` from `shared/constants/ipcChannels.json`; handler validates the sender URL (file:// or the dev server) and returns a frozen info object |
| CSP | Production: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'`. Development adds `'unsafe-inline'` scripts (Vite React Fast Refresh preamble) and the localhost/ws connection - **documented dev-only exception**, never applied in production |
| Permissions | All permission requests denied by default; navigation restricted to own content; `window.open` denied |

## F. Frontend foundation

- React 19 root (`React.StrictMode`) mounted from `src/renderer/main.jsx`.
- Vite root `src/renderer`, relative `base: './'` (so `file://` production loading works), port 5173 strict, output `dist/renderer`.
- Styling: plain CSS + CSS Modules + central tokens in `theme.css` (dark palette); no UI framework.
- Dashboard shell: sidebar (brand, Overview/Settings navigation, live bridge status pill, version), Overview page (app/runtime/bridge cards from real IPC data + clearly-labelled "not implemented" module placeholders), Settings page (placeholder sections). No fake functional controls.

## G. Runtime data architecture

- Location: `%APPDATA%\AK Internal\` = `C:\Users\91626\AppData\Roaming\AK Internal\` (resolved via `app.getPath('appData')`; no hardcoded profile path anywhere).
- All path helpers centralized in `src/main/app/paths.js` (`profiles/`, `database/`, `logs/`, `cache/`, `backups/`, `settings.json`).
- Created so far: `logs\ak-internal-2026-12-09.log` (by the logger). Electron/Chromium itself also created its standard session caches (`Cache`, `Code Cache`, `GPUCache`, `Local Storage`, `Network\Cookies`, ...) inside the userData root on first run - this is Electron's normal behavior.
- NOT created: `profiles/`, `database/`, `cache/`, `backups/` app directories; no browser profiles; no database file; no fake session data; no credentials.
- SQLite decision remains **pending** (`node:sqlite` vs `better-sqlite3`) - documented in `src/core/storage/README.md`.

## H. Testing results

| # | Command | Result | Pass/Fail |
|---|---|---|---|
| 1 | `node -v` | v24.23.0 | PASS (session-scoped) |
| 2 | `npm -v` | 11.21.3 | PASS |
| 3 | `npm view electron version` | 45.6.2 | PASS |
| 4 | `npm ls --depth=0` | 7 top-level packages, no invalid/missing, no peer warnings | PASS |
| 5 | `npm audit` | 0 vulnerabilities | PASS |
| 6 | `npm run lint` | no errors | PASS |
| 7 | `npm run test:run` | 3 files, 15 tests passed | PASS |
| 8 | `npm run build` | dist/renderer: index.html 0.39 kB, CSS 6.20 kB, JS 226.53 kB | PASS |
| 9 | Electron smoke test (`electron . --smoke-test`) | `ok=true`, `hasApi=true`, IPC `app:info` round-trip OK, `nodeExposed=false`, `requireExposed=false`, title "AK Internal", dashboard text rendered | PASS |
| 10 | `npm run dev` | Vite ready on :5173 + Electron window launched ("Application started"), clean process shutdown | PASS |
| 11 | Orphaned processes after each run | 0 electron processes left | PASS |

**Issues found and fixed during setup (not hidden):**

1. First smoke run timed out: the smoke handler was attached after `loadFile` had already passed `did-finish-load`. Fixed by running `executeJavaScript` directly (queues until the page can run it) plus a 30 s timeout guard and startup error handling.
2. Sandboxed preload cannot `require()` local files: the JSON channel import would have failed. Fixed by mirroring the single channel name in the preload and adding `tests/unit/ipcChannels.test.js` to enforce it matches the shared JSON.
3. Dev-mode Vite React Fast Refresh preamble was blocked by CSP: allowed inline scripts in the **development** CSP only (documented in `csp.js`), production remains strict.

**Limitation:** no automated UI screenshot/visual assertion exists in this foundation; verification is programmatic (DOM text, bridge, IPC, security flags) through the smoke test.

## I. Deferred items

- **RA-01** browser architecture (Chromium processes vs contexts) - not started.
- **RA-02** headless vs headed research - not started.
- **RA-04** persistent profile research - not started.
- **RA-06..RA-09** network/proxy research - not started.
- **RA-10** Playwright capabilities research - not started.
- **RA-11** SQLite driver research (also `node:sqlite` vs `better-sqlite3` decision) - not started.
- **RA-13** performance benchmarks - not started.
- All remaining RA-01..RA-18 tasks remain `To Do`; none is marked complete just because the foundation exists.
- Packaging (electron-builder/Forge), installer resources, e2e/performance/security test suites, real dashboard modules.

## J. Git state

- Branch: `master` (unchanged). No commits. No remote. Nothing staged. No `git add`/`commit`/`push`/`pull`/`reset`/`clean` was run.
- All new files are untracked; existing files and documents are preserved untouched.
- `.gitignore` already covers `node_modules/`, `dist/`, `.env*`, profiles, SQLite/WAL, logs, caches (`git check-ignore` verified).

## K. Final status

| Area | Status |
|---|---|
| Folder structure + foundation code | **Completed** |
| package.json, lockfile, approved dependencies | **Completed** |
| Electron main/preload/renderer + IPC + security | **Completed** |
| Minimal dashboard, lint, tests, build, smoke test | **Completed** |
| README + this report | **Completed** |
| Git protection | **Completed** (no commits, nothing staged) |
| Node 24.23.0 system-wide | **Requires owner approval/action** - session-scoped use only; nvm switch needs an elevated terminal |

**Research tasks were not started. Awaiting the next instruction (planned: RA-01 Browser Architecture).**
