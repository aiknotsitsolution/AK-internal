# AK Internal - W-1 Closure and Cross-Platform OS Compatibility Plan

**Date:** 2026-12-09
**Project root:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Task type:** Documentation audit and planning (read-only apart from this report)
**Status:** W-1 closed; cross-platform requirement recorded; no implementation started
**Related documents:** `docs/audits/AK_Internal_Final_Foundation_Verification.md` (W-1/W-2 origin), `docs/Project_Foundation_Setup_Report.md`, `docs/Project_Structure_and_Environment_Plan.md`, `docs/Research_Tracker.xlsx` (DOC-006), `docs/Research_and_Architecture_Plan.docx` (DOC-005), `docs/Document_Register.xlsx` (DOC-003), `docs/Project_Analysis.xlsx` (DOC-002)

> Scope note: this report records the completed W-1 runtime verification, re-verifies the current foundation state, and plans cross-platform support. It does not modify application source, dependencies, security configuration, packaging, browser/session code, or Git state. No research task (RA-01..RA-18) was started or marked complete.

---

## 1. W-1 Closure Summary

### 1.1 Final status

**W-1: PASS - ENFORCEMENT VERIFIED**

The production Content-Security-Policy is delivered to the real `file://` renderer document and is enforced by Chromium. This closes the original W-1 warning ("not proven that Chromium delivers header-based CSP for `file://` responses", `docs/audits/AK_Internal_Final_Foundation_Verification.md:62`).

### 1.2 Evidence (runtime verification, 2026-12-09)

| Check | Result |
|---|---|
| Renderer document | `file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html`, `readyState: complete`, React mounted |
| Policy source | Only `webRequest.onHeadersReceived` (`src/main/security/csp.js:31-38`); **no** `<meta http-equiv="Content-Security-Policy">` exists in `src/renderer/index.html` or `dist/renderer/index.html` |
| Policy actually enforced (from `securitypolicyviolation.originalPolicy`) | `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; script-src 'self'; connect-src 'self'` - byte-for-byte the production string at `csp.js:27` |
| Inline `<script>` injection | **Blocked** - `effectiveDirective: script-src-elem`, `blockedURI: inline`, `disposition: enforce` |
| `blob:` `<script src>` injection | **Blocked** - `effectiveDirective: script-src-elem`, `blockedURI: blob`, `disposition: enforce` |
| Disallowed external image | **Blocked** - `effectiveDirective: img-src`, `disposition: enforce` |
| Legitimate production assets | Loaded and executed (React UI rendered; CSS applied, body background `rgb(15, 17, 21)`) |
| Preload bridge | `window.api` present, exactly `["getAppInfo"]`; IPC `app:info` returned Electron 45.6.2 / Chrome 156 / Node 24.23.0 / win32 x64 |
| Node exposure | `nodeExposed: false`, `requireExposed: false` |
| Dev-only exceptions absent from enforced policy | No `'unsafe-inline'` for scripts; no `localhost:5173` / `ws://` in `connect-src` |
| Source/build/Git changes during verification | None |

**Method validity note:** the production policy branch is selected by `isDev = !app.isPackaged` (`src/main/app/config.js:7`). An unpackaged `electron .` run therefore always applies the **dev** CSP (`script-src 'self' 'unsafe-inline'`), so the verification exercised the packaged condition by forcing `app.isPackaged = true` in a temporary wrapper located outside the repository, before the real entry point was imported. The shim contributed no policy; the CSP string and delivery mechanism were the application's own code. This is a packaged-mode simulation, not a real packaged binary.

### 1.3 Remaining limitation (accepted, documented)

Actual packaged-application verification is **pending until packaging is introduced**. There is no packaging configuration in the repository (`electron-builder.yml`, `forge.config.js` absent), so no packaged artifact exists to test. The branch selection is a deterministic constant (`isDev`), and the policy/enforcement tested is the real code, but the packaging-specific conditions (asar, fuses, installer, signed binary, Linux sandbox helper) remain untested.

### 1.4 Explicitly not changed

- No CSP `<meta>` tag added.
- No change to `src/main/security/csp.js` or any CSP delivery code.
- W-1 is not reopened; no contrary evidence exists.

### 1.5 Tracking location and proposed (not applied) documentation change

There is **no W-1 status field** anywhere in the current documentation set:

- `AK_Internal_Final_Foundation_Verification.md` is a frozen point-in-time audit. It lists W-1 only as a WARNING in section 3 and as a recommendation in section 8; it declares itself read-only ("no project file was modified... the only file created is this report").
- `Research_Tracker.xlsx` (DOC-006) tracks RA-01..RA-18 only; a full scan of every workbook cell for "W-1", "W-2" and "CSP" returned **0 hits**.
- `Document_Register.xlsx` (DOC-003) registers only DOC-001..DOC-006 and does not register audit reports or the setup report.

Because no unambiguous W-1 status field exists, this report is the closure record and the original audit was left untouched (preserving history). Proposed, **not applied**, change for owner approval:

> Append to `docs/audits/AK_Internal_Final_Foundation_Verification.md`, section 8, item 1:
> "**RESOLVED 2026-12-09 - W-1 PASS (ENFORCEMENT VERIFIED).** Runtime verification confirmed header-based production CSP enforcement on `file://` (inline, `blob:` and external-image probes blocked with `disposition: enforce`; enforced policy identical to `csp.js:27`; no meta tag present). Packaged-binary verification remains pending until packaging exists. See `docs/audits/AK_Internal_W-1_Closure_and_Cross_Platform_Compatibility_Plan.md`."

If the audit must remain immutable, keep this report as the authoritative closure record instead.

---

## 2. Foundation Health Summary

Re-verified on 2026-12-09 (current state, not assumed from earlier PASSes).

### 2.1 Verified state

| Area | Result | Evidence |
|---|---|---|
| Electron + React + Vite foundation | **PASS** | Electron 45.6.2 (`node_modules/electron/dist/version` = 45.6.2, `electron.exe` 250,661,888 B); React 19.3.1; Vite 8.4.2; app renders in production build |
| JavaScript-only architecture | **PASS** | 0 `*.ts`/`*.tsx`/`tsconfig*` outside `node_modules` |
| Node.js requirement | **PASS (project)** | `.nvmrc` = 24.23.0; `engines: ">=24.23.0 <25"`; Electron embeds Node 24.23.0. System PATH still `v26.14.0` (broken npm) - owner action outstanding |
| Layer separation | **PASS** | `main/` (lifecycle, windows, IPC, security), `preload/` (single frozen bridge), `renderer/` (React), `core/` (Electron-independent logging; storage placeholder), `shared/` (constants/utils) |
| Electron security baseline | **PASS** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true` (`src/main/windows/mainWindow.js:21-27`); permissions denied by default; navigation/window-open restricted |
| Production CSP | **PASS (W-1 closed)** | Runtime enforcement verified; see section 1 |
| IPC isolation | **PASS** | One allow-listed channel `app:info`; sender URL validated; preload exposes only `getAppInfo`; no raw `ipcRenderer` |
| Runtime data isolation | **PASS** | All paths derive from `app.getPath('userData')` (`src/main/app/paths.js`); userData on this machine is `C:\Users\91626\AppData\Roaming\AK Internal`; repository has no runtime artifacts; `.gitignore` covers `dist/`, `node_modules/`, profiles, SQLite/WAL, logs |
| Unit tests | **PASS** | `npm run test:run`: 3 files, **15/15 tests passed** (1.30 s) |
| Lint | **PASS** | `npm run lint`: exit 0, no errors |
| Build | **PASS (current)** | `dist/renderer/index.html` 13:02 newer than newest renderer source (11:17); asset hashes `index-B-Y-3tTK.js` (226,532 B), `index-D_HniyyH.css` (6,203 B) |
| Dependency health | **PASS** | `npm ls --depth=0` clean: 7 top-level packages, exact pins, no `^`/`~`; `package-lock.json` lockfileVersion 3; root dependency maps in lock match `package.json` exactly |
| Electron binary | **PASS (prior audit, still present)** | 45.6.2 binary present; official SHA-256 match recorded in the foundation audit (not re-downloaded) |
| Git state | **Unchanged** | Branch `master`; **no commits**; no remote; **0 staged**; 14 untracked entries |

### 2.2 Outstanding issues (documentation / environment, non-blocking for W-1)

| ID | Issue | Evidence | Impact |
|---|---|---|---|
| D-01 | **`docs/Research_and_Architecture_Plan.docx` (DOC-005) is corrupt/unreadable** | ZIP end-of-central-directory fields are garbage (`cd_size` 79,544,303 and `cd_offset` 4,013,883,392 for a 77,050-byte file); binary contains UTF-8 replacement bytes (`EF BF BD`) throughout; `zipfile` and `tar` fail. Recorded size was 43,058 B in the root audit; current size 77,050 B, modified 2026-12-09 14:15 | Plan text cannot be read from DOC-005. The 18 research tasks are intact in `Research_Tracker.xlsx`; structure/plan content is partially duplicated in `Project_Structure_and_Environment_Plan.md`. Restore from backup or regenerate - owner decision |
| D-02 | README lists legacy `Frontend/` and `Backend-Server/` folders as present | README "Project Structure" section; **neither folder exists** in the workspace | Misleading repo map; README also still describes the product as Windows-only |
| D-03 | `Project_Analysis.xlsx` (v1.2) facts are stale | PF-02 "Frontend/ and Backend-Server/ folders are present" (false); PF-04 "Workspace is not a git repository" (false - repo exists on `master`); PF-07 "Windows desktop" (now superseded by this plan) | Planning data drift; needs a versioned v1.3 update |
| D-04 | W-2 (permissive `file://` origin checks) remains open | `src/main/security/permissions.js:8`, `src/main/ipc/index.js:9` accept any `file://` URL | Intentionally deferred; becomes relevant when real IPC/browser content is added and on case-sensitive Linux paths |
| D-05 | No packaging or updater configuration | `electron-builder.yml`, `forge.config.js`, `playwright.config.js` all absent; not installed | W-1 packaged verification pending; Phase 7 work |
| D-06 | System PATH Node is v26.14.0 with broken npm | `node -v` = v26.14.0; project work uses the standalone 24.23.0 (session-scoped) | Owner action; does not affect project files |
| D-07 | Document register does not cover audits/setup report | `Document_Register.xlsx` lists DOC-001..DOC-006 only | Existing convention; this report follows it (no new DOC ID assumed) |
| D-08 | Product documents still declare Windows-only | `README.md` line 3; `Project_Analysis.xlsx` PF-07; `Research_Tracker.xlsx` D-01; `csp.js`/`config.js`/`core/storage/README.md` comments cite `%APPDATA%` | Cross-platform requirement changes these statements; updates require owner-approved, versioned document changes (not made here) |

---

## 3. Cross-Platform Requirement (New)

### 3.1 Targets

- **Primary:** Windows 10/11 (64-bit).
- **Secondary:** Linux 64-bit on Ubuntu LTS and Debian Stable.
- **Kali Linux:** development/testing compatibility only, not a preferred production Linux distribution. Kali compatibility does **not** imply compatibility with other distributions.

### 3.2 Rules adopted for planning

- Core logic stays OS-independent; OS differences sit behind narrow adapters.
- No hardcoded Windows paths, drive letters, PowerShell, `cmd`, `taskkill`, or Windows-only APIs in cross-platform code.
- No assumption of a Linux shell, display server, or desktop environment.
- Runtime storage derives from Electron path APIs; Windows and Linux storage stay separate and correct by construction.
- Electron security settings remain identical on every platform; security is never weakened for compatibility.
- JavaScript only; no new dependencies without approval.
- Do not assume Electron/Chromium/Playwright behavior is identical across operating systems.

---

## 4. OS Compatibility Matrix

Legend: **Compatible** = runtime-verified on this project; **Compatible with changes** = documented platform support plus a known, bounded change; **Not verified** = no runtime evidence (no claim made); **Not applicable** = capability does not exist yet.

Footnotes: `[w11]` verified only on Windows 11 (this machine) - Windows 10 is **not** tested. `[doc]` upstream documentation lists the platform, but this project has not run it. `[ni]` not implemented/installed.

| Component | Windows 10/11 | Ubuntu LTS | Debian | Kali | Required action |
|---|---|---|---|---|---|
| 1. Electron application lifecycle | **Compatible** `[w11]` | **Compatible with changes** `[doc]` | **Compatible with changes** `[doc]` | **Not verified** | Linux smoke run; sandbox/display checks (RA-19) |
| 2. Main process and preload | **Compatible** `[w11]` | **Compatible with changes** | **Compatible with changes** | **Not verified** | Verify preload path resolution and case sensitivity (RA-19) |
| 3. Node.js runtime and dependency install | **Compatible** `[w11]` | **Not verified** | **Not verified** | **Not verified** | Fresh `npm ci` + tests on Linux; confirm Node 24.23.0 (RA-19) |
| 4. File paths and normalization | **Compatible** `[w11]` | **Compatible with changes** | **Compatible with changes** | **Compatible with changes** | Canonicalize paths/URLs; W-2 origin hardening (RA-24) |
| 5. Runtime data directories | **Compatible** `[w11]` | **Compatible with changes** | **Compatible with changes** | **Compatible with changes** | Verify XDG path (`~/.config/AK Internal`); fix `%APPDATA%`-only comments (RA-19) |
| 6. SQLite driver | **Compatible with changes** `[w11]` | **Not verified** | **Not verified** | **Not verified** | `node:sqlite` loads in Electron 45/Node 24.23.0 on Windows; validate on Linux; decide driver (RA-21) |
| 7. Browser installation and executable discovery | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | Design app-managed browser path + `chromium.executablePath()` (RA-20) |
| 8. Playwright and Chromium | **Not verified** `[ni]` | **Compatible with changes** `[doc]` | **Compatible with changes** `[doc]` | **Not verified** | Install in RA-10; Linux system deps; Kali is not an officially listed distro (RA-19/RA-20) |
| 9. Browser profiles and persistent sessions | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | Profile lifecycle + locking design (RA-04/RA-22) |
| 10. Proxy configuration | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | Per-session proxy PoC on both OSes (RA-06..RA-09) |
| 11. Browser process lifecycle and cleanup | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | **Not verified** `[ni]` | Worker + cleanup adapter design (RA-22) |
| 12. Process spawning and termination | **Compatible** `[w11]` (dev launcher only) | **Not verified** | **Not verified** | **Not verified** | Process-tree kill adapter (Windows job/taskkill vs POSIX groups) (RA-22) |
| 13. Permissions and filesystem access | **Compatible** `[w11]` (deny-all handlers) | **Not verified** | **Not verified** | **Not verified** | Verify permission handlers + profile dir mode 0700 on Linux (RA-19/RA-24) |
| 14. Logging and error reporting | **Compatible** `[w11]` | **Compatible with changes** | **Compatible with changes** | **Compatible with changes** | Verify log dir creation/permissions; add rotation later (RA-16) |
| 15. Application startup and shutdown | **Compatible** `[w11]` | **Not verified** | **Not verified** | **Not verified** | X11/Wayland and headless start/stop tests (RA-19) |
| 16. Packaging and distribution | **Not applicable** (absent) | **Not applicable** | **Not applicable** | **Not applicable** | Phase 7 / RA-23 |
| 17. Auto-update | **Not applicable** (absent) | **Not applicable** | **Not applicable** | **Not applicable** | Phase 7 / RA-23 |
| 18. Environment variables and OS configuration | **Compatible** `[w11]` | **Compatible with changes** | **Compatible with changes** | **Compatible with changes** | No env dependence today; introduce an explicit config layer later (RA-24) |

No Linux row above is a runtime compatibility claim. All Linux entries require the verification in RA-19 before any PASS can be recorded.

---

## 5. Important Windows/Linux Differences

1. **Paths and case.** Windows uses drive letters, backslashes, UNC paths and case-insensitive comparison; Linux uses a single root, `/`, and case-sensitive comparison. `path.join` and `pathToFileURL` must be used everywhere; string comparisons of paths (including W-2 origin checks) must canonicalize first.
2. **`file://` URL form.** Windows produces `file:///C:/...`; Linux produces `file:///home/...`. Prefix checks like `url.startsWith('file://')` are portable but weak (W-2); exact-origin checks need `pathToFileURL` and platform-aware normalization (symlinks, trailing separators, case rules).
3. **Runtime data location.** `app.getPath('userData')` gives `%APPDATA%\AK Internal` on Windows and `$XDG_CONFIG_HOME/AK Internal` (normally `~/.config/AK Internal`) on Linux. There is no "roaming" concept on Linux. Current comments and docs that say `%APPDATA%` are Windows-specific wording, not code defects.
4. **File locking.** Windows locks are mandatory; POSIX locks are advisory. A profile/browser lock must be a dedicated lock file with atomic create (`wx`) and a stale-lock policy, not reliance on OS file locking.
5. **Process trees.** Windows termination is `taskkill /T` or Job Objects; POSIX needs process groups (`detached: true` + `kill(-pid)`) and explicit reaping. `child.kill()` alone can orphan Chromium helper processes on both platforms.
6. **Chromium sandbox on Linux.** Chromium needs either the SUID `chrome-sandbox` helper (mode 4755, root-owned) or unprivileged user namespaces. Ubuntu 23.10+/24.04 restricts unprivileged user namespaces via AppArmor, which can break Electron/Chromium sandbox startup for unpackaged or AppImage builds. The fix must be a proper sandbox setup (`--no-sandbox` is not acceptable in production). Not yet verified here.
7. **Display server.** Windows always has a compositor; Linux may run X11, Wayland, XWayland, or no display at all (CI/headless). Electron on Wayland has different window-positioning/global-shortcut behavior. Headed browser windows under Wayland may not be positionable by the app. Headless sessions still need a display server for some Electron/Chromium paths; CI commonly uses Xvfb.
8. **GPU.** Windows uses the NVIDIA MX330 driver; Linux may use NVIDIA proprietary, nouveau, or software rendering. Chromium GPU flags and crash behavior differ. Plan a software-rendering fallback for stability; benchmark GPU/CPU impact in RA-13.
9. **Credentials at rest.** `safeStorage` uses DPAPI on Windows and libsecret/kwallet on Linux; a Linux machine without a keyring service may not provide secure storage (or may fall back to an insecure backend). Credential design must handle "secure storage unavailable" explicitly (RA-15).
10. **Packaging.** Windows: NSIS/portable. Linux: AppImage/deb/rpm. Native modules must be rebuilt per platform/ABI; a Windows build cannot produce a Linux package with native deps. AppImage has historical sandbox caveats; `.deb` can ship the SUID helper correctly.
11. **Signing and updates.** Windows code signing certificates and Linux repository/AppImage signing are separate processes; auto-update mechanisms are per-format. Not in scope now.
12. **Shells and scripts.** Never call PowerShell, `cmd`, `bash`, or `sh` from product code. Dev scripts should use `spawn`/`execFile` without a shell. Long-path support (Windows 260-character limit) argues for short, generated profile/session directory names.
13. **Filename rules.** Linux permits characters Windows forbids (`:`, `*`, `?`, `"`, `<`, `>`, `|`) and is case-sensitive; generated names must be restricted to a safe ASCII subset on both platforms.
14. **Antivirus/security modules.** Windows Defender and Linux AppArmor/SELinux can affect process spawn and file access differently; error handling must classify permission failures without assuming a Windows error code.

---

## 6. OS-Specific Risk Register

| Risk ID | Component | Problem | Affected OS | Severity | Recommended solution | Implementation now? |
|---|---|---|---|---|---|---|
| X-01 | Electron/Chromium sandbox | Linux sandbox needs SUID helper or unprivileged user namespaces; Ubuntu 24.04 AppArmor restrictions can block startup | Ubuntu, Debian, Kali | **High** | Packaging-time sandbox setup (SUID helper or documented userns policy); never ship `--no-sandbox`; add a startup diagnostic | **No** - RA-19/RA-23 |
| X-02 | Display server | X11 vs Wayland vs XWayland vs headless changes window behavior and startup | Ubuntu, Debian, Kali | **High** | Verify both display servers; use `--ozone-platform-hint=auto` only after testing; Xvfb for CI; document headed limitations | **No** - RA-19 |
| X-03 | Playwright browser distribution | Browsers are per-OS binaries; default cache is outside the app; packaged apps must not download at runtime | All | **High** | App-managed browser root (userData or resources), checksum-verified per platform, `chromium.executablePath()` for discovery | **No** - RA-20 |
| X-04 | Windows 10 support | Current Playwright documentation lists Windows 11+ / Server 2019+ / WSL, not Windows 10; Electron 45 targets Win10+ | Windows 10 | **High** | Verify the chosen Playwright version on Win10, or pin a version that supports it; record supported-matrix explicitly | **No** - RA-19/RA-20 |
| X-05 | Kali support | Kali is not an officially listed Playwright distribution; glibc/security tooling may differ | Kali | **Medium** | Treat Kali as best-effort dev/testing only; validate on Debian Stable as the reference | **No** - RA-20 |
| X-06 | SQLite driver | `better-sqlite3` is a native module needing per-OS/ABI rebuilds; `node:sqlite` is available but experimental | All | **Medium** | Prefer `node:sqlite` if RA-21 confirms stability/API needs; otherwise CI prebuilds per platform | **No** - RA-21 |
| X-07 | Process termination | `child.kill()`/`taskkill` differences can orphan Chromium helpers and lock profiles | All | **High** | Process-control adapter: POSIX process groups vs Windows Job Objects; orphan sweep on startup | **No** - RA-22 |
| X-08 | Path/origin security | Case-sensitive Linux paths and Windows case-insensitivity weaken `startsWith('file://')` checks (W-2) | All | **High** | Canonicalize with `pathToFileURL`/`path.resolve`, exact renderer origin, platform-aware comparison; add tests | **No** - RA-24 (after approval) |
| X-09 | Windows long paths | Deep userData + profile names can exceed 260 characters | Windows | **Medium** | Short generated IDs; verify long-path support; avoid deep nesting | **No** - design in RA-22 |
| X-10 | Secure credential storage | Linux keyring may be unavailable; `safeStorage` backend differs | Linux | **High** | Detect availability; fail closed or require a keyring; document fallback; RA-15 decision | **No** - RA-15 |
| X-11 | Headed browser windows | Playwright headed windows and Electron windows compete for focus/positioning; Wayland restricts positioning | All (worse on Wayland) | **Medium** | Keep browser windows OS-level processes owned by the worker; never require exact window placement | **No** - RA-01/RA-22 |
| X-12 | Packaging/updates | No packager; per-OS artifacts and signing/update channels are separate | All | **Medium** | Choose electron-builder vs Forge in Phase 7; CI matrix per OS; sign Windows builds | **No** - RA-23 |
| X-13 | Profile locking | Advisory POSIX locks and mandatory Windows locks behave differently | All | **Medium** | Explicit lock file + owner PID + stale detection; never trust OS lock semantics | **No** - RA-22 |
| X-14 | Environment/config | Future env-based settings could diverge (e.g. proxy vars, cache paths) | All | **Low** | One explicit config loader; no implicit OS env reads in core | **No** - RA-24 |
| X-15 | Single-instance/lifecycle | Electron lock behavior and quit paths differ under Linux sessions/headless | Linux | **Low** | Verify second-instance and quit paths in RA-19 | **No** - RA-19 |

No risk in this register is mitigated by weakening security settings.

---

## 7. Browser Architecture Compatibility

| Capability | Windows | Linux | Notes / abstraction |
|---|---|---|---|
| Browser workers | Not verified (not implemented) | Not verified | Playwright launches separate OS processes on both; wrap behind `BrowserWorker` |
| Visible browser windows | Not verified | Not verified | Headed launch; Wayland window positioning limitations; keep UI control in-app |
| Headless sessions | Not verified | Not verified | Headless Chromium works without a desktop on Linux; CI may still need Xvfb for Electron |
| Persistent profiles | Not verified | Not verified | `launchPersistentContext` locks the profile dir; one process per profile |
| Independent browser processes | Not verified | Not verified | Process-per-session model; process-tree cleanup adapter required |
| Per-session proxy | Not verified | Not verified | Playwright `proxy` launch option is OS-independent; auth handling must be tested |
| Reliable shutdown/recovery | Not verified | Not verified | Needs worker interface with explicit state machine + orphan sweep (X-07) |

**Conclusion:** the planned Playwright + Chromium model is architecturally viable on Windows and Linux **if** browser binaries, profile roots, process termination and sandbox/display setup are handled by adapters. No evidence exists yet that all behavior is identical; Windows and Linux must be tested separately.

---

## 8. Recommended Cross-Platform Architecture

### 8.1 Option comparison

| Option | Description | Advantages | Disadvantages | Verdict |
|---|---|---|---|---|
| **A. Single cross-platform Electron application** | One codebase, shared core, narrow OS adapters, per-OS packaging | Simplest; smallest maintenance surface; matches current foundation; one security model; one test suite | Linux-specific work must be done inside the same codebase | **Recommended** |
| B. Desktop app + separate browser workers | UI and browser workers may run on different hosts/OSes, communicating over a worker interface | Scales beyond one machine; can isolate browsers; enables remote Linux workers later | Extra protocol, deployment, auth, monitoring and failure handling; premature for 5-10 sessions | **Not now** - keep the worker interface seam so B can be added later |
| C. OS-specific applications | Separate implementations per OS | Maximum platform tuning | Duplicated logic/UI/security; highest long-term cost; contradicts shared-core goal | **Rejected** |

**Recommendation:** **Option A now, with a worker-interface seam for Option B.** The seam is a `BrowserWorker` contract (launch/close/health/proxy/capabilities/events) with a local Playwright implementation; a remote implementation can be added in RA-17 without rewriting the app.

### 8.2 Shared modules (OS-independent)

- `src/core/browser-manager/` - worker contract + local Playwright implementation.
- `src/core/session-manager/` - session lifecycle, profile assignment, state machine.
- `src/core/storage/` - SQLite connection/migrations/repositories (driver pending RA-21).
- `src/core/network-manager/` - per-session proxy configuration and egress verification.
- `src/core/task-manager/` - queue/scheduling (pending RA-11).
- `src/core/logging/` - already Electron-independent.
- `src/shared/` - constants, IPC channel names, pure utilities.

### 8.3 OS-specific adapters (thin, explicit)

Proposed `src/main/platform/`:

| Adapter | Responsibility | Windows | Linux |
|---|---|---|---|
| `processControl` | Spawn/kill process trees, orphan sweep | Job Objects / `taskkill /T` | POSIX process groups, `SIGTERM` then `SIGKILL` |
| `secretStore` | Credential protection availability | DPAPI via `safeStorage` | libsecret/kwallet via `safeStorage`; detect absence |
| `browserEnv` | Browser executable discovery, env/cache roots | Per-user cache | Per-user cache; no display assumptions |
| `pathPolicy` | Canonical path/origin comparison, filename rules | Case-insensitive rules, long-path checks | Case-sensitive rules, POSIX perms |
| `displayMode` | Headed/headless capability reporting | Always available | X11/Wayland/headless detection |

Adapters must be selected at startup by `process.platform`; core modules receive the adapter through dependency injection and must not branch on `process.platform` themselves.

### 8.4 Runtime storage strategy

- Single source of truth remains `app.getPath('userData')` (`src/main/app/paths.js`).
- Windows: `%APPDATA%\AK Internal\{profiles,database,logs,cache,backups,settings.json}`.
- Linux: `${XDG_CONFIG_HOME:-~/.config}/AK Internal/...` - same sub-layout.
- Session profile directory names: short generated IDs (UUID/ULID subset), safe on both filesystems, below Windows path limits.
- Browser binaries: app-managed per-platform directory (e.g. `userData/browsers/<platform>-<arch>` or packaged `resources/browsers`), never the developer's global Playwright cache in production.
- Keep Windows and Linux data separate by construction; no shared/synced runtime directory.
- POSIX profile directories should be created with mode `0700`; verify on Linux.

### 8.5 Browser worker strategy

- One browser process (or persistent context) per session, owned by `browser-manager`.
- Worker interface isolates Playwright specifics: `launch(options)`, `close(force)`, `health()`, `applyProxy(config)`, `capabilities()`.
- Visible windows where authorized; headless where authorized and appropriate.
- Per-session proxy passed at launch; credentials never logged (redaction already in place).
- Shutdown: graceful close with timeout, then forced process-tree kill through the adapter; startup orphan sweep.
- Remote workers (Option B) are a later implementation of the same interface.

### 8.6 Packaging strategy (planning only)

- Phase 7 decision: electron-builder vs Electron Forge (RA-23).
- Windows: NSIS installer (x64) and optionally portable.
- Linux: `.deb` (with correct sandbox helper ownership) and AppImage; verify sandbox behavior per format.
- Build on each target OS (or a CI matrix); never assume cross-compilation for native dependencies.
- Keep `asar` packaging compatible with future native modules (unpack rules).
- Auto-update per format only after signing/update-channel decisions.

### 8.7 Security consistency

- Same `webPreferences` on every platform: `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity: true`.
- Same CSP on every platform (header-based; W-1 verified).
- Strict IPC sender checks must become exact-origin checks (W-2) before browser content/IPC expansion.
- No platform-specific security downgrade; Linux sandbox fixes must preserve sandboxing.

---

## 9. Development Environment Constraints (8 GB laptop)

| Constraint | Assessment |
|---|---|
| Native Windows 11 development | **Recommended primary workflow** - current machine already runs the full foundation; no extra RAM cost |
| Ubuntu/Debian CI | **Recommended for Linux verification** - GitHub Actions `ubuntu-24.04` (or equivalent) runs lint/tests/smoke; no local VM needed |
| WSL2 | Optional; usable for Node/build checks, but WSL2 typically reserves 1-2 GB and GUI/Electron testing needs WSLg; keep memory capped. Not required initially |
| Full Linux VM on the same laptop | Not recommended alongside Windows with 8 GB RAM and a 2 GB MX330; run one OS at a time if ever needed |
| Kali | Occasional manual checks only; not a baseline. Do not install or change the OS for this task |
| Headed browser benchmarks | Run on Windows natively; Linux benchmarks only in CI/VM when available, and label them by environment |

The workflow can support both platforms without running two operating systems simultaneously: Windows for development and headed browser work, Linux CI (or a small VM when CI is unavailable) for compatibility checks.

---

## 10. Research Roadmap

### 10.1 Current tracker status (verified)

All 18 tasks in `Research_Tracker.xlsx` are still **To Do**; none is marked complete. The workbook is versioned (v0.1, Change Log) and registered as DOC-006, so **it was not modified** in this task.

| Group | Tasks | Status | Cross-platform dependency |
|---|---|---|---|
| Browser architecture | RA-01, RA-02 | To Do | Depends on RA-19 baseline for valid comparison |
| Profile isolation | RA-03, RA-04, RA-05 | To Do | RA-04/05 depend on RA-19 (paths, locking) |
| IP infrastructure | RA-06..RA-09 | To Do | Proxy behavior must be verified on both OSes |
| Automation | RA-10, RA-11, RA-12 | To Do | RA-10 depends on RA-19/RA-20; RA-11 on RA-21 |
| Performance | RA-13, RA-14 | To Do | Benchmarks must state OS and depend on RA-19 |
| Security | RA-15, RA-16 | To Do | RA-15 depends on RA-19 (keyring/safeStorage) |
| Scalability | RA-17 | To Do | Depends on worker abstraction (RA-22) and RA-01 |
| Legal | RA-18 | To Do | OS-independent; parallel |

### 10.2 Proposed new research tasks (not started, not yet in the workbook)

| Task ID | Area | Question / scope | Priority | Depends on |
|---|---|---|---|---|
| **RA-19** | Cross-platform baseline | Ubuntu LTS + Debian Stable: install, Node 24.23.0, Electron start, sandbox, X11/Wayland/headless, data dirs, logs, tests. Record exact distro/versions. Kali as best-effort only | High | None (first) |
| **RA-20** | Browser distribution | Playwright/Chromium acquisition, per-OS system dependencies, app-managed browser root, executable discovery, checksum verification, Windows 10 support status | High | RA-19, RA-10 |
| **RA-21** | SQLite cross-platform | `node:sqlite` vs `better-sqlite3`: availability/stability in Electron 45's Node 24.23.0, per-OS rebuild/prebuild needs, backup/WAL behavior | High | RA-19 (Linux half) |
| **RA-22** | Process/profile lifecycle | Process-tree termination adapter, orphan sweep, profile lock file design, startup recovery; Windows Job Objects vs POSIX groups | High | RA-01, RA-04 |
| **RA-23** | Packaging/update strategy | electron-builder vs Forge; NSIS/deb/AppImage; sandbox helper; signing; updater feasibility per OS | Medium | RA-19, RA-20 (Phase 7) |
| **RA-24** | Path/origin hardening | Canonical path/URL comparison for W-2, case rules, filename rules, config layer; add unit tests | Medium | RA-03, RA-04 |

Note: RA-24 overlaps W-2; it should be scheduled with (not instead of) the W-2 fix approval.

### 10.3 Recommended execution order

**Wave 0 - owner decisions (no research):** approve cross-platform requirement; approve Option A + worker seam; approve new task IDs; decide document fixes (D-01..D-03); amend D-01/PF-07/README wording through the versioned process.

**Wave 1 - platform baseline:** RA-19 (Linux), RA-21 (SQLite driver; Windows evidence already exists).
**Wave 2 - browser architecture:** RA-01, RA-02, RA-03, RA-04 (Windows first, Linux spot checks).
**Wave 3 - automation/distribution:** RA-10, RA-20.
**Wave 4 - network/performance:** RA-06..RA-09, RA-13, RA-14.
**Wave 5 - security/scalability:** RA-15, RA-16, RA-22, RA-17.
**Wave 6 - hardening/legal:** RA-24, RA-18 (RA-18 can run in parallel from Wave 1).
**Wave 7 - packaging:** RA-23 (Phase 7, after architecture is frozen).

### 10.4 Exit criteria for the research phase (proposed)

- RA-19 produces a signed-off Linux baseline report with exact versions and pass/fail per component.
- Browser architecture decision (contexts vs processes vs workers) documented with measurements from RA-01/RA-13.
- SQLite driver accepted (RA-21) with cross-platform evidence.
- Process/profile lifecycle design accepted (RA-22) and path/origin hardening approved (RA-24/W-2).
- Packaging choice (RA-23) recorded for Phase 7.

---

## 11. Proposed Next Phase (approval gate)

**Phase 1B - Cross-platform baseline and browser architecture research**

Scope:
1. RA-19 (Linux baseline) and RA-21 (SQLite driver validation).
2. RA-01/RA-02/RA-03/RA-04 (browser architecture, isolation, persistent profiles) with OS-labelled results.
3. Produce research notes under `docs/research/` (folder is deferred until findings land) and a decision record for the worker interface.
4. Update DOC-006 (new task rows + statuses) and DOC-002/DOC-003 only through the registered versioning process, after owner approval.

Deliverables: research findings, benchmark data with environment labels, architecture decision proposal (Option A + worker seam), updated supported-OS statement.

**Approval gate:** owner approval is required before starting RA-19/RA-01 or creating `docs/research/`. No implementation (Playwright install, SQLite code, adapters, packaging) is authorized by this report.

---

## 12. Documentation Actions Taken / Proposed

### 12.1 Applied in this task

- **Created:** `docs/audits/AK_Internal_W-1_Closure_and_Cross_Platform_Compatibility_Plan.md` (this file).

### 12.2 Proposed, not applied (owner decision)

1. Append the W-1 closure addendum to the original audit (text in section 1.5), or accept this report as the closure record.
2. Restore/regenerate corrupt DOC-005 (`Research_and_Architecture_Plan.docx`) - D-01.
3. Update README (remove non-existent legacy folders; change "Windows desktop application" wording) - D-02/D-08.
4. Publish `Project_Analysis.xlsx` v1.3 (PF-02, PF-04, PF-07; add Linux targets) - D-03.
5. Add RA-19..RA-24 to `Research_Tracker.xlsx` with a new version row and Change Log entry - section 10.2.
6. Amend decision D-01 (Windows-only → Windows primary, Linux secondary) through `Research_Tracker.xlsx` and the register.
7. Register this report in `Document_Register.xlsx` if audit reports should become registered documents (current audits are unregistered).

No documentation conflict was resolved by guessing: the register rule "new document → create file in `docs/`, add a new DOC ID" is not applied here because audit reports are not registered in the existing register, and modifying DOC-003/DOC-006 was outside this task's authorization.

---

## 13. Safety Verification

| Check | Result |
|---|---|
| Application source modified | **No** |
| `package.json` / `package-lock.json` modified | **No** |
| Dependencies installed/removed/updated | **No** |
| Node.js/PATH/system configuration changed | **No** (session-scoped use of the existing Node 24.23.0 only; no persistent change) |
| Electron security/CSP implementation modified | **No** |
| Browser/session architecture code added | **No** |
| Playwright/SQLite implemented | **No** |
| OS-specific implementations created | **No** |
| Files deleted/renamed | **No** |
| Legacy `Frontend/` / `Backend-Server/` touched | **No** (folders do not exist) |
| Git operations performed | **None** (read-only `status`/`branch`/`check-ignore` only) |
| Git state | Branch `master`; 0 commits; 0 staged; 14 untracked entries (unchanged) |
| Unit tests | 15/15 passed |
| Lint | Exit 0 |
| Files created by this task | 1 (this report) |
| Files modified by this task | 0 existing files |

---

*End of report. No application source, dependency, or Git state was changed. Awaiting owner approval before any research task or implementation begins.*
