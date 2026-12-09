# AK Internal - Project Structure Proposal

**Status:** Proposed - Pending Approval
**Date:** 2026-12-09
**Project root:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Related documents:** `docs/audits/AK_Internal_Root_Audit_Report.md`, `docs/Research_and_Architecture_Plan.docx`, `docs/Document_Register.xlsx`

> This document describes a target structure. Nothing in this proposal (except the documentation folders listed as current) has been created yet.

---

## 1. Current Audited Structure

Actual contents as of 2026-12-09 (after the root rename and documentation corrections):

```text
Ak-Internal/
├── .editorconfig
├── .gitignore
├── .nvmrc
├── README.md
├── desktop.ini                      (Windows system file)
├── Backend-Server/                  (empty legacy folder)
├── Frontend/                        (empty legacy folder)
└── docs/
    ├── Project_Analysis.docx        (DOC-001, v1.1)
    ├── Project_Analysis.xlsx        (DOC-002, v1.2)
    ├── Document_Register.xlsx       (DOC-003, v1.2)
    ├── Research_and_Architecture_Plan.docx  (DOC-005, v0.1)
    ├── Research_Tracker.xlsx        (DOC-006, v0.1)
    ├── Project_Structure_Proposal.md (this document)
    ├── archive/
    │   ├── Document_Register_v1.0.xlsx
    │   ├── Document_Register_v1.1.xlsx
    │   ├── Project_Analysis_v1.0.docx
    │   ├── Project_Analysis_v1.0.xlsx
    │   └── Project_Analysis_v1.1.xlsx
    └── audits/
        └── AK_Internal_Root_Audit_Report.md
```

Outside the root: the empty old folder `E:\AIknotsit-Office-Work\Social-Engaging-platform` remains locked by a running process and is intentionally left untouched.

There is **no application source code** yet.

---

## 2. Proposed Target Structure

`Proposed - Pending Approval`. Not implemented.

```text
AK-Internal/
│
├── README.md
├── .gitignore
├── .editorconfig
├── .nvmrc
│
├── docs/
│   ├── Project_Analysis.docx
│   ├── Project_Analysis.xlsx
│   ├── Document_Register.xlsx
│   ├── Research_and_Architecture_Plan.docx
│   ├── Research_Tracker.xlsx
│   │
│   ├── archive/
│   ├── audits/
│   │
│   ├── research/
│   │   ├── browser-engine/
│   │   ├── networking-proxy/
│   │   ├── performance/
│   │   ├── security-privacy/
│   │   └── technology-evaluation/
│   │
│   ├── architecture/
│   │   ├── Architecture_Overview.md
│   │   ├── Application_Architecture.md
│   │   ├── Browser_Architecture.md
│   │   ├── Network_Architecture.md
│   │   ├── Database_Architecture.md
│   │   └── Security_Architecture.md
│   │
│   ├── decisions/
│   │   └── ADR/
│   │
│   ├── specifications/
│   │   ├── SRS.md
│   │   ├── API_Specification.md
│   │   ├── Data_Model.md
│   │   └── UI_UX_Guidelines.md
│   │
│   └── testing/
│       ├── Test_Plan.md
│       ├── Performance_Test_Plan.md
│       └── Security_Test_Plan.md
│
├── src/
│   ├── main/
│   │   ├── index.js
│   │   ├── app/
│   │   ├── ipc/
│   │   ├── windows/
│   │   ├── lifecycle/
│   │   └── security/
│   │
│   ├── preload/
│   │   └── index.js
│   │
│   ├── renderer/
│   │   ├── app/
│   │   ├── components/
│   │   ├── features/
│   │   ├── layouts/
│   │   ├── pages/
│   │   ├── hooks/
│   │   ├── services/
│   │   └── styles/
│   │
│   ├── core/
│   │   ├── browser-manager/
│   │   ├── session-manager/
│   │   ├── network-manager/
│   │   ├── automation-engine/
│   │   ├── task-manager/
│   │   ├── monitoring/
│   │   ├── logging/
│   │   └── storage/
│   │
│   └── shared/
│       ├── constants/
│       ├── schemas/
│       ├── validators/
│       └── utils/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   ├── performance/
│   └── security/
│
├── scripts/
│
├── resources/
│   ├── icons/
│   ├── images/
│   └── installer/
│
└── package.json
```

---

## 3. Major Folder Responsibilities

### docs/

All project documentation. Current documents stay in `docs/`; historical versions stay in `docs/archive/`. The register remains the source of truth for IDs, versions and status.

### docs/research/

Research outputs, comparisons, benchmark results and verified findings, organised by topic (browser engine, networking/proxy, performance, security/privacy, technology evaluation). Unverified assumptions must not be copied into final architecture documents.

### docs/architecture/

Finalized architecture decisions and technical design documents. Architecture is marked approved only after the required research and owner review.

### docs/decisions/ADR/

Architecture Decision Records. Each record contains context, options considered, the selected decision, the reason, consequences and status (Proposed / Approved / Rejected).

### src/main/

Electron main process: application lifecycle, window creation, IPC registration and trusted main-process operations.

### src/preload/

The secure bridge between renderer and main process. Only the minimum required APIs are exposed.

### src/renderer/

React user interface: dashboard, browser session controls, monitoring screens, settings and logs.

### src/core/

Application business logic, kept separate from the UI: browser, session, network, automation, task, monitoring, logging and storage modules.

### src/shared/

Reusable constants, validation schemas and utilities shared between layers.

### tests/

Separate unit, integration, end-to-end, performance and security tests.

### resources/ and scripts/

Static assets (icons, images, installer resources) and build/maintenance scripts.

---

## 4. Folders Retained Temporarily

| Folder | Reason | Plan |
|---|---|---|
| `Frontend/` | Empty legacy folder from the initial workspace. | Remove only after owner approval; the future React UI belongs in `src/renderer/`. |
| `Backend-Server/` | Empty legacy folder. | Remove only after owner approval; local logic belongs in `src/main/` and `src/core/`. No separate backend server is planned for a local desktop app. |
| `docs/archive/` | Version history. | Keep permanently. |
| `docs/audits/` | Audit records. | Keep permanently. |

`desktop.ini` is a Windows system file and is excluded from git.

---

## 5. Folders Created in Future Phases

| Path | Phase | Purpose |
|---|---|---|
| `docs/research/*` | 1 - Research & Architecture | Organised findings per research area. |
| `docs/decisions/ADR/` | 1 | Decision records. |
| `docs/architecture/*` | 1 | Architecture drafts, then approved design. |
| `docs/specifications/*` | 1-2 | SRS, API, data model, UI/UX guidelines. |
| `docs/testing/*` | 6 | Test plans. |
| `src/main/`, `src/preload/`, `src/renderer/`, `src/shared/` | 2 - Desktop Foundation | Electron shell, secure bridge, React UI. |
| `src/core/browser-manager/`, `src/core/session-manager/`, `src/core/storage/` | 3 - Browser & Session Manager | Browser lifecycle, profiles, session data. |
| `src/core/network-manager/` | 4 - Network Manager | Proxies, health checks, failures. |
| `src/core/automation-engine/`, `src/core/task-manager/`, `src/core/monitoring/`, `src/core/logging/` | 5 - Automation & Task Manager | Workflows, queue, monitoring, logs. |
| `tests/*` | 6 - Testing & Optimization | All test layers. |
| `scripts/`, `resources/`, `package.json` | 2-7 | Tooling, assets, packaging. |

No target directory is created before its phase is approved.

---

## 6. Proposed Application Architecture

- **Electron multi-process model:** main process (trusted), preload bridge (minimal API), renderer (React UI).
- **Core modules** run in the main process and are split by responsibility: browser manager, session manager, network manager, automation engine, task manager, monitoring, logging, storage.
- **No separate backend server** is planned. A remote backend is introduced only if an approved requirement proves the need for centralized services, remote workers, synchronization or multi-device coordination.
- **Browser execution model** (separate Chromium processes vs browser contexts) is still under research; persistent profiles are required either way.
- **Data flow:** renderer calls preload-exposed APIs -> IPC -> main/core modules -> SQLite, browser processes and network layer.

The choice of Electron itself remains proposed until Phase 1 research confirms it against alternatives.

---

## 7. Runtime Data Storage Strategy

Runtime data must not live in the repository. Proposed location:

`%APPDATA%\AK Internal\`

```text
%APPDATA%\AK Internal/
├── profiles/
│   ├── session-001/
│   ├── session-002/
│   └── ...
├── database/
│   └── ak-internal.sqlite
├── logs/
├── cache/
└── backups/
```

Retention, backup and encryption policies are to be researched and approved. `.gitignore` already excludes profiles, databases, logs and runtime data.

---

## 8. JavaScript-Only Policy

- `.js` for application logic, `.jsx` for React components, JSON for configuration.
- No `.ts`/`.tsx` implementation files, no `tsconfig.json`, no TypeScript dependencies.
- TypeScript may appear only as a rejected alternative in historical documentation.

---

## 9. Security and Privacy Boundaries

- Credentials are encrypted at rest; local access control and safe log handling are required.
- Proxy credentials and account data never appear in plain-text logs or in the repository.
- Authorized use only: no fake engagement, detection evasion or platform restriction bypass.
- No rapid IP rotation; rotation is controlled and provider-supported.
- Browser sessions are isolated (cookies, storage, profiles).

---

## 10. Migration Plan

1. **Done:** documentation corrections, archive v1.1, register update, foundation files, git initialization (no commit).
2. **Phase 1:** create `docs/research/*`, `docs/decisions/ADR/` and draft `docs/architecture/*` while completing the research tasks.
3. **Phase 1 exit:** owner approves architecture; then create the application scaffold in `src/` with `package.json`.
4. **Phase 2 onward:** add modules per phase; tests from Phase 6; packaging assets in Phase 7.
5. Every document change follows the archive -> version -> register workflow.

---

## 11. Questions Requiring Owner Approval

1. Approve the target structure as the long-term layout?
2. Remove the empty legacy `Frontend/` and `Backend-Server/` folders (after approval)?
3. Confirm Electron + React + Vite as the scaffold stack after research, or keep alternatives open?
4. Is `%APPDATA%\AK Internal\` the right runtime data location?
5. Create ADR records for every major decision, or only for architecture-changing ones?
6. Keep Node.js 24.23.0 as the baseline for both development and packaging?
7. Git workflow: single `main` branch until the first commit, or a branch per phase?
