# AK Internal - Final Foundation Verification Audit

**Audit date:** 2026-12-09
**Project root:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Audit type:** Read-only independent verification before the first Git backup
**Auditor:** OpenCode (AI assistant)
**Reference implementation record:** `docs/Project_Foundation_Setup_Report.md`

> Read-only audit: no project file was modified, no package was installed or removed, no Git state was changed, and no research task was started. The only file created is this report.

---

## 1. Executive Summary

The foundation is **verified and ready for the first Git backup**. Electron 45.6.2 is installed and its distribution zip matches the **official SHA-256 checksum** published for the v45.6.2 release (integrity confirmed, not merely file-size checked). The security configuration is correct: context isolation on, Node integration off, sandbox on, a minimal frozen preload API, sender-validated IPC, navigation/window-open restrictions and deny-by-default permissions. Production CSP is clean of development-only exceptions. Runtime data is fully outside the repository and correctly ignored by Git. Dependencies are exactly pinned and the lockfile is consistent. Git remains on `master` with no commits, no remote and nothing staged.

**Two non-blocking WARNINGs** were identified (CSP delivery over `file://` should be runtime-verified; origin checks are intentionally permissive for this phase). No issue requires correction before the first backup.

| Audit | Area | Status |
|---|---|---|
| 1 | Electron binary integrity | **PASS** |
| 2 | Electron security configuration | **PASS** (2 warnings) |
| 3 | Preload and IPC isolation | **PASS** |
| 4 | Runtime data isolation | **PASS** |
| 5 | Project and dependency health | **PASS** |
| 6 | Git safety | **PASS** |

---

## 2. Audit 1 - Electron Binary Integrity: **PASS**

| Check | Result |
|---|---|
| Installed version (`node_modules/electron/package.json`) | **45.6.2** |
| Executable version info (`dist/electron.exe`) | ProductVersion 45.6.2, FileVersion 45.6.2 |
| Launcher target (`node_modules/electron/path.txt`) | `electron.exe` |
| Required files present | `electron.exe` (250,661,888 B), `resources/`, `locales/`, `resources.pak`, `icudtl.dat`, `snapshot_blob.bin`, `v8_context_snapshot.bin`, `ffmpeg.dll`, `vk_swiftshader.dll`, `vulkan-1.dll`, `d3dcompiler_47.dll`, `dxcompiler.dll`, `LICENSE`, `LICENSES.chromium.html`, `version` |
| Distribution zip (`%TEMP%\electron-v45.6.2-win32-x64.zip`) | 158,448,164 bytes |
| Local SHA-256 of zip | `0aa6bf239dec143cff672ff7e86ff8c1d4ff27b6539f604758d0607403905290` |
| Official SHA-256 (`SHASUMS256.txt` for v45.6.2) | `0aa6bf239dec143cff672ff7e86ff8c1d4ff27b6539f604758d0607403905290 *electron-v45.6.2-win32-x64.zip` |
| Verdict | **Integrity VERIFIED against the official checksum** (exact match), not just file-size checked |

Note: the zip was downloaded from the official npmmirror Electron mirror (the GitHub CDN connection was unreliable). The checksum match proves the mirror delivered the identical official artifact. The standalone `electron.exe` SHA-256 is `C015B5F82E18B3BEE40FFDE9A855220F083ABBE5ED15038214B91575ED712494` (recorded for future comparison; the official release only publishes archive checksums).

## 3. Audit 2 - Electron Security: **PASS (2 warnings)**

| Requirement | Result | Reference |
|---|---|---|
| `contextIsolation: true` | PASS | `src/main/windows/mainWindow.js:23` |
| `nodeIntegration: false` | PASS | `src/main/windows/mainWindow.js:24` |
| `sandbox: true` | PASS | `src/main/windows/mainWindow.js:25` |
| `webSecurity: true` | PASS | `src/main/windows/mainWindow.js:26` |
| Raw `ipcRenderer` never exposed | PASS - only a frozen `{ getAppInfo }` object is bridged | `src/preload/index.cjs:14-22` |
| IPC channels explicitly allow-listed | PASS - single named channel `app:info` from the shared JSON | `src/shared/constants/ipcChannels.json`, `src/main/ipc/index.js:14` |
| IPC sender validation | PASS - rejects empty/unexpected URLs | `src/main/ipc/index.js:7-10, 15-17` |
| Navigation restricted | PASS - `will-navigate` prevented outside app origin | `src/main/security/permissions.js:24-26` |
| `window.open` restricted | PASS - `setWindowOpenHandler` denies all | `src/main/security/permissions.js:21` |
| Permissions denied by default | PASS - request and check handlers | `src/main/security/permissions.js:14-17` |
| Production CSP free of dev exceptions | PASS - `script-src 'self'`, `connect-src 'self'` only | `src/main/security/csp.js:27` (dev variant `21-25` is gated by `isDev` at `:30`) |
| Production `file://` loading compatible with CSP | PASS functionally: the built renderer loaded and executed in the smoke test with `base: './'` relative assets (`vite.config.js`), which is what `file://` requires | `src/main/windows/mainWindow.js:37`, setup report section H |

**WARNING W-1 (CSP delivery on `file://`):** the CSP is injected through `webRequest.onHeadersReceived` (`csp.js:31-38`). It is not proven in this read-only audit that Chromium delivers header-based CSP for `file://` responses; a `<meta http-equiv="Content-Security-Policy">` tag in `src/renderer/index.html` would guarantee enforcement in production. Recommendation: verify at the next app launch (check DevTools for CSP violations) or add the meta tag in a future approved change. Not corrected now - this audit does not modify files.

**WARNING W-2 (intentionally permissive origin checks):** navigation and IPC trust checks accept any `file://` URL (`permissions.js:8`, `ipc/index.js:9`) rather than the app's exact file origin. Acceptable for the foundation (single harmless channel); recommend tightening to the exact renderer path/origin when real IPC handlers are added.

**INFO:** the development CSP allows inline scripts for Vite's Fast Refresh preamble (`csp.js:19-25`) - documented, dev-only, never applied in production. `style-src 'unsafe-inline'` is required by React inline styles and is present in production by design (`csp.js:10`).

## 4. Audit 3 - Preload and IPC Isolation: **PASS**

| Check | Result | Evidence |
|---|---|---|
| Renderer cannot access `require` | PASS | `sandbox: true` + `contextIsolation: true` (`mainWindow.js:23-25`); smoke result recorded `requireExposed=false` |
| Renderer cannot access `process` | PASS | Same isolation flags; smoke result recorded `nodeExposed=false` |
| Renderer cannot access raw Electron APIs | PASS | No `electron` object is bridged; preload only passes a wrapper function (`index.cjs:14-20`) |
| Only intended `window.api` functions exposed | PASS | Exactly one function, object frozen (`index.cjs:14-22`) |
| IPC arguments validated | PASS (no arguments accepted; handler signature takes none) | `src/main/ipc/index.js:14-28` |
| Sender validation adequate | PASS for this phase | `src/main/ipc/index.js:7-10, 15-17`; see W-2 |
| No unrestricted IPC invocation possible | PASS | Channels are hardcoded constants; no channel is passed from renderer input (`index.cjs:10-19`) |

## 5. Audit 4 - Runtime Data Isolation: **PASS**

| Check | Result | Evidence |
|---|---|---|
| Runtime data uses Electron app paths | PASS | `app.getPath('appData')` + `AK Internal` (`src/main/app/config.js:16`); all sub-paths derive from `app.getPath('userData')` (`src/main/app/paths.js:7-32`) |
| No hardcoded user profile paths | PASS | Grep of `src/`, `scripts/`, `tests/` for `C:\Users` / `AppData` found only comments and dynamic `path.join` usage - no literal profile path |
| Logs and Chromium caches outside the repository | PASS | Located under `%APPDATA%\AK Internal\` (logs + Electron session caches); repository contains none |
| `.gitignore` covers runtime data | PASS | `node_modules/` (L2), `dist/` (L5), `.env`/`.env.*` (L11-12, `!.env.example` L13), `logs/`+`*.log` (L16-17), `profiles/` (L32), `*.sqlite`/`*.db`/WAL sidecars (L39-44), caches/tmp (L24-29), `desktop.ini` (L49) - all confirmed with `git check-ignore` |
| No credentials or secrets exposed | PASS | No `.env` files exist; source scan only matched synthetic fixtures in `tests/unit/redact.test.js` (fake data used to test redaction) |
| No runtime artifacts inside the repo | PASS | No `*.sqlite`, `*.db`, `*.log`, `.env*` or `profiles/` in the repository (outside `node_modules`/`dist`) |

## 6. Audit 5 - Project and Dependency Health: **PASS**

| Check | Result |
|---|---|
| Exact dependency pins | PASS - no `^`/`~`: react 19.3.1, react-dom 19.3.1, @vitejs/plugin-react 6.3.1, electron 45.6.2, eslint 10.16.0, vite 8.4.2, vitest 5.1.2 |
| Lockfile consistency | PASS - `package-lock.json` lockfileVersion 3; every `package.json` dependency matches the lock root entry; installed tree (`node_modules/.package-lock.json`) matches all 7 versions |
| Node engine requirement | PASS - `.nvmrc` = `24.23.0`; `engines.node` = `>=24.23.0 <25`; Electron 45.6.2 embeds Node 24.23.0 |
| Build output configuration | PASS - Vite root `src/renderer`, relative `base: './'`, output `dist/renderer` (emptyOutDir) |
| Test configuration | PASS - `vitest.config.js` root `.`, includes `tests/**/*.test.js`, node environment; 15 tests previously passing |
| No accidental TypeScript files | PASS - zero `*.ts`, `*.tsx`, `tsconfig*` outside `node_modules` |
| No unnecessary dependencies | PASS - 7 top-level packages only; no styling/state/router/ORM/bundler extras |
| No duplicate or conflicting configuration | PASS - one Vite config, one Vitest config, one ESLint flat config, no overlapping tool configs |
| `npm ls --depth=0` | PASS - clean tree, no invalid/missing packages, no peer warnings |
| Vulnerability status (recorded from setup) | 0 vulnerabilities at install time; not re-run as `npm audit` contacts the network - read-only state unchanged |

## 7. Audit 6 - Git Safety: **PASS**

| Check | Result |
|---|---|
| Branch | `master` (unchanged) |
| Commits | **None** (`HEAD` does not exist - `git rev-list` reports no commits) |
| Remote | **None** (`git remote -v` empty) |
| Staged files | **None** (`git diff --cached` empty) |
| Working tree | 14 untracked entries (all new foundation files available for owner review): `.editorconfig`, `.gitattributes`, `.gitignore`, `.nvmrc`, `README.md`, `docs/`, `eslint.config.js`, `package-lock.json`, `package.json`, `scripts/`, `src/`, `tests/`, `vite.config.js`, `vitest.config.js` |
| Existing documents | Untouched - `Project_Analysis.docx` (44,143 B, 2026-12-08), `Research_and_Architecture_Plan.docx` (43,058 B), `Research_Tracker.xlsx` (15,705 B); `Project_Analysis.xlsx`/`Document_Register.xlsx` retain their 2026-12-09 10:21 timestamps from the earlier documentation task |
| No forbidden Git operations | Confirmed: no add/commit/push/pull/reset/clean was run |

## 8. Issues Requiring Correction

**None blocking the first backup.** Recommended (owner decision, not auto-fixed):

1. **W-1:** Verify CSP enforcement on `file://` at the next launch, or add a CSP `<meta>` tag to `src/renderer/index.html`.
2. **W-2:** Tighten `file://` origin checks when real IPC channels are introduced.
3. System-wide Node switch to 24.23.0 still needs an elevated `nvm use 24.23.0` (owner action; not part of this audit).

## 9. Recommended Next Action

1. Owner reviews this report and `docs/Project_Foundation_Setup_Report.md`.
2. Create the first Git backup commit (owner-approved, suggested message: `chore: project foundation - docs, structure, Electron+React+Vite shell`).
3. Begin **RA-01 - Browser Architecture research** (Chromium processes vs browser contexts) as the next planned task.

*End of audit. No project files were modified; this report is the only created file.*
