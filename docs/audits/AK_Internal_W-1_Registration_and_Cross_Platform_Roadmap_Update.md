# AK Internal - W-1 Registration and Cross-Platform Roadmap Update

**Date:** 2026-12-09
**Project root:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Document ID:** DOC-009 (v1.0)
**Task type:** Authorized documentation and registration work (no research, no implementation)
**Status:** Completed; awaiting owner review and approval of the next research phase
**Related documents:** DOC-007 `docs/audits/AK_Internal_Final_Foundation_Verification.md`, DOC-008 `docs/audits/AK_Internal_W-1_Closure_and_Cross_Platform_Compatibility_Plan.md`, DOC-002 `docs/Project_Analysis.xlsx`, DOC-003 `docs/Document_Register.xlsx`, DOC-006 `docs/Research_Tracker.xlsx`, DOC-005 `docs/Research_and_Architecture_Plan.docx`

> This report records only documentation and registration changes. No application source, dependency, security code, packaging or Git state was changed. No research task (RA-01..RA-24) was started.

---

## 1. W-1 Official Closure

**W-1: PASS - ENFORCEMENT VERIFIED**

Registered from the runtime verification evidence in DOC-008 (2026-12-09):

- Production CSP enforced on the real `file://` renderer.
- Inline scripts blocked; `blob:` scripts blocked; disallowed external images blocked (`disposition: enforce`).
- Legitimate production React assets loaded and executed.
- Preload API and IPC verified (`window.api` exposes only `getAppInfo`; `app:info` returned the runtime versions).
- Node.js and `require` not exposed (`nodeExposed: false`, `requireExposed: false`).
- No CSP `<meta>` tag exists in source or build - the policy originates from `webRequest.onHeadersReceived` (`src/main/security/csp.js`).
- The enforced policy is byte-for-byte the production string at `csp.js:27`.

**Preserved limitation (recorded in DOC-002 PF-12, DOC-006 D-14 and this report):** actual packaged-binary verification is still pending because packaging is not implemented (no packager configured). The verification used a packaged-mode simulation (`app.isPackaged` forced in a temporary wrapper outside the repository); packaging-specific conditions (asar, fuses, installer, signing, Linux sandbox helper) remain untested.

The original frozen audit (DOC-007) was not modified.

---

## 2. Cross-Platform Requirement Registration

Cross-platform OS compatibility is now an approved architectural requirement (owner instruction 2026-12-09).

| OS | Registered target |
|---|---|
| Windows 10/11 64-bit | Primary desktop target; primary development environment |
| Ubuntu LTS 64-bit | Secondary target |
| Debian Stable 64-bit | Secondary target |
| Kali Linux 64-bit | Compatibility testing only (not a preferred production distribution) |

No OS migration is authorized. Linux compatibility is not claimed until tested (RA-19). Windows 10 support still requires independent verification against Electron and Playwright support policies (RA-20).

**Registered architecture direction:** Option A - single cross-platform Electron application with an OS-independent shared core, thin OS adapters (`processControl`, `secretStore`, `browserEnv`, `pathPolicy`, `displayMode`) and a future `BrowserWorker` interface seam (launch, close, health, proxy, capabilities, events). A local Playwright worker is the initial implementation candidate; a remote worker may be considered later. No adapter, interface or worker was implemented.

**Where registered:** `Project_Analysis.xlsx` REQ-033..REQ-038 (v1.3); `Research_Tracker.xlsx` D-11..D-14 (v0.2, D-01 superseded); README platform statement.

---

## 3. Research Tracker Update

`docs/Research_Tracker.xlsx` v0.1 -> **v0.2**. RA-01..RA-18 are preserved unchanged (all still `To Do`). Six tasks were appended:

| Task ID | Research Area | Priority | Status | Depends on |
|---|---|---|---|---|
| RA-19 | Cross-platform runtime - Ubuntu/Debian baseline, sandbox, X11/Wayland/headless, permissions, data paths | High | To Do | none (first) |
| RA-20 | Cross-platform browser - Playwright/Chromium support matrix, distribution, Win10 status, Kali, discovery, isolation | High | To Do | RA-19, RA-10 |
| RA-21 | Cross-platform storage - `node:sqlite` vs `better-sqlite3`, native modules, packaging, migration/backup | High | To Do | RA-19 (Linux half) |
| RA-22 | Process lifecycle - process trees, POSIX groups, graceful/forced shutdown, profile locks, crash recovery | High | To Do | RA-01, RA-04 |
| RA-23 | Distribution - NSIS, DEB/AppImage, signing, native modules, update channels, release pipelines | Medium | To Do | RA-19, RA-20 (Phase 7) |
| RA-24 | Security hardening - path/origin normalization, case sensitivity, trusted renderer, W-2, IPC validation | Medium | To Do | RA-03, RA-04 |

Decisions added: D-11 platform scope (Accepted), D-12 architecture Option A (Accepted), D-13 BrowserWorker contract (Proposed), D-14 W-1 security verification (Accepted). D-01 marked Superseded. The W-2 implementation was not modified.

---

## 4. Document Register Update

`docs/Document_Register.xlsx` v1.2 -> **v1.3**.

| Doc ID | Document | Version | Status |
|---|---|---|---|
| DOC-007 | Final Foundation Verification (audit, frozen) | v1.0 | Registered |
| DOC-008 | W-1 Closure and Cross-Platform Plan | v1.0 | Draft |
| DOC-009 | This registration and roadmap report | v1.0 | Registered |
| DOC-001 | Project Analysis (Word) | v1.2 | Draft |
| DOC-002 | Project Analysis (Excel) | v1.3 | Draft |
| DOC-006 | Research Tracker | v0.2 | Draft |
| DOC-005 | Research & Architecture Plan | v0.1 (last known) | Draft - file corrupt |

DOC-005's register note now records the corruption. PD-02 (Architecture & Technical Design) notes the same.

---

## 5. DOC-005 Recovery Investigation

**Current integrity:** `docs/Research_and_Architecture_Plan.docx`, 77,050 B, SHA-256 `9d7289b5fbca0af7b4a713e12ebd9f33fbdf3521f0a152bdce9893f6af0d4ed5`. The ZIP end-of-central-directory declares a central directory of 79,544,303 B at offset 4,013,883,392 for a 77 KB file - invalid. 19 local and 19 central headers exist, but every deflate stream fails to decompress, and 17,287 UTF-8 replacement sequences (`EF BF BD`) are embedded in the binary. This is consistent with a damaged/binary-mangled export or copy, not a valid Word package.

**Backup candidates checked:**

| Location | Result |
|---|---|
| `docs/archive/` | No DOC-005 copy (only Project_Analysis v1.0/v1.1 and Document_Register v1.0/v1.1) |
| Whole project tree (any `*.docx`/`*.doc`) | Only `Project_Analysis` files and the corrupt DOC-005 |
| Word AutoRecover (`%APPDATA%\Microsoft\Word`) | Two `.wbk` files from 2022/2023 - unrelated |
| Office UnsavedFiles / OfficeFileCache | Nothing matching |
| Git history | 0 commits - nothing recoverable |
| Document Register history | Only v0.1 recorded; no archived file path |

**Recoverable content:** none from the file itself. The plan's task list survives in DOC-006 (RA-01..RA-18) and part of the structure content exists in `docs/Project_Structure_and_Environment_Plan.md`. Summary-level content is also hinted at in DOC-002/DOC-003 descriptions, but that is not a substitute for the original text.

**Missing/damaged sections:** the entire document body (product concept, IP architecture, browser engine, stack, research areas, roadmap) is unreadable.

**Recommended restoration method:** restore from an owner-held backup outside the project if one exists; otherwise regenerate DOC-005 as a new version through the register process. **No restore or regeneration was performed - the corrupt file was left untouched.** Owner approval is required before either action.

---

## 6. Updated Research Roadmap (no research executed)

**Stage 1 - Cross-platform baseline:** RA-19, RA-20
**Stage 2 - Core technical decisions:** RA-21, RA-22
**Stage 3 - Security and platform hardening:** RA-24 (with the W-2 fix approval)
**Stage 4 - Distribution planning:** RA-23

Existing dependencies are preserved: RA-20 also depends on RA-10; RA-22 on RA-01 and RA-04; RA-24 on RA-03 and RA-04. RA-01..RA-18 keep their original scope and history. The earlier DOC-008 sequence (browser architecture before automation) still applies - RA-19/RA-20 only establish the platform baseline first.

---

## 7. Files Created / Modified

**Created (this task):**

- `docs/audits/AK_Internal_W-1_Registration_and_Cross_Platform_Roadmap_Update.md` (this report)

**Created earlier in the same documentation cycle (registered now):**

- `docs/audits/AK_Internal_W-1_Closure_and_Cross_Platform_Compatibility_Plan.md` (DOC-008)

**Modified (versioned, previous copies archived):**

| File | Old -> New | Archive copy |
|---|---|---|
| `docs/Project_Analysis.xlsx` | v1.2 -> v1.3 | `docs/archive/Project_Analysis_v1.2.xlsx` |
| `docs/Project_Analysis.docx` | v1.1 -> v1.2 | `docs/archive/Project_Analysis_v1.1.docx` |
| `docs/Research_Tracker.xlsx` | v0.1 -> v0.2 | `docs/archive/Research_Tracker_v0.1.xlsx` |
| `docs/Document_Register.xlsx` | v1.2 -> v1.3 | `docs/archive/Document_Register_v1.2.xlsx` |
| `README.md` | in place (unregistered doc) | n/a |

**Unchanged:** all application source, `package.json`, `package-lock.json`, DOC-005 (hash verified identical), DOC-007 (frozen audit).

---

## 8. Safety Verification

| Check | Result |
|---|---|
| Application source modified | No (44 source/config files hash-identical to pre-task baseline) |
| `package.json` / `package-lock.json` | Unchanged |
| Dependencies installed/removed/updated | No |
| Node.js / PATH / system configuration | Not changed |
| CSP or W-2 code changed | No |
| Browser/session/Playwright/SQLite code or installs | No |
| OS-specific implementations created | No |
| DOC-005 overwritten or deleted | No (SHA-256 verified) |
| Files deleted or renamed | No |
| Git operations | None (read-only `status`/`branch` only) |
| Git state | Branch `master`, 0 commits, 0 staged, 14 untracked entries (unchanged) |
| Research tasks started | No (RA-01..RA-24 all `To Do`) |

---

## 9. Remaining Owner Decisions

1. Approve the next research phase (RA-19/RA-20 first); no research may start before approval.
2. DOC-005: restore from an external backup or approve regeneration as a new version.
3. Confirm whether audit reports should stay registered (DOC-007..DOC-009) and whether DOC-008's status should move from Draft to Approved.
4. Decide the reference Linux versions for RA-19 (proposed: Ubuntu 24.04 LTS, Debian 12/13).
5. Fix the system PATH Node v26/npm issue when convenient (owner action; not a project-file change).
6. Note: `docs/Project_Structure_and_Environment_Plan.md` still lists the absent legacy folders as present - update it when that planning doc is next revised.

*End of report. No research started, no implementation performed. Awaiting owner review.*
