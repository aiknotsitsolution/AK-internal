# AK Internal

AK Internal is a cross-platform desktop application for managing multiple independent browser sessions from one control panel - a multi-browser management and automation workspace.

**Supported platforms:** Windows 10/11 64-bit (primary) and Ubuntu LTS / Debian Stable 64-bit (secondary). Kali Linux is compatibility-testing only; Linux compatibility is not claimed until tested (RA-19).

**Architecture direction:** a single cross-platform Electron app with an OS-independent shared core, thin OS adapters and a future `BrowserWorker` seam.

**Status: Phase 2 + Phase 3B Embedded Browser POC implemented.** The Electron + React + Vite workspace uses SQLite (`node:sqlite`) for persistent session metadata and application settings, manages isolated visible external Chromium sessions (Playwright) alongside an Embedded Browser POC (`WebContentsView` with separate persistent storage and per-session proxy support), and safely migrates legacy `sessions.json` data. Account management, proxy egress verification, hybrid mode switching, automation workflows, and task scheduling arrive in later phases.

## Product Overview

- Manages **5-10 isolated browser sessions** initially, with a scalability target of approximately **100 sessions**.
- Central dashboard for browser sessions, accounts, network identity, automation, tasks and logs.
- Planned modules: Dashboard, Browser Manager, Account Manager, IP & Network Manager, Automation Studio, Task Scheduler, Activity Logs and Settings.
- Intended for authorized workflows: managing your own accounts, QA/testing, legitimate privacy and geographic network testing.

## Approved Technology Stack

| Layer | Choice | Notes |
|---|---|---|
| Language | **JavaScript only** | `.js`, `.jsx`, `.cjs` - no TypeScript, no `tsconfig.json` |
| Desktop shell | Electron 45.x | Approved direction; exact version pinned in `package.json` |
| UI | React 19 + Vite 8 | Renderer in `src/renderer/` |
| Styling | Plain CSS + CSS Modules + CSS variables | Dark dashboard theme |
| State | React Context + Hooks | No external state library |
| Runtime | Node.js 24.23.0 | `.nvmrc`; Electron 45 embeds Node 24.23.0 |
| Database | SQLite (`node:sqlite`) | **Implemented** (`ak-internal.db` via Node 24.23.0 embedded in Electron 45.6.2, RA-21 verified on Win11) |
| Browser automation | `playwright-core` 1.65.2 + Chromium | **Installed & integrated** (`LocalPlaywrightWorker` behind `BrowserWorker` seam) |
| Packaging | To be decided | Phase 7 - no packager installed yet |

## Node.js Requirements

- **Node.js 24.23.0** (`.nvmrc`) and npm 11.x.
- `package.json` declares `"engines": { "node": ">=24.23.0 <25" }`.
- Do not change the system-wide Node installation; use nvm-windows or the existing Node 24 installation.

## Project Structure (Current)

```text
Ak-Internal/
├── .editorconfig
├── .gitattributes
├── .gitignore
├── .nvmrc
├── README.md
├── desktop.ini              (Windows system file, ignored)
├── eslint.config.js
├── package.json
├── package-lock.json
├── vite.config.js
├── vitest.config.js
├── scripts/
│   └── dev.js               (Vite + Electron dev launcher)
├── src/
│   ├── main/                Electron main process (lifecycle, IPC, windows, security)
│   ├── preload/             Secure bridge - explicit allow-listed API only
│   ├── renderer/            React UI (app shell, pages, components, hooks, services, styles)
│   ├── core/                Business logic (Electron-independent): logging now; storage placeholder
│   └── shared/              Constants (IPC channels), defaults, pure utilities
├── tests/
│   └── unit/                Vitest unit tests
└── docs/                    Analysis, register, research plan/tracker, audits, archive
```

## Installation

```powershell
# Use Node 24.23.0 (nvm-windows or the existing installation), then:
npm install
```

## Development Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite dev server + Electron window |
| `npm run start` | Launch Electron against the built renderer |
| `npm run build` | Production renderer build into `dist/renderer` |
| `npm run preview` | Preview the production renderer in a browser |
| `npm run lint` | ESLint over the whole project |
| `npm test` | Vitest in watch mode |
| `npm run test:run` | Vitest single run |

## Security Architecture (Foundation)

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on every window.
- Preload exposes only explicit functions (`window.api.getAppInfo`, `listSessions`, `createSession`, `updateSession`, `deleteSession`, `startSession`, `stopSession`, `onSessionsChanged`, `getSettings`, `updateSettings`) - never `ipcRenderer` or arbitrary channel invocation.
- IPC channels are named constants in `src/shared/constants/ipcChannels.json`; every handler validates its sender and arguments.
- Strict Content-Security-Policy applied by the main process (no remote scripts; inline styles only).
- All permission requests denied by default; navigation restricted to the app's own content; new windows denied.
- Log output is redacted (`src/core/logging/redact.js`) before it is written to disk; proxy credentials are encrypted via Electron `safeStorage` (`secrets/`) and never stored in SQLite or returned over IPC.

## Runtime Data

Application runtime data lives outside the repository in:

`%APPDATA%\AK Internal\` (resolved dynamically via Electron `app.getPath` - never hardcoded). On Linux the same directory resolves under `$XDG_CONFIG_HOME` (normally `~/.config/AK Internal`).

Layout: `ak-internal.db` (SQLite database for sessions, settings, schema migrations), `secrets/` (OS-encrypted proxy credentials), `profiles/` (persistent external Playwright Chromium dirs), `embedded-profiles/` (separate persistent Electron `WebContentsView` dirs), `logs/`, legacy `sessions.json` (preserved untouched after migration), plus reserved `database/`, `cache/`, `backups/`.

## Current Limitations

- No account management, proxy egress verification UI, automation studio, task scheduler or live resource-monitoring charts - those arrive in later phases.
- Linux runtime compatibility (`RA-19`) and Windows 10 have not been tested on real hardware yet (verified on Windows 11 x64).
- The 5-10 concurrent session capacity is guarded by `DEFAULT_MAX_CONCURRENT_SESSIONS = 5` (configurable in Settings); 2 concurrent visible sessions were benchmarked on this 7.7 GB RAM machine.

## Deferred Research Tasks

All Phase 1 research tasks (RA-01..RA-24 in `docs/Research_Tracker.xlsx`) remain `To Do`. Architecture is not final until those are completed and approved. Do not treat the proposed stack as a performance guarantee.

## Documentation

| Document | Location |
|---|---|
| Project Analysis (Word) | [`docs/Project_Analysis.docx`](docs/Project_Analysis.docx) |
| Project Analysis (Excel) | [`docs/Project_Analysis.xlsx`](docs/Project_Analysis.xlsx) |
| Document Register | [`docs/Document_Register.xlsx`](docs/Document_Register.xlsx) |
| Research & Architecture Plan | [`docs/Research_and_Architecture_Plan.docx`](docs/Research_and_Architecture_Plan.docx) |
| Research Tracker | [`docs/Research_Tracker.xlsx`](docs/Research_Tracker.xlsx) |
| Structure Proposal | [`docs/Project_Structure_Proposal.md`](docs/Project_Structure_Proposal.md) |
| Structure & Environment Plan | [`docs/Project_Structure_and_Environment_Plan.md`](docs/Project_Structure_and_Environment_Plan.md) |
| Foundation Setup Report | [`docs/Project_Foundation_Setup_Report.md`](docs/Project_Foundation_Setup_Report.md) |
| Phase 1B Research & Browser Architecture Decision | [`docs/research/RA-19_RA-20_Browser_Architecture_Decision.md`](docs/research/RA-19_RA-20_Browser_Architecture_Decision.md) |
| RA-21 SQLite Driver Decision & Storage Architecture | [`docs/research/RA-21_SQLite_Driver_Decision.md`](docs/research/RA-21_SQLite_Driver_Decision.md) |
| Phase 3B Embedded Browser POC | [`docs/research/Phase_3B_Embedded_Browser_POC.md`](docs/research/Phase_3B_Embedded_Browser_POC.md) |
| W-1 Closure & Cross-Platform Plan | [`docs/audits/AK_Internal_W-1_Closure_and_Cross_Platform_Compatibility_Plan.md`](docs/audits/AK_Internal_W-1_Closure_and_Cross_Platform_Compatibility_Plan.md) |
| W-1 Registration & Roadmap Update | [`docs/audits/AK_Internal_W-1_Registration_and_Cross_Platform_Roadmap_Update.md`](docs/audits/AK_Internal_W-1_Registration_and_Cross_Platform_Roadmap_Update.md) |
| Root Audit Report | [`docs/audits/AK_Internal_Root_Audit_Report.md`](docs/audits/AK_Internal_Root_Audit_Report.md) |

The Document Register is the source of truth for document IDs, versions and status.

## How to Continue Project Work

1. Read the current `docs/Project_Analysis.docx` (`docs/Research_and_Architecture_Plan.docx` / DOC-005 is currently unreadable; recovery pending).
2. Pick the next research task from `docs/Research_Tracker.xlsx` (RA-19 Linux baseline is first per the approved roadmap; RA-01 follows).
3. Record findings and decisions in the tracker and the Document Register.
4. Before changing any registered document: archive the current version, then add a new row to the register's Version History.
5. Keep all code JavaScript-only and follow the architecture boundaries in `docs/Project_Structure_and_Environment_Plan.md`.

## Safety and Compliance Boundaries

- Authorized use only: own accounts, QA/testing, legitimate privacy and geographic network testing.
- No fake engagement, no detection evasion, no platform restriction bypass.
- No rapid IP rotation. Per-session proxies are allowed only when configured legitimately.
- Browser profiles, cookies, credentials, logs and databases must stay outside the source repository.