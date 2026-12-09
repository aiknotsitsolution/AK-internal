# AK Internal - Complete Root Folder Audit Report

**Audit date:** 2026-12-08
**Project root:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Audit type:** Read-only root folder audit
**Auditor:** OpenCode (AI assistant)
**Report file:** `docs/audits/AK_Internal_Root_Audit_Report.md` (new; no previous report existed)

> Scope note: the project root was renamed from `Social-Engaging-platform` to `Ak-Internal` earlier in this session at the owner's request. The empty old folder still exists at `E:\AIknotsit-Office-Work\Social-Engaging-platform` because a running process holds it locked. This audit covers the current root, `Ak-Internal`.

---

## 2. Executive Summary

AK Internal is currently a **documentation-only project**. The root contains 9 files, 4 folders and about 204.7 KB of data - no source code, no package manifest, no dependencies and no git repository. Both implementation folders (`Frontend/`, `Backend-Server/`) are empty.

The documentation foundation is in good shape: a versioned analysis set (Word + Excel), a master document register with version history, a research/architecture plan and a research tracker. Version 1.0 documents are correctly archived under `docs/archive/`.

The main issues found are record-keeping and consistency items, not code problems:

1. The register still lists **DOC-004 (Instalab assessment)** although the owner removed that file - the entry is stale.
2. `Project_Analysis.xlsx` still stores the **old workspace path** (`...\Social-Engaging-platform`) after the rename.
3. The **empty old folder** cannot be deleted while it is locked.
4. Generated DOCX files carry a **misleading 2013 template timestamp** in their metadata.
5. There is **no version control** and no project README/setup instructions yet.
6. The environment has **two Node.js versions** (v22 on PATH, v24 used by running processes) - relevant for future Electron builds.

No secrets, credentials, TypeScript source files or unexpected folders were found.

---

## 3. Complete Directory Tree

```
E:\AIknotsit-Office-Work\Ak-Internal\
|-- Backend-Server\                 (empty)
|-- Frontend\                       (empty)
|-- docs\
|   |-- archive\
|   |   |-- Document_Register_v1.0.xlsx
|   |   |-- Project_Analysis_v1.0.docx
|   |   `-- Project_Analysis_v1.0.xlsx
|   |-- audits\
|   |   `-- AK_Internal_Root_Audit_Report.md   (this report - new)
|   |-- Document_Register.xlsx
|   |-- Project_Analysis.docx
|   |-- Project_Analysis.xlsx
|   |-- Research_and_Architecture_Plan.docx
|   `-- Research_Tracker.xlsx
`-- desktop.ini                     (hidden system file)
```

Leftover outside the root (rename side effect, not part of the project content):

```
E:\AIknotsit-Office-Work\Social-Engaging-platform\   (empty, locked by a running process)
```

No `node_modules`, build output, cache, browser profile or other generated directories exist.

---

## 4. Folder Inventory

| Folder | Files | Size | State | Notes |
|---|---|---|---|---|
| `Backend-Server\` | 0 | 0 B | Empty | Expected server implementation area - nothing yet. |
| `Frontend\` | 0 | 0 B | Empty | Expected client implementation area - nothing yet. |
| `docs\` | 5 | 137,973 B (~134.7 KB) | In use | Living documentation set. |
| `docs\archive\` | 3 | 71,549 B (~69.9 KB) | In use | Superseded v1.0 documents. |
| `docs\audits\` | 1 | this report | New | Created by this audit. |
| **Total** | **9 + report** | **204.7 KB + report** | | 4 folders existed before the audit; 5 including `docs\audits`. |

Hidden file: `desktop.ini` (Windows shell customisation - folder icon and view state, not a build configuration).

---

## 5. File Inventory

| # | Relative path | Absolute path | Ext | Size | Last modified | Role |
|---|---|---|---|---|---|---|
| 1 | `desktop.ini` | `E:\AIknotsit-Office-Work\Ak-Internal\desktop.ini` | .ini | 115 B | 2026-12-08 16:56 | Windows folder settings (hidden, system). |
| 2 | `docs\Project_Analysis.docx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\Project_Analysis.docx` | .docx | 44,143 B | 2026-12-08 20:42 | Living project analysis (PA-001, v1.1). |
| 3 | `docs\Project_Analysis.xlsx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\Project_Analysis.xlsx` | .xlsx | 22,059 B | 2026-12-08 20:42 | Analysis workbook (PA-002, v1.1). |
| 4 | `docs\Document_Register.xlsx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\Document_Register.xlsx` | .xlsx | 13,008 B | 2026-12-08 20:42 | Master document register (DOC-003, v1.1). |
| 5 | `docs\Research_and_Architecture_Plan.docx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\Research_and_Architecture_Plan.docx` | .docx | 43,058 B | 2026-12-08 20:46 | Research & architecture plan (DOC-005, v0.1). |
| 6 | `docs\Research_Tracker.xlsx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\Research_Tracker.xlsx` | .xlsx | 15,705 B | 2026-12-08 20:46 | Research task tracker (DOC-006, v0.1). |
| 7 | `docs\archive\Project_Analysis_v1.0.docx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\archive\Project_Analysis_v1.0.docx` | .docx | 41,182 B | 2026-12-08 17:15 | Archived v1.0 analysis. |
| 8 | `docs\archive\Project_Analysis_v1.0.xlsx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\archive\Project_Analysis_v1.0.xlsx` | .xlsx | 18,205 B | 2026-12-08 17:15 | Archived v1.0 workbook. |
| 9 | `docs\archive\Document_Register_v1.0.xlsx` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\archive\Document_Register_v1.0.xlsx` | .xlsx | 12,162 B | 2026-12-08 17:15 | Archived v1.0 register. |
| 10 | `docs\audits\AK_Internal_Root_Audit_Report.md` | `E:\AIknotsit-Office-Work\Ak-Internal\docs\audits\AK_Internal_Root_Audit_Report.md` | .md | this report | 2026-12-08 | This audit report (new). |

Extension summary: `.xlsx` x5, `.docx` x3, `.ini` x1, `.md` x1 (new).
Large files: none - the largest file is `Project_Analysis.docx` at 44 KB.
Potentially unnecessary files: none identified; `desktop.ini` is a standard Windows system file.

---

## 6. Documentation Inventory

### 6.1 Current documents

| Doc ID | File | Version | Status | Purpose / contents | Type | Outdated references? | Conflicts? |
|---|---|---|---|---|---|---|---|
| DOC-001 | `Project_Analysis.docx` | v1.1 | Draft - Living | Project overview, concept, requirements, NFRs, architecture, risks, milestones, questions, change log. | Updated version | No blocking stale content; v1.0 social-feature drafts are explicitly marked superseded. | None found. |
| DOC-002 | `Project_Analysis.xlsx` | v1.1 | Draft - Living | Companion workbook: facts, requirements, features, risks, milestones, questions, change log. | Updated version | **Yes - Overview sheet stores the old workspace path** (`...\Social-Engaging-platform`). | Conflicts with the actual renamed root. |
| DOC-003 | `Document_Register.xlsx` | v1.1 | Draft | Master register: 6 documents, 9 version-history rows, planned documents, naming rules. | Updated version | **Yes - DOC-004 entry points to a file that no longer exists.** | Conflicts with filesystem. |
| DOC-005 | `Research_and_Architecture_Plan.docx` | v0.1 | Draft - Research | Product concept, IP/network architecture, browser engine, stack, UI/UX, automation, hardware, research plan, roadmap, decisions. | Original | No | None. |
| DOC-006 | `Research_Tracker.xlsx` | v0.1 | Draft - Research | 18 research tasks, benchmark matrix, proxy template, decision log, stack comparison. | Original | No | None. |

### 6.2 Archived documents

| File | Version | Type | Notes |
|---|---|---|---|
| `Project_Analysis_v1.0.docx` | v1.0 | Archive | Superseded by v1.1; kept per versioning rule. |
| `Project_Analysis_v1.0.xlsx` | v1.0 | Archive | Superseded by v1.1. |
| `Document_Register_v1.0.xlsx` | v1.0 | Archive | Superseded by v1.1. |

### 6.3 Registered but missing

| Doc ID | Registered name | Registered path | Reality |
|---|---|---|---|
| DOC-004 | Instalab Social Engagement Approaches Assessment | `docs/Instalab_Social_Engagement_Approaches_Assessment.docx` | File was removed by the owner; it does not exist in the project. The register entry (status "Registered") is now stale. |

### 6.4 Expected but not yet created (planned, not defects)

SRS, full Architecture & Technical Design, API Specification, Data Model, UI/UX Guidelines, Test Plan, Security & Privacy Review, Meeting Notes, Release Notes and User Manual are listed in the register's Planned Documents sheet. PD-02 (Architecture & Technical Design) is marked In Progress with DOC-005 as initial coverage.

---

## 7. Archive and Version Analysis

- The archive contains exactly the three v1.0 documents that were superseded on 2026-12-08. The register's Version History rows for v1.0 point to these archive paths, which is correct.
- Current working files are DOC-001..DOC-003 at **v1.1** and DOC-005..DOC-006 at **v0.1**.
- No duplicate files were found: archive copies are older versions, not copies of the current files.
- Version History holds 9 rows: 3 x v1.0, 1 x pre-existing (DOC-004), 3 x v1.1, 2 x v0.1.
- The register derives "Current Version" and "Last Updated" with formulas from Version History. This is good design, but the cached values are absent, so some viewers may show blanks until Excel recalculates.
- Version gap: DOC-004 has a register entry but no file and no archive copy.

---

## 8. Technology and Dependency Inventory

**Inside the project:**

| Check | Result |
|---|---|
| `package.json` / lockfile | Not present |
| `node_modules` | Not present |
| Electron / Vite / Playwright / SQLite configuration | Not present |
| `.gitignore`, `.env.example`, README | Not present |
| Git repository / branches | None - the folder is not a git repository |
| Application entry points / modules | None |
| Installed project dependencies | None |
| Secrets, tokens, credentials | **None found** (no `.env`, no key files, no credentials in the documentation) |

**Environment (outside the project, for context):**

- `node` on PATH: v22.23.1
- `npm`: 10.9.8
- `git`: 2.39.0 (Windows)
- `python`: 3.14.5
- Running OpenCode processes use Node v24.23.0 - so **two Node versions exist side by side** (see finding F-06).

`desktop.ini` is a Windows shell file (`[.ShellClassInfo]`, folder icon and view state); it is not an application configuration file.

---

## 9. JavaScript-Only Compliance Findings

| Check | Result |
|---|---|
| `.js` source files | 0 |
| `.ts` / `.tsx` source files | 0 |
| `tsconfig*` files | 0 |
| TypeScript dependencies | 0 |
| TypeScript build configurations / scripts | 0 |

Six textual mentions of TypeScript were found in four documents. **All are documentation references expressing the rejected alternative / language policy - none are implementation or configuration:**

1. `docs\Project_Analysis.docx` - Assumptions: "JavaScript (not TypeScript) is used for implementation."
2. `docs\Project_Analysis.docx` - Stack table: "JavaScript only - TypeScript is not used (decision)."
3. `docs\Project_Analysis.xlsx` - Project Facts PF-09: "JavaScript - TypeScript is explicitly not used."
4. `docs\Research_and_Architecture_Plan.docx` - Stack table: "JavaScript only - TypeScript is explicitly not used."
5. `docs\Research_and_Architecture_Plan.docx` - Decisions D-03: "JavaScript - TypeScript is not used."
6. `docs\Research_Tracker.xlsx` - Decisions D-03: "JavaScript - TypeScript not used."

Classification: **documentation reference / rejected alternative** in all six cases. No action required beyond keeping the policy when the codebase starts.

---

## 10. Existing Implementation Overview

There is **no implementation** in the project. `Frontend/` and `Backend-Server/` are empty; there is no `src/`, `tests/`, `assets/`, `config/` or `research/` folder.

Comparison against the expected AK Internal scope areas:

| Expected area | Actual state |
|---|---|
| Desktop Application Foundation | Not implemented (documented only). |
| Browser Manager | Not implemented (requirements/research documented). |
| Session Manager | Not implemented (requirements/research documented). |
| Network / Proxy Manager | Not implemented (requirements/research documented). |
| Automation Engine | Not implemented (requirements/research documented). |
| Task Manager | Not implemented (requirements/research documented). |
| Monitoring & Logging | Not implemented (requirements/research documented). |
| Database / Storage | Not implemented (SQLite proposed only). |

This matches the declared phase: research and planning, with no coding started.

---

## 11. Duplicate and Inconsistency Findings

| ID | Finding | Severity |
|---|---|---|
| F-01 | `Document_Register.xlsx` still lists **DOC-004** and its path, but the file was removed by the owner. | High (record accuracy) |
| F-02 | `Project_Analysis.xlsx` Overview still contains the **old workspace path** `E:\AIknotsit-Office-Work\Social-Engaging-platform` after the rename. | Medium |
| F-03 | The **empty old root folder** still exists at the old path and cannot be deleted while locked by a running process. | Medium |
| F-04 | Both generated DOCX files report a **modified timestamp of 2013-12-23** (python-docx template default) - misleading metadata. | Low |
| F-05 | Register "Current Version" / "Last Updated" are formulas with **no cached values**; viewers that do not recalculate may show blanks. | Low |
| F-06 | **Two Node.js versions** in the environment: v22.23.1 on PATH vs v24.23.0 used by running processes. | Low (future build risk) |
| F-07 | **No version control** (not a git repository) - no history or off-machine backup for code or docs. | Medium |
| F-08 | **Empty implementation folders** with no README, config or setup instructions. | Low (expected at this phase) |
| F-09 | `desktop.ini` is a hidden system file; harmless but should be ignored by any future VCS. | Info |
| F-10 | The **Instalab file removal is not reflected in any document** (same root cause as F-01). | Medium |
| F-11 | Project naming has just been corrected to `Ak-Internal`; internal references must be updated to avoid path drift (see F-02). | Low |

Duplicate documents: **none found.**
Conflicting document versions: **none** - archive vs current versions are clearly separated.

---

## 12. Missing Files and Documentation

**Missing records / references:**

- DOC-004 target file (`Instalab_Social_Engagement_Approaches_Assessment.docx`) - removed by the owner.

**Missing project scaffolding:**

- `README.md` with project overview and setup instructions.
- `LICENSE`, `.gitignore`, `.editorconfig`.
- `package.json` + lockfile (when implementation starts).
- Electron, Vite, Playwright and SQLite configuration files.
- `.env.example` (none exists, and no secrets are present).
- `src/`, `tests/`, `assets/` and any research folder.
- Git repository and initial commit.

**Documentation planned but not yet written** (see register Planned Documents): SRS, full technical design, API specification, data model, UI/UX guidelines, test plan, security review, meeting notes, release notes, user manual.

**Created by this audit:** `docs/audits/` and this report.

---

## 13. Risks and Potential Issues

1. **Record trust risk** - a stale register entry (DOC-004) weakens the value of the register as the single source of truth.
2. **Data loss risk** - no git repository; documents are single working files (v1.0 is archived, but future versions rely on the archive/register discipline).
3. **Path drift** - tools or scripts that read the old workspace path from documents will point to the wrong folder.
4. **Locked leftover folder** - the empty `Social-Engaging-platform` folder can confuse navigation until it is unlocked and deleted.
5. **No implementation to validate** - the entire architecture (Playwright, Electron, SQLite, proxy model) is still unproven; benchmarks are pending.
6. **Resource risk** - 8 GB RAM development machine against a 5-10 session target; 16 GB is recommended in the plan.
7. **Environment drift** - two Node.js versions may cause non-reproducible Electron builds.
8. **Compliance risk** - automation and proxy usage must stay within website terms and authorized use (already documented as a boundary).
9. **Metadata reliability** - DOCX properties carry template timestamps, so metadata-based auditing is unreliable.
10. **No secrets found** - a positive result; keep it that way with `.gitignore` and `.env` handling once code starts.

---

## 14. Recommendations (Priority Order)

**P0 - record accuracy (needs owner approval, documents are not edited by this audit):**

1. Update the register: mark DOC-004 as **Removed** (owner deleted it) or remove the entry, with a dated note.
2. Update the workspace path in `Project_Analysis.xlsx` to `E:\AIknotsit-Office-Work\Ak-Internal` and bump the document version (v1.2) with a register entry.
3. Initialize a git repository with a `.gitignore` (including `desktop.ini`, `node_modules/`, browser profiles and `.env` files).

**P1 - hygiene:**

4. Delete the leftover empty old folder after the locking process is closed.
5. Add a root `README.md` covering purpose, folder layout and how to open the documents.
6. Keep the "archive before overwrite" rule - it is currently followed correctly.

**P2 - future setup:**

7. Pin one Node.js version (`.nvmrc` / `engines`) before Electron work.
8. Correct document metadata timestamps in future generated DOCX files.
9. Note in the register that formula columns recalculate on open (or store cached values).
10. Continue the Phase 1 research tasks in `Research_Tracker.xlsx`; no code should start before the research exit criteria are met.
11. Maintain the JavaScript-only policy; no TypeScript artifacts exist today.

---

## 15. Questions Requiring Clarification

1. **DOC-004:** The Instalab document was removed - should the register mark it as "Removed" (keeping the history) or should the entry be deleted?
2. **Path update:** May I update `Project_Analysis.xlsx` (and version entries) to reflect the new `Ak-Internal` path?
3. **Git:** Should a repository be initialized now, or later when implementation starts?
4. **Node version:** Which version should be standard for the project - v22 (LTS, on PATH) or v24 (used by running processes)?
5. **Old folder:** After the locking process closes, should the empty `Social-Engaging-platform` folder be deleted?
6. **Other removals:** Were any other files removed by you that the register should reflect?
7. **Audit naming:** For future audits, should repeated reports use timestamped file names (as this report recommends) or a fixed name with version rows in the register?

---

## 16. Audit Summary

| Metric | Value |
|---|---|
| Total folders | 5 (4 before the audit + `docs/audits`) |
| Total files | 10 (9 before the audit + this report) |
| Total documentation files | 9 (8 existing DOCX/XLSX + this MD report) |
| Total archived files | 3 |
| Total configuration files | 1 (`desktop.ini`, Windows system file) |
| Total JavaScript files | 0 |
| Total TypeScript files | 0 |
| Total project size | 204.7 KB existing content + this report |
| Identified issues | 11 findings (F-01..F-11) |

**Audit result:** the project is a clean, documentation-only research-phase workspace. No code, dependencies, secrets or TypeScript artifacts exist. The main follow-up work is record-keeping (missing DOC-004 file, old path reference) and project hygiene (version control, README, leftover locked folder, Node version pinning).

*End of report. No project files were modified during this audit; only this report and its `docs/audits/` folder were created.*
