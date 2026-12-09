# AK Internal — Project Structure & Development Environment Plan

**Status:** Planning Document — Review & Planning Phase (no implementation started)
**Date:** 2026-12-09
**Project root:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Prepared by:** OpenCode (AI assistant), acting as Senior Desktop Application Architect / Electron / JavaScript / DevOps advisor
**Related documents:** `docs/Project_Structure_Proposal.md`, `docs/audits/AK_Internal_Root_Audit_Report.md`, `docs/Project_Analysis.docx/.xlsx`, `docs/Document_Register.xlsx`, `docs/Research_and_Architecture_Plan.docx`, `docs/Research_Tracker.xlsx`

> **How to read this document:** every claim is tagged.
> `[REQ]` = existing project requirement taken from the project documents.
> `[VERIFIED]` = confirmed against official documentation or the live machine during this review (source named).
> `[RECOMMENDATION]` = my architectural/engineering recommendation — not yet an approved decision.
> `[APPROVAL]` = a decision that requires owner approval before execution.

---

## A. Current Project Structure

### A.1 What exists today (verified 2026-12-09)

```text
E:\AIknotsit-Office-Work\Ak-Internal\
├── .editorconfig                  (created in previous task)
├── .gitignore                     (created in previous task)
├── .nvmrc                         (contains 24.23.0)
├── README.md                      (status: Research & Planning)
├── desktop.ini                    (Windows system file, git-ignored)
├── .git/                          (initialized, branch master, NO commits, NO remotes)
├── Backend-Server\                (empty, legacy — do not touch)
├── Frontend\                      (empty, legacy — do not touch)
└── docs\
    ├── Project_Analysis.docx              (DOC-001, v1.1)
    ├── Project_Analysis.xlsx              (DOC-002, v1.2 — workspace path corrected)
    ├── Document_Register.xlsx             (DOC-003, v1.2 — DOC-004 marked Removed)
    ├── Research_and_Architecture_Plan.docx (DOC-005, v0.1)
    ├── Research_Tracker.xlsx              (DOC-006, v0.1 — 18 tasks, all "To Do")
    ├── Project_Structure_Proposal.md      (Proposed — Pending Approval)
    ├── archive\                           (5 files: v1.0 and v1.1 versions, intact)
    └── audits\AK_Internal_Root_Audit_Report.md
```

**Verified environment facts (this machine, 2026-12-09):**

| Item | Value | Tag |
|---|---|---|
| OS | Windows 11 Home Single Language, 64-bit, build 10.0.26300 | `[VERIFIED]` |
| RAM | 7.7 GB total (≈0.76 GB free at time of check) | `[VERIFIED]` |
| Disk | E: drive, 175 GB free | `[VERIFIED]` |
| `node` on PATH | **v26.14.0** (`C:\Program Files\nodejs`) | `[VERIFIED]` |
| `npm` on PATH | 11.21.3 — **currently broken under PATH Node v26.14.0** (`npm view …` fails with `Class extends value undefined is not a constructor or null`) | `[VERIFIED]` |
| npm under Node v24.23.0 | Works correctly (`npm view electron version` → 45.6.2) | `[VERIFIED]` |
| nvm for Windows | Installed; manages v20.2.0, v21.7.1, v22.23.1; `settings.txt` root `C:\Users\91626\AppData\Roaming\nvm`, path `C:\Program Files\nodejs` | `[VERIFIED]` |
| Standalone Node v24.23.0 | Present at `C:\Users\91626\AppData\Local\Programs\node-v24.23.0` | `[VERIFIED]` |
| Git | 2.39.0.windows.2; repo on `master`, no commits, no remote, all files untracked | `[VERIFIED]` |
| Python (used for this audit) | 3.14.5 with openpyxl 3.1.5 | `[VERIFIED]` |

> ⚠️ **Environment drift since the root audit:** the audit recorded PATH Node v22.23.1; PATH now serves **v26.14.0**, and **npm is non-functional under it**. This is the single most important environment finding of this review. `[VERIFIED]`

### A.2 What is missing

- No `package.json`, no `node_modules`, no application source code (`src/`, `tests/`, `scripts/`, `resources/` do not exist). `[VERIFIED]`
- No build/lint/test configuration files (`vite.config.js`, `eslint.config.js`, `playwright.config.js` — none exist).
- No `.env.example` (and no secrets anywhere — confirmed by the audit).
- No application data directory (`%APPDATA%\AK Internal\` not yet created — correctly deferred).
- All 18 research tasks (RA-01..RA-18) are `To Do`; Phase 1 exit criteria are not met.

### A.3 Conflicts and stale statements found (reported, NOT silently fixed)

Per the task rules I did not modify any existing DOCX/XLSX. The following inconsistencies exist between documents and reality:

| # | Location | Stale/conflicting statement | Reality | Impact |
|---|---|---|---|---|
| C-1 | `Project_Analysis.xlsx` → Project Facts, **PF-01** | "AK Internal - a social engagement product." (confidence: Medium) | Superseded by the v1.1 concept: Multi-Browser Management & Automation Workspace | Low — marked Medium confidence; recommend correcting at the next workbook version bump |
| C-2 | `Project_Analysis.xlsx` → Project Facts, **PF-04** | "Workspace is not a git repository." | Git repo initialized 2026-12-08 (no commits) | Low — record-keeping only |
| C-3 | `Project_Analysis.docx` §2.2 | "Workspace is not a git repository"; docs folder described as containing "one pre-existing assessment document" | Git exists; DOC-004 was removed and is marked `Removed` in the register | Low — DOCX v1.1 predates those changes |
| C-4 | `Project_Analysis.xlsx` → Open Questions, **Q-03** | Question phrased as "stack for Frontend and Backend-Server" | Target architecture has no separate backend server (single Electron app) | Informational — the *answer* row already records the proposed Electron stack |
| C-5 | `.nvmrc` = `24.23.0` vs PATH Node `v26.14.0` | Two active versions; npm broken on the PATH version | Baseline chosen in previous task; not yet applied to the shell | **High for development** — see §E.1 |
| C-6 | README §"Current State" mirrors audit-era facts | Acceptable (README describes research phase) | — | None |

None of these change the architecture plan. They are logged here so the owner can decide whether to fold them into the next document version bump (C-1..C-4 require a DOC-002/DOC-001 version increment + archive per the register rules — **not done in this task**).

### A.4 Existing conventions to preserve

- JavaScript only; `.js`/`.jsx`/`.cjs`/`.mjs` allowed, no `.ts`/`.tsx`/`tsconfig.json`. `[REQ D-03, Accepted]`
- Archive-before-overwrite versioning; Document Register as single source of truth. `[REQ]`
- `.editorconfig`: UTF-8, LF for source, CRLF only for Windows script files, 2-space indent, final newline. `[VERIFIED — file read]`
- `.gitignore`: excludes `.env*` (keeps `!.env.example`), profiles, SQLite, logs, `desktop.ini`, caches. `[VERIFIED — git check-ignore tests passed]`
- Runtime data must live outside the repo, proposed `%APPDATA%\AK Internal\`. `[REQ]`

---

## B. Architecture Recommendation

### B.1 Shape of the application

`[RECOMMENDATION]` A **single Electron application, three process layers, one npm package** — no monorepo, no separate backend, no workspace tooling:

```text
┌─────────────────────────────────────────────────────────────┐
│  Renderer process (React + Vite)                            │
│  UI only: dashboard, session controls, settings, logs       │
│  Talks ONLY to preload bridge (window.api)                  │
└──────────────────────────┬──────────────────────────────────┘
                           │ contextBridge (allow-listed API)
┌──────────────────────────▼──────────────────────────────────┐
│  Preload (src/preload)                                      │
│  Minimal, verified IPC surface — no Node access in renderer │
└──────────────────────────┬──────────────────────────────────┘
                           │ ipcRenderer.invoke / events
┌──────────────────────────▼──────────────────────────────────┐
│  Main process (src/main + src/core)                         │
│  main/     = Electron plumbing (windows, lifecycle, IPC)    │
│  core/     = business logic (browser, session, network,     │
│              automation, tasks, monitoring, logging, storage)│
│  shared/   = constants, schemas, validators, utils          │
└─────────────────────────────────────────────────────────────┘
        │                          │
        ▼                          ▼
  Playwright + Chromium      SQLite (src/core/storage)
  (own browser processes,    (%APPDATA%\AK Internal\database)
   profiles in %APPDATA%)
```

**Why this shape:**

1. `[REQ]` The requirements describe one Windows desktop app with a central dashboard and no server component (D-01 accepted; "no separate backend" rule in the project brief). Electron's main process *is* the local service layer.
2. `[VERIFIED]` Electron's official process model (electronjs.org/docs/latest/tutorial/process-model) separates a privileged main process from sandboxed renderers; Playwright runs browsers as *separate OS processes*, so browser memory lives outside the Electron process tree and is governed by `src/core/browser-manager`, not by the UI.
3. `[RECOMMENDATION]` Splitting `main/` (Electron plumbing) from `core/` (pure business logic) keeps `core/` testable under plain Node/Vitest without booting Electron — important on an 8 GB machine where spinning up Electron for every unit test is expensive.
4. `[RECOMMENDATION]` Flat feature folders inside `renderer/` (`features/dashboard`, `features/browser-sessions`, …) avoid deep nesting while keeping the 8 product modules from DOC-005 §2.2 recognizable in the file tree.

### B.2 Dependency direction (anti-circular-dependency rules)

`[RECOMMENDATION]` Enforce one-way imports — documented here so it can become an ESLint `import/no-cycle` rule later:

```text
renderer/*  →  shared/*            (renderer never imports main/core directly)
preload/*   →  shared/*            (preload never imports core)
main/*      →  core/*  →  shared/* (core never imports main or renderer)
core/A/*    →  core/B/*  only via explicit service interfaces (no deep relative ".." climbs)
tests/*     →  any layer (tests are exempt)
```

All cross-layer runtime communication goes through **IPC channels defined as constants in `shared/constants/ipc-channels.js`** — one file that both sides import, preventing channel-name drift and giving a single audit point for what the renderer can request. `[RECOMMENDATION]`

### B.3 Key architectural decisions still open (do not treat as final)

| ID | Decision | Status |
|---|---|---|
| D-04 | Electron + React + Vite | **Proposed** (docs) — pending research |
| D-06 | Playwright + Chromium | **Proposed** — pending RA-01/RA-10 benchmarks |
| D-07 | SQLite driver: `better-sqlite3` (native) vs Node built-in `node:sqlite` | Open — affects §E.6; feeds RA-11 |
| — | Separate Chromium *processes* vs browser *contexts* | Open — Q-01/Q-09, benchmark RA-01 |
| — | Styling approach (see §E.3) | Open — my recommendation below |
| — | Packager: electron-builder vs Electron Forge | Open — Phase 7 |

---

## C. Final Proposed Folder Tree

> This is the **final proposed** structure. Nothing below has been created. It extends `docs/Project_Structure_Proposal.md` with concrete file names and stays consistent with it.
> Tags: **[I]** = initial (create when Phase 2 is approved), **[D]** = deferred to a later phase.

```text
AK-Internal/
│
├── README.md                                [exists] project entry point
├── .gitignore                               [exists] runtime/secrets exclusions
├── .editorconfig                            [exists] encoding/indent rules
├── .nvmrc                                   [exists] Node 24.23.0 baseline
├── .env.example                             [I]  template for env-specific values (no secrets)
├── package.json                             [I]  scripts, deps, "engines": {"node": "24.23.0"}  ← only after approval
├── package-lock.json                        [I]  created by npm install
├── vite.config.js                           [I]  renderer build config (root: src/renderer)
├── eslint.config.js                         [I]  flat config, browser+node environments
├── playwright.config.js                     [I]  e2e/performance test config (Phase 6, stub in Phase 2)
├── electron-builder.yml                     [D]  packaging config (Phase 7)
│
├── docs/                                    [exists] all documentation
│   ├── Project_Analysis.docx                DOC-001
│   ├── Project_Analysis.xlsx                DOC-002
│   ├── Document_Register.xlsx               DOC-003 (source of truth for versions)
│   ├── Research_and_Architecture_Plan.docx  DOC-005
│   ├── Research_Tracker.xlsx                DOC-006
│   ├── Project_Structure_Proposal.md        structure proposal (pending approval)
│   ├── Project_Structure_and_Environment_Plan.md   ← this document
│   ├── archive/                             [exists] superseded versions (never edit)
│   ├── audits/                              [exists] audit reports
│   ├── research/                            [I-D1] topic folders, created as research lands:
│   │   ├── browser-engine/                  RA-01, RA-02 findings
│   │   ├── networking-proxy/                RA-06..RA-09 findings
│   │   ├── performance/                     RA-13, RA-14 benchmarks
│   │   ├── security-privacy/                RA-15, RA-16 findings
│   │   └── technology-evaluation/           stack comparisons, PoC notes
│   ├── architecture/                        [I-D1] approved architecture docs (6 files, see proposal)
│   ├── decisions/ADR/                       [I-D1] Architecture Decision Records
│   ├── specifications/                      [D] SRS, API_Specification, Data_Model, UI_UX_Guidelines
│   └── testing/                             [D] Test_Plan, Performance_Test_Plan, Security_Test_Plan
│
├── src/                                     [I] all application code (created only in Phase 2)
│   │
│   ├── main/                                Electron main process — ELECTRON PLUMBING ONLY
│   │   ├── index.js                         [I] entry point: app.whenReady(), bootstrap
│   │   ├── app/
│   │   │   ├── config.js                    [I] loads env + defaults, exposes frozen config object
│   │   │   └── paths.js                     [I] resolves %APPDATA%\AK Internal\ sub-paths (single source)
│   │   ├── ipc/
│   │   │   ├── index.js                     [I] registers all ipcMain handlers in one place
│   │   │   ├── sessions.ipc.js              [D3] session CRUD/start/stop/restart channels
│   │   │   ├── network.ipc.js               [D4] proxy/IP status channels
│   │   │   ├── tasks.ipc.js                 [D5] task/automation channels
│   │   │   └── logs.ipc.js                  [D3] log query/stream channels
│   │   ├── windows/
│   │   │   ├── mainWindow.js                [I] dashboard BrowserWindow (preload, contextIsolation on)
│   │   │   └── browserWindows.js            [D3] externally-opened visible session windows
│   │   ├── lifecycle/
│   │   │   ├── singleInstance.js            [I] requestSingleInstanceLock, quit flow
│   │   │   └── crashRecovery.js             [D3] relaunch/stale-profile cleanup (Q-04)
│   │   └── security/
│   │       ├── csp.js                       [I] Content-Security-Policy for renderer
│   │       └── permissions.js               [I] permission/request handlers, navigation allow-list
│   │
│   ├── preload/
│   │   ├── index.js                         [I] contextBridge: exposes ONLY shared/constants-defined channels
│   │   └── browserSessionPreload.js         [D3] narrower bridge for externally-opened browser windows
│   │
│   ├── renderer/                            React + Vite UI
│   │   ├── index.html                       [I] Vite entry document
│   │   ├── main.jsx                         [I] React root mount
│   │   ├── app/
│   │   │   ├── App.jsx                      [I] routes + layout shell
│   │   │   ├── routes.jsx                   [I] page registry
│   │   │   └── store.js                     [D] lightweight state (or context) — choice deferred
│   │   ├── layouts/
│   │   │   └── DashboardLayout.jsx          [I] sidebar + content frame (dark theme)
│   │   ├── pages/
│   │   │   ├── OverviewPage.jsx             [I]
│   │   │   ├── BrowserSessionsPage.jsx      [D3]
│   │   │   ├── AccountsPage.jsx             [D3]
│   │   │   ├── NetworkPage.jsx              [D4]
│   │   │   ├── AutomationPage.jsx           [D5]
│   │   │   ├── TasksPage.jsx                [D5]
│   │   │   ├── LogsPage.jsx                 [D3]
│   │   │   └── SettingsPage.jsx             [I]
│   │   ├── features/                        logic per module, colocated with its UI
│   │   │   ├── dashboard/                   [D3]
│   │   │   ├── browser-sessions/            [D3]
│   │   │   ├── accounts/                    [D3]
│   │   │   ├── network/                     [D4]
│   │   │   ├── automation/                  [D5]
│   │   │   ├── tasks/                       [D5]
│   │   │   ├── logs/                        [D3]
│   │   │   └── settings/                    [I]
│   │   ├── components/                      [I] generic presentational widgets (Button, Table, Modal, StatusPill)
│   │   ├── hooks/                           [I] useIpc.js, useSessionList.js … (grow on demand)
│   │   ├── services/
│   │   │   └── api.js                       [I] typed-by-convention wrapper over window.api (the ONLY place that calls it)
│   │   └── styles/
│   │       ├── theme.css                    [I] dark-theme CSS variables (colors, spacing, type scale)
│   │       └── global.css                   [I] reset + base styles
│   │
│   ├── core/                                BUSINESS LOGIC — no Electron imports, unit-testable under Node
│   │   ├── browser-manager/
│   │   │   ├── index.js                     [D3] spawn/kill Playwright browsers (processes vs contexts behind this interface)
│   │   │   ├── launchOptions.js             [D3] per-session launch flags, proxy wiring
│   │   │   └── profileManager.js            [D3] profile dir lifecycle in %APPDATA% (create/lock/cleanup)
│   │   ├── session-manager/
│   │   │   ├── index.js                     [D3] session state machine: create/start/stop/restart/close
│   │   │   ├── sessionRegistry.js           [D3] authoritative session list + status events
│   │   │   └── resourceMonitor.js           [D3] RAM/CPU per session polling (feeds RA-13 data)
│   │   ├── network-manager/
│   │   │   ├── index.js                     [D4] per-session proxy config apply/verify
│   │   │   ├── proxyHealth.js               [D4] connection checks, failure classification
│   │   │   └── egressCheck.js               [D4] public IP verification per session (RA-09)
│   │   ├── automation-engine/
│   │   │   ├── index.js                     [D5] authorized workflow runner (pause/resume/stop/retry)
│   │   │   └── workflows/                   [D5] one file per approved workflow
│   │   ├── task-manager/
│   │   │   ├── queue.js                     [D5] SQLite-backed queue (RA-11: SQLite vs BullMQ)
│   │   │   └── scheduler.js                 [D5] cron-like scheduling
│   │   ├── monitoring/
│   │   │   └── index.js                     [D3] system + session metrics collection
│   │   ├── logging/
│   │   │   ├── logger.js                    [I] leveled, file+console sinks, redaction of secrets
│   │   │   └── redact.js                    [I] strips proxy passwords/tokens before write
│   │   └── storage/
│   │       ├── db.js                        [I] SQLite open/migrate/close
│   │       ├── migrations/                  [I] numbered SQL files: 001_init.sql …
│   │       └── repositories/                [D3] sessions.js, accounts.js, tasks.js, logs.js
│   │
│   └── shared/                              IMPORTABLE BY ANY LAYER
│       ├── constants/
│       │   ├── ipcChannels.js               [I] single source of IPC channel names
│       │   └── defaults.js                  [I] session limits, timeouts, app name/id
│       ├── schemas/                         [D] JSON schemas for session/task/settings payloads
│       ├── validators/                      [D] validate(input) helpers (pure functions)
│       └── utils/
│           ├── paths.js                     [I] path helpers shared with renderer (no Node-only APIs)
│           └── format.js                    [I] byte/duration/status formatters
│
├── tests/                                   [I stub, D growth]
│   ├── unit/                                [I] Vitest — core/ and shared/ tests
│   ├── integration/                         [D3] storage + session lifecycle tests
│   ├── e2e/                                 [D6] Playwright (playwright _electron + browser tests)
│   ├── performance/                         [D6] 1/3/5/10-session benchmark harness (RA-01/RA-13)
│   └── security/                            [D6] IPC surface, CSP, redaction tests
│
├── scripts/                                 [D] dev/maintenance scripts (e.g., clean-profiles.js, benchmark.js)
├── resources/
│   ├── icons/                               [D] app icon sources (.ico for Windows)
│   ├── images/                              [D] installer/branding images
│   └── installer/                           [D] installer assets (NSIS)
│
└── (runtime, NOT in repo — see §G)
    %APPDATA%\AK Internal\profiles|database|logs|cache|backups|settings.json
```

**Explicitly NOT created:** `Frontend/` replacement app, `Backend-Server/` app, any `.ts` file, any `tsconfig*`. `[REQ]`
**Legacy folders:** `Frontend/` and `Backend-Server/` stay untouched until the owner approves removal (structure proposal §4). `[REQ]`

---

## D. Folder Responsibility Matrix

| Folder | Responsibility | Files that belong here | Communicates with | Status |
|---|---|---|---|---|
| `docs/` | All documentation; register-managed versions | `.md`, `.docx`, `.xlsx` | Document Register | **Initial** (exists) |
| `docs/archive/` | Superseded versions | `*_v1.x.*` | — | **Initial** (exists) |
| `docs/audits/` | Audit reports | `.md` | — | **Initial** (exists) |
| `docs/research/*` | Verified findings by topic (RA outputs) | `.md`, benchmark `.csv/.md` | Research Tracker | **Deferred → Phase 1** (create as findings land) |
| `docs/architecture/` | Approved architecture documents | 6 `.md` | research/, ADRs | **Deferred → Phase 1 exit** |
| `docs/decisions/ADR/` | Decision records (context/options/decision/consequences/status) | `ADR-NNN*.md` | architecture/ | **Deferred → Phase 1** |
| `docs/specifications/` | SRS, API spec, data model, UI/UX guidelines | `.md` | architecture/ | **Deferred → Phase 1-2** |
| `docs/testing/` | Test plans | `.md` | tests/ | **Deferred → Phase 6** |
| `src/main/` | Electron lifecycle, window creation, IPC registration, CSP/permissions | `index.js`, `app/`, `ipc/`, `windows/`, `lifecycle/`, `security/` | → `core/`, `preload` (via IPC constants), `shared/` | **Initial (Phase 2)** |
| `src/preload/` | Minimal `contextBridge` API surface | `index.js` | ↔ IPC constants in `shared/` | **Initial (Phase 2)** |
| `src/renderer/` | React UI: dashboard, pages, components, hooks, styles | `.jsx`, `.css` | → `shared/`, → preload API via `services/api.js` only | **Initial (Phase 2)** |
| `src/core/browser-manager/` | Playwright browser processes/contexts, profile dirs | `index.js`, `launchOptions.js`, `profileManager.js` | → `session-manager`, → `storage`, → Playwright | **Deferred → Phase 3** |
| `src/core/session-manager/` | Session state machine, registry, resource monitoring | `index.js`, `sessionRegistry.js`, `resourceMonitor.js` | → `browser-manager`, → `storage`, → IPC | **Deferred → Phase 3** |
| `src/core/network-manager/` | Per-session proxy, health checks, egress IP verification | `index.js`, `proxyHealth.js`, `egressCheck.js` | → `browser-manager` (proxy wiring), → `logging` | **Deferred → Phase 4** |
| `src/core/automation-engine/` | Authorized workflow execution, retry/pause/resume | `index.js`, `workflows/` | → `browser-manager`, → `task-manager` | **Deferred → Phase 5** |
| `src/core/task-manager/` | Queue + scheduling (SQLite-backed pending RA-11) | `queue.js`, `scheduler.js` | → `storage`, → `automation-engine` | **Deferred → Phase 5** |
| `src/core/monitoring/` | System/session metrics | `index.js` | → `session-manager` | **Deferred → Phase 3** |
| `src/core/logging/` | Leveled logging with secret redaction | `logger.js`, `redact.js` | used by **all** core modules | **Initial (Phase 2)** |
| `src/core/storage/` | SQLite connection, migrations, repositories | `db.js`, `migrations/`, `repositories/` | used by all core modules; file lives in `%APPDATA%` | **Initial (Phase 2)** |
| `src/shared/` | Constants (IPC channels), schemas, validators, pure utils | `.js` | imported by main, preload, renderer, core | **Initial (Phase 2)** |
| `tests/unit/` | Fast Node-only tests (core, shared) | `*.test.js` (Vitest) | `src/core`, `src/shared` | **Initial stub (Phase 2)**, real tests Phase 6 |
| `tests/integration/` | Storage + lifecycle tests | `*.test.js` | `core/storage`, `session-manager` | **Deferred → Phase 3** |
| `tests/e2e/` | Playwright end-to-end | `*.spec.js` | full app via `playwright._electron` | **Deferred → Phase 6** |
| `tests/performance/` | 1/3/5/10-session benchmark harness | `*.js` | `browser-manager` | **Deferred → Phase 6** (raw benchmarks also run during RA-01) |
| `tests/security/` | IPC allow-list, CSP, log-redaction tests | `*.test.js` | `preload`, `security/` | **Deferred → Phase 6** |
| `scripts/` | dev/maintenance automation | `.js` (`.cjs` where required) | npm scripts in `package.json` | **Deferred → Phase 2-7** |
| `resources/` | Icons, images, installer assets | `.ico`, `.png`, NSIS assets | electron-builder (Phase 7) | **Deferred → Phase 7** |
| Root config files | `vite.config.js`, `eslint.config.js`, `playwright.config.js`, `.env.example` | `.js`/`.example` | tooling | **Initial (Phase 2)** |

---

## E. Development Environment Plan

> Nothing in this section has been installed. Installation sequences are proposals awaiting approval.

### E.1 Runtime — Node.js and npm

| Item | Recommendation | Tag |
|---|---|---|
| Node.js | **24.23.0** — matches `.nvmrc`; official Node site lists v24 (Krypton) as **Active LTS, last updated 2026-11-30** | `[VERIFIED: nodejs.org/en/about/previous-releases]` `[REQ: .nvmrc]` |
| npm | 11.21.3 (ships with the Node 24 install; verified working there) | `[VERIFIED]` |
| Windows 11 | Supported by Node 24, Electron (Win10+), Playwright (Win11+) | `[VERIFIED: electron npm readme, playwright.dev/docs/intro]` |

**`.nvmrc` compatibility assessment:**

- The `.nvmrc` content (`24.23.0`) is a valid, current LTS version and satisfies Vite (`20.19+, 22.12+`), Playwright (`22.x/24.x/26.x`) and (expected) Electron tooling requirements. `[VERIFIED: vite.dev guide, playwright.dev system requirements]`
- **Problem:** nvm for Windows does **not** currently have 24.23.0 installed (it manages v20/v21/v22), the standalone copy lives outside nvm's root, and the PATH copy is v26.14.0 **whose npm is broken**. So `.nvmrc` is aspirational, not yet effective. `[VERIFIED]`
- `[RECOMMENDATION]` When approved: `nvm install 24.23.0` + `nvm use 24.23.0` (or point nvm at the existing standalone copy), then verify `node -v && npm -v && npm view electron version`. **Do not** uninstall v22, do not touch system PATH without explicit approval, per the previous task's rules. `[APPROVAL]`
- `[RECOMMENDATION]` Add `"engines": { "node": ">=24.23.0 <25" }` to `package.json` **when the scaffold is approved** (not now — no package.json exists). `[APPROVAL]`

### E.2 Desktop — Electron

| Item | Purpose | Mandatory? | Recommended version | Install timing | Compatibility notes |
|---|---|---|---|---|---|
| `electron` | Desktop shell (main + preload + renderer hosting) | **Mandatory** (D-04, proposed) | **45.6.2** (current latest stable, published 2026-12-08) — pin exact version in package.json, no `^` | Phase 2, after approval | Electron supports latest 3 stable majors only (official policy); Win10+ OK; embeds its own Node in main process — **verify embedded Node version at install time** `[VERIFIED: electron-timelines.md]` |
| `electron-builder` *or* `Electron Forge` | Packaging/installer | Mandatory only in Phase 7 | electron-builder **26.18.0** *or* Forge (official Electron tool) | **Deferred → Phase 7** | Choice needs owner approval; both are JS-only |
| `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` | Security baseline for `BrowserWindow` | Mandatory | — | Phase 2 | `[REQ: NFR-01/12]` Electron security checklist |

- `[RECOMMENDATION]` Electron **45.x** rather than an older line: it is within the official support window, ships current Chromium (relevant for Playwright-driven pages), and both Node 24 (dev machine) and its embedded Node are recent. **Alternative** `[APPROVAL]`: pin the previous stable major (44.x) if maximum maturity is preferred — decision is cosmetic at this stage and can wait until Phase 2.
- `[RECOMMENDATION]` Use **two window types**: the dashboard `BrowserWindow` (full preload bridge) and externally-opened *visible browser session windows* (D3, minimal/no bridge) so managed sessions stay isolated from UI code.

### E.3 Frontend — React + Vite + styling

| Item | Purpose | Mandatory? | Recommended version | Install timing | Notes |
|---|---|---|---|---|---|
| `react`, `react-dom` | UI library | **Mandatory** (proposed stack) | **19.3.1** (latest, 2026-12-08) | Phase 2 | `[VERIFIED: npm registry]` |
| `vite`, `@vitejs/plugin-react` | Dev server + production build | **Mandatory** (proposed) | Vite **8.4.2** (latest) + matching plugin-react | Phase 2 | Vite 8 requires Node 20.19+/22.12+ — satisfied by Node 24 `[VERIFIED: vite.dev]`. Vite 8 builds with Rolldown; if any incompatibility appears with the chosen plugin versions, fall back to Vite 7.x (docs site `v7.vite.dev` still published) `[RECOMMENDATION]` |
| JSX (`.jsx`) components | UI code | Mandatory | — | Phase 2 | JavaScript-only policy `[REQ D-03]` |

**Styling approach** `[RECOMMENDATION — needs approval]`:

- **Option A (recommended): plain CSS with CSS custom properties + CSS Modules** — zero extra dependencies, native Vite support, ideal for the "modern dark dashboard" direction (DOC-005 §6): one `theme.css` defines the dark palette, each component gets `Component.module.css`.
- Option B: Tailwind CSS v4 — faster utility iteration, one extra dependency and a build plugin; only worth it if the owner wants utility-first styling.
- Option C: styled-components/emotion — adds runtime overhead; not recommended on an 8 GB dev machine.
- State management: start with React context + hooks (`services/api.js` + `hooks/`). Introduce a store library (Zustand-style) only if Phase 3 proves complexity demands it. `[RECOMMENDATION]` — avoids premature dependencies.

### E.4 Browser automation — Playwright + Chromium

| Item | Purpose | Mandatory? | Recommended version | Install timing | Notes |
|---|---|---|---|---|---|
| `@playwright/test` (or `playwright`) | Browser automation + test runner | **Mandatory** (D-06, proposed; RA-10 to confirm) | **1.65.2** (latest, 2026-12-09) | Phase 2 (as dependency) — browsers downloaded at Phase 3 start | `[VERIFIED: npm registry]` |
| Chromium browser binary | The actual browser for sessions | Mandatory at Phase 3 | pinned by Playwright version (`npx playwright install chromium`) | **Deferred → Phase 3** | ~150–300 MB download; E: has 175 GB free `[VERIFIED]` |
| Playwright browsers install strategy | — | — | — | — | `[VERIFIED: playwright.dev]` system requirements: Node 22/24/26, **Windows 11+** — machine qualifies. Store browser binaries in the default Playwright cache (`%LOCALAPPDATA%\ms-playwright`), **not** in the repo `[RECOMMENDATION]` |

**Architecture notes:**

- `[RECOMMENDATION]` Playwright launches browsers as **separate OS processes**; persistent profiles go to `%APPDATA%\AK Internal\profiles\session-NNN\` via `userDataDir`/persistent context (RA-04 will PoC this). This keeps session memory outside the Electron process tree.
- Visible browser windows = headed Chromium launches (or Electron windows embedding the session — **open question Q-01/Q-09**, benchmarked in RA-01). Do not decide before RA-01.
- Headless vs headed is a per-session option (RA-02); dashboard-driven sessions are expected headed.
- One Playwright **Chromium** is used for managed sessions; Electron's own bundled Chromium is only the app UI — two different browsers, no conflict. `[VERIFIED: process model]`
- `[APPROVAL]` Download size and disk location for Playwright browsers must be accepted before Phase 3.

### E.5 Database — SQLite

| Item | Purpose | Mandatory? | Recommendation | Install timing | Notes |
|---|---|---|---|---|---|
| SQLite file | Profiles metadata, settings, tasks, logs (NFR-11) | **Mandatory** (D-07, proposed) | Single file `%APPDATA%\AK Internal\database\ak-internal.sqlite` | Phase 2 | `[REQ]` |
| Driver option 1: `better-sqlite3` **13.2.0** | Synchronous, fast, mature | Recommended | Latest | Phase 2 | **Native module** → needs Windows build tools (node-gyp) OR prebuilt binaries; **must be ABI-rebuilt for Electron** (`electron-rebuild`) — verify prebuilds exist for Node 24/Electron 45 at install time `[VERIFIED package exists; compatibility: ASSUMPTION — verify at install]` |
| Driver option 2: Node built-in `node:sqlite` | Zero native dependency | Viable alternative | Ships with Node 24 | Phase 2 | Removes the native-build risk entirely; API is newer — availability inside **Electron's embedded Node** must be verified at scaffold time `[ASSUMPTION]` |
| Migrations | Schema evolution | Mandatory | Numbered plain-SQL files in `src/core/storage/migrations/`, applied in order, tracked in a `_migrations` table | Phase 2 | `[RECOMMENDATION]` — no ORM needed for this scale; keeps JS-only and dependency-light |
| Backup/recovery | Data safety | Should | SQLite online backup API or file copy while app is closed; `backups/` dir in `%APPDATA%` (see §G) | Phase 7 | Retention policy is a research/approval item `[REQ: retention/backup/encryption must be researched]` |
| RA-11 | Queue: SQLite vs BullMQ | — | **SQLite strongly favored** — BullMQ requires Redis, which violates "no unnecessary backend/server" for a local app `[RECOMMENDATION]` | Research task | Decision recorded when RA-11 completes |

### E.6 Development tools

| Tool | Purpose | Mandatory? | Recommended version | Install timing | Notes |
|---|---|---|---|---|---|
| ESLint | Static analysis, enforce JS-only + no-cycle rules | **Recommended** (optional but cheap) | **10.16.0** (latest) with flat `eslint.config.js` | Phase 2 | Flat config is required in ESLint 9+/10; verify Node 24 support at install `[VERIFIED version; compat: high confidence]` |
| Prettier | Formatting | Optional | **3.10.2** (latest) | Phase 2 (optional) | `.prettierrc` + integrate with ESLint carefully to avoid conflicts; can be deferred |
| Vitest | Unit/integration tests (JS) | **Recommended** from Phase 2 | **5.1.2** (latest) | Phase 2 (dev dep) | Native Vite integration; runs `tests/unit` without Electron |
| Playwright Test | e2e/performance/security tests | Mandatory at Phase 6 | 1.65.2 (same version as automation lib) | Phase 6 (stub config Phase 2) | `playwright._electron` mode for app-level e2e |
| electron-builder / Forge | Windows installer (NSIS) | Mandatory at Phase 7 | electron-builder 26.18.0 | **Phase 7** | Approval needed |
| Git workflow | Version control | Mandatory | `master` branch preserved until first commit | First commit **after approval** | See §H |

**Installation sequence (proposal — do not execute yet):**

1. Fix Node: install/switch to 24.23.0 (nvm), verify `node -v`, `npm -v`, `npm view electron version`. `[APPROVAL]`
2. Owner approves scaffold → create `package.json` (with `engines`), pin exact versions, `npm install` (Phase 2 deps: electron, vite, react, plugin-react, better-sqlite3-or-node:sqlite, eslint, vitest, playwright).
3. Create `src/` skeleton + root config files per §C.
4. `npm run dev` smoke test (Vite dev server + Electron window).
5. Phase 3: `npx playwright install chromium`.
6. Phase 6: Playwright test suites. Phase 7: packager.

### E.7 What must NOT happen in this task

`[VERIFIED by inspection]` No `package.json`, no `node_modules`, no source files, no configs, no dependencies installed, no commits — **this review created only this Markdown file.**

---

## F. Hardware and Performance Considerations

**Machine:** ASUS VivoBook X515EP — Windows 11, **7.7 GB RAM** (≈0.76 GB free during this review), NVIDIA MX330 2 GB, 175 GB free on E:. `[VERIFIED]`

| Resource | Realistic expectation | Tag |
|---|---|---|
| Electron shell (main + renderer) | ≈150–350 MB RAM idle, more with dev tools open | `[RECOMMENDATION/estimate]` |
| Vite dev server + HMR | ≈100–250 MB | `[estimate]` |
| Each headed persistent Chromium session | ≈250–500 MB (tabs/extensions increase this) | `[estimate — RA-01/RA-13 will measure actuals]` |
| SQLite + app logging | < 50 MB | `[estimate]` |
| 5 sessions concurrent (headed) | ≈1.5–3 GB browsers + ~0.5 GB app → feasible but tight on 8 GB with other apps open | `[estimate]` |
| 10 sessions concurrent | ≈3–5 GB browsers → **likely thrashing on 8 GB total RAM**; realistic only with 16 GB | `[estimate]` |
| 100 sessions on this laptop | **NOT feasible** — would need ≈25–50 GB+ RAM across distributed machines; plan is distributed browser workers (RA-17) | `[REQ: docs already say this]` |

**Recommendations** `[RECOMMENDATION]`:

1. **Phased dev loop:** develop and unit-test `core/` with 1–3 sessions; run the full 5/10-session benchmark only when measuring (RA-01/RA-13), then close browsers.
2. **Guardrails in code:** a configurable `maxConcurrentSessions` default of 5 on this machine (in `shared/constants/defaults.js`), plus the `resourceMonitor` warning before RAM exhaustion.
3. **16 GB RAM upgrade** is the single highest-leverage hardware change before Phase 3 (already recommended in DOC-005 §8).
4. **Memory measurement discipline:** the RA-01/RA-13 benchmark harness must record total/app/session RAM, CPU and startup time — the tracker's Benchmarks sheet (B-01..B-08) already defines the matrix.
5. Keep dev tooling lean: no Docker, no Redis/BullMQ, no local web server — everything embedded (SQLite, Vite dev server only during dev).
6. Disk: Playwright browsers + Electron caches + profiles should live outside the repo (§G); 175 GB free is ample.

---

## G. Runtime Data Structure

**Evaluation of the proposed location `%APPDATA%\AK Internal\`** = `C:\Users\91626\AppData\Roaming\AK Internal\` on this machine. `[REQ: proposal; this is my evaluation]`

**Why it is the right choice:** per Windows platform guidance, `%APPDATA%` (Roaming) is the standard per-user application-data location; it keeps mutable, machine/user-specific data out of `Program Files` (no elevation needed) and out of the Git repository; Roaming follows the user profile in domain scenarios. `[VERIFIED: Microsoft Windows documentation convention]`

```text
%APPDATA%\AK Internal\
│
├── settings.json                 user preferences (window state, limits, theme)  [Phase 2]
├── profiles/                     persistent browser profiles (cookies, storage)  [Phase 3]
│   ├── session-001\
│   ├── session-002\
│   └── ...
├── database/
│   ├── ak-internal.sqlite        single SQLite database                        [Phase 2]
│   └── ak-internal.sqlite-wal    WAL sidecar files (git-ignored equivalents)   [Phase 2]
├── logs/                         app + per-session logs (redacted)             [Phase 2]
├── cache/                        HTTP/profile caches, screenshots              [Phase 3]
└── backups/                      scheduled DB/profile backups                  [Phase 7]
```

**What lives where and why:**

| Data | Location | Rationale |
|---|---|---|
| Source code, configs, docs | repo (Git-tracked) | Reviewed, versioned, shareable — contains **no** secrets |
| `.env*` templates | repo (`.env.example` only) | Pattern documentation without values |
| Cookies / profile storage | `%APPDATA%\...\profiles\` | Sensitive, mutable, machine-specific; never in Git |
| SQLite DB + WAL | `%APPDATA%\...\database\` | Runtime state; single-writer local file |
| Logs | `%APPDATA%\...\logs\` | Must be redacted (`core/logging/redact.js`); excluded from repo |
| Screenshots/automation artifacts | `%APPDATA%\...\cache\` or `logs\` | Regenerable bulk data |
| Playwright browser binaries | `%LOCALAPPDATA%\ms-playwright` (default) | Large, shared, re-downloadable |
| Electron/Chromium dev caches | npm cache + Electron cache (default) | Tool-managed |

**Rules** `[REQ + RECOMMENDATION]`: never commit any of the above; never write proxy passwords, cookies or tokens into logs (`redact.js`); retention/backup/encryption policies remain research items (RA-15, Q-03) — **not decided here**.

---

## H. Git and Security Recommendations

### H.1 Repository safety — current state preserved

**Verified just now:** branch `master`, **no commits**, **no remote**, nothing staged, all project files untracked, `desktop.ini` correctly ignored. `[VERIFIED: git status / check-ignore]`

This task made **no** Git changes: no commit, no push, no remote, no branch change, no staging, no file deletion or overwrite. `[CONFIRMED]`

### H.2 Git recommendations (for approval, not execution)

1. `[RECOMMENDATION]` **First commit after Phase 2 approval** (or immediately if the owner wants a docs-only safety snapshot now): stage everything except ignored files; message e.g. `chore: initial documentation and project foundation`. **Needs approval** — the standing rule has been "no commits yet."
2. `[RECOMMENDATION]` Branch strategy: keep `master` as the single branch until the first implementation commit; use short-lived `feature/*` branches from Phase 2 onward; no `main`/`master` rename until a remote exists (rename later avoids orphaned-history confusion).
3. `[RECOMMENDATION]` Before any first push: add a remote deliberately, and consider a private GitHub repo — documents contain no secrets (audit-verified), but the repo will later hold code that must not be public by default.
4. `[RECOMMENDATION]` Enable `git config core.autocrlf=true` on Windows (repo-level) **or** rely on `.editorconfig` LF rules — decide once, document in README. `[APPROVAL]`
5. `[RECOMMENDATION]` When Phase 2 starts: commit `package-lock.json` (reproducible builds), and never commit `.env`, profiles, DB, logs (already covered — re-verify with `git status --ignored` after scaffold).

### H.3 Security recommendations (design-level, not implemented)

| Area | Recommendation | Status |
|---|---|---|
| Renderer isolation | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`; CSP allow-list in `main/security/csp.js` | Design rule `[REQ NFR-01/12]` |
| IPC surface | Only channels declared in `shared/constants/ipcChannels.js`; preload exposes a minimal named API; renderer calls it only via `services/api.js` | Design `[RECOMMENDATION]` |
| Navigation | Block `will-navigate`/`setWindowOpenHandler` to non-app origins | Design `[RECOMMENDATION]` |
| Secrets | No credentials in code or `.env` committed; proxy passwords entered via UI → stored per RA-15 decision (OS vault vs SQLCipher vs safeStorage) | **Open research (RA-15)** |
| Log hygiene | Central `redact.js` scrubs passwords/tokens/cookies from every log line before write | Design `[REQ NFR-12]` |
| Git hygiene | `.gitignore` verified to exclude `.env*`, profiles, `*.sqlite`, logs, caches, `desktop.ini` | **Verified working** `[VERIFIED: git check-ignore]` |
| Compliance | Automation limited to authorized workflows; no evasion/rapid rotation features — enforced by scope, plus RA-18 ToS review | `[REQ D-09/D-10 Accepted]` |

---

## I. Approval Checklist

Every item below needs your explicit decision. Nothing has been decided silently.

**Structure**

- [ ] **A1.** Approve the final folder tree in §C (including `src/main` split into `app/ipc/windows/lifecycle/security`, `features/` in renderer, `migrations/` in storage).
- [ ] **A2.** Approve the dependency-direction rules in §B.2 (renderer → shared only; core never imports main/renderer; single IPC constants file).
- [ ] **A3.** Legacy `Frontend/` and `Backend-Server/` folders: keep until Phase 2, or remove now? (Both are empty; deletion requires your approval per project rules.)
- [ ] **A4.** Create `docs/research/*`, `docs/architecture/`, `docs/decisions/ADR/` now, or only when Phase 1 research lands? (I recommend: ADR + research folders when first findings arrive; architecture folder at Phase 1 exit.)

**Environment / runtime**

- [ ] **A5.** Fix the Node situation: install/use **24.23.0** via nvm (recommended) — and whether to leave the broken PATH v26.14.0 alone (recommended) or investigate it.
- [ ] **A6.** Confirm Node **24.23.0** as the project baseline (it is in `.nvmrc`; npm under PATH v26.14.0 is currently broken).
- [ ] **A7.** Electron version line: **45.x latest stable** (recommended) vs previous supported major.

**Frontend**

- [ ] **A8.** Styling approach: **plain CSS + CSS Modules + dark-theme variables** (recommended) vs Tailwind vs other.
- [ ] **A9.** State management: React context + hooks first (recommended), or introduce a store library immediately.

**Database / automation**

- [ ] **A10.** SQLite driver: **`better-sqlite3`** (recommended, native) vs Node built-in `node:sqlite` (zero native risk) — final call at scaffold after verifying Electron compatibility.
- [ ] **A11.** Playwright browser download location (default `%LOCALAPPDATA%\ms-playwright`, recommended) and acceptance of the ~150–300 MB download at Phase 3.

**Git / process**

- [ ] **A12.** Take a first (documentation-only) commit now, or keep "no commits" until Phase 2 approval? (Recommended: one docs snapshot commit is low-risk and creates the missing off-machine-backup path — but the standing rule says no commits, so I have not made one.)
- [ ] **A13.** `git config core.autocrlf` policy (recommended: `true` on this Windows machine).
- [ ] **A14.** When a remote is eventually created: private repository (recommended) vs public.

**Documentation hygiene (optional)**

- [ ] **A15.** Fold conflicts C-1..C-4 (stale facts PF-01/PF-04, DOCX §2.2, Q-03 wording) into the next versioned bump of DOC-001/DOC-002 — requires archive-first versioning per register rules; not done in this task.
- [ ] **A16.** Whether this document gets registered in `docs/Document_Register.xlsx` (new document ID) — register updates are a versioned-document operation and were not performed here.

---

## J. Implementation Sequence (after approval — nothing started)

> Ordered plan. Each step lists its approval gate. Do not start Step 1 until A5/A6 are approved.

| # | Step | Gate | Creates/changes |
|---|---|---|---|
| 1 | Fix runtime: `nvm install 24.23.0` → `nvm use 24.23.0` → verify `node -v && npm -v && npm view electron version` | A5, A6 | Nothing in repo (system change, done carefully; no uninstalls) |
| 2 | Owner decision on first docs commit + `core.autocrlf` | A12, A13 | Git history (first commit) |
| 3 | Create structure proposal decision: ADR folder + register entry for this plan document | A4, A16 | `docs/decisions/ADR/`, register row (archive-first) |
| 4 | Create `package.json` (name `ak-internal`, `"private": true`, `engines.node: "24.23.0"`, pinned exact deps) + `npm install` | A1 (structure), A7–A11 | `package.json`, lockfile, `node_modules/` (ignored) |
| 5 | Create root configs: `vite.config.js` (root `src/renderer`), `eslint.config.js`, `.env.example`, `.prettierrc` (if A-optional) | A8, A9 | config files |
| 6 | Create Phase-2 skeleton: `src/main/{index.js,app,ipc,windows,lifecycle,security}`, `src/preload/index.js`, `src/renderer/{index.html,main.jsx,app,layouts,pages,components,hooks,services,styles}`, `src/core/{logging,storage}`, `src/shared/*`, `tests/unit/` | A1, A2 | empty-ish scaffold, **no features** |
| 7 | Smoke test: `npm run dev` → Vite dev server + blank Electron window with CSP + preload bridge ping | — | working foundation (Phase 2 exit) |
| 8 | Phase 1 research runs in parallel (RA-01 first) — **separate task, not part of this plan's execution** | research approval | `docs/research/*` findings |
| 9 | Phase 3: `npx playwright install chromium` + `src/core/browser-manager` | research exit | browsers + session module |
| 10 | Phase 4–5: network-manager, automation-engine, task-manager | per-phase approval | core modules |
| 11 | Phase 6: test suites + benchmarks at 1/3/5/10 sessions | — | `tests/*` results |
| 12 | Phase 7: electron-builder config, icons, NSIS installer, backup policy | A11 + packaging approval | `electron-builder.yml`, `resources/` |

**Phase gate (unchanged from the research plan):** Phase 2 (steps 4–7) must not begin until Phase 1 exit criteria are met *or* the owner explicitly waives them in writing — this plan does not change that rule.

---

*End of planning report. Created files: this document only. No dependencies installed, no application code, no folders created or deleted, no existing files modified, no Git operations performed.*
