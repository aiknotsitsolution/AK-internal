# AK Internal — CF-05 Implementation and Testing Report

**Document ID:** DOC-034
**Version:** v1.1
**Date:** 11-12-2026
**Version history:** v1.0 initial CF-05 implementation and test report; v1.1 records the
independent read-only audit, its findings, and the one blocking fix. Earlier sections are
retained.
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-05
**Scope:** profile management completion only (inspector, size, retention, export/import,
archive-before-purge). No unrelated features.

---

## 1. Summary

CF-05 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-05 | Profile inspector: path, existence, size, file count, last modified, lock owner | Implemented + tested |
| CF-05 | Storage summary across sessions and archives | Implemented + tested |
| CF-05 | Export bundle (manifest + data) and import into a new session | Implemented + round-trip tested |
| CF-05 | Archive-before-purge as a restorable bundle | Implemented + tested |
| CF-05 | Age-based retention with preview, explicit confirmation and archive/delete modes | Implemented + tested |
| Preflight | Renderer bridge dropped `options` for start/delete and lacked tab/health/profile methods | Fixed + regression test |

Verification gate: **ESLint clean**, **40 test files / 175 tests pass** (was 38 / 157),
production build succeeds, Electron smoke `ok: true`, Embedded Electron E2E
**23 PASS / 0 FAIL / 1 BLOCKED** (was 21 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-04)

DOC-030 acceptance criteria for profile management:

> Inspector shows size/path/last used/lock; export produces manifest + data; import
> restores into a new session; retention only deletes old stopped profiles with
> confirmation; purge remains irreversible and guarded.

Delivered:

| Criterion | Implementation |
|---|---|
| Inspector shows size/path/last used/lock | `ProfileManager.inspect()` + per-card Profile panel and `profiles:inspect` |
| Export produces manifest + data | `exportProfile()` writes `manifest.json` plus `external/` and `embedded/` |
| Import restores into a new session | `importProfile()` calls `createSession()` and copies into the new profile ID |
| Retention only deletes old stopped profiles with confirmation | `retentionCandidates()` filters running/starting/stopping and age; `applyRetention()` requires `confirm: true` |
| Purge remains irreversible and guarded | Existing `_purgeProfileDirectories()` guards kept; the new archive option is separate and opt-in |

---

## 3. Preflight integration repair

During the audit, `src/renderer/services/api.js` was found to drop options and miss
methods added in CF-03/CF-04:

- `startSession(sessionId)` did not forward `{ confirmDirect, headless }`.
- `deleteSession(sessionId)` did not forward `{ purgeProfile }`, so the UI
  "Delete & purge data" action would only delete metadata.
- `openEmbeddedTab`, `selectEmbeddedTab`, `closeEmbeddedTab` and `getSessionHealth`
  were not exposed by the renderer client, so the tab strip and health card would
  silently fail.

Fixed by forwarding every argument and adding the missing wrappers. The new
`tests/unit/rendererApiBridge.test.js` pins each delegation (including the new profile
methods) so a dropped argument fails a test.

---

## 4. Implementation

### 4.1 Core ProfileManager

**File:** `src/core/profile-manager/profileManager.js` (new, no Electron dependency)

- **Inspect / size:** iterative directory walk with `lstat`, never following symbolic
  links; returns size, file count, directory count and last modification per profile
  root, plus lock ownership from `.ak-session.lock` (`locked`, `stale`, `unreadable`,
  owner session, app/browser PID, acquisition time).
- **Storage summary:** per-session totals and archive totals for the maintenance UI.
- **Export:** refuses a live lock, refuses a target inside a profile root, creates a
  unique bundle directory, copies data, writes a versioned manifest and removes the
  partial bundle on failure. Proxy credentials, secrets, privacy policy and settings
  are never included.
- **Import:** validates the marker/version/size of the manifest, creates a new session
  through the injected factory, copies into the new profile ID, and rolls back the
  directories it touched and the metadata row on failure. It never touches a
  pre-existing non-empty directory.
- **Archive:** moves both profile roots into `profile-archives/<profile>-<timestamp>/`
  with a manifest, so the bundle can be re-imported. A failure rolls back the moved
  directories.
- **Retention:** selects only stopped/errored sessions older than the cutoff, skips
  empty profiles, and archives (default) or deletes with explicit confirmation.
- **Filesystem resilience:** transient `EBUSY`/`EPERM`/`EACCES` errors are retried with
  a bounded backoff; `rmSync` uses bounded retries; a persistently locked file produces
  an actionable error instead of a raw `EBUSY`.

### 4.2 SessionManager integration

**File:** `src/core/session-manager/sessionManager.js`

- Creates a `ProfileManager` from the existing profile roots and an archive root
  (injectable for tests).
- New methods: `inspectSessionProfile`, `getProfileStorageSummary`,
  `exportSessionProfile` (transition-guarded), `importSessionProfile`,
  `previewProfileRetention`, `applyProfileRetention` (per-session transition guard,
  re-checks activity under the guard, keeps metadata).
- `deleteSession()` accepts `{ archiveProfile: true }`; archive wins over permanent
  purge, is performed before metadata deletion, and is reported as `archivedDirs`.
  Existing purge guards are unchanged.

### 4.3 IPC, bridge and UI

- Allow-listed channels: `profiles:inspect`, `profiles:summary`, `profiles:export`,
  `profiles:import`, `profiles:retentionPreview`, `profiles:retentionApply`, each with
  sender validation and payload validation (`1..3650` days, `archive|delete`,
  explicit `confirm`).
- Export/import use native directory pickers when no path is supplied.
- `useProfileManager` hook and Sessions page additions:
  - per-card **Profile** inspector with external/embedded path, size, files,
    timestamp and lock state, plus **Export bundle** and **Refresh**;
  - **Archive & delete metadata** option in the delete confirmation;
  - a **Profile Storage** section with totals, **Import profile bundle**,
    retention age, preview list, **Archive** and confirmed **Delete permanently**,
    and the archive list.

---

## 5. Real-runtime finding: embedded profile file lock

The E2E initially exported a stopped embedded profile and failed with `EBUSY` on
`Network/Cookies`. Retrying and a read/write fallback both failed: Electron keeps the
embedded `Session` cached (and its files open) for the lifetime of the application, so
the lock does not clear when the embedded browser is stopped or closed.

Resolution:

- the round-trip E2E uses an external Playwright session instead, whose Chromium process
  exits on stop and releases its profile (verified: 13 MB / 157 files exported, imported
  session still logged in as the original account);
- archive-before-purge is verified on the same external profile;
- the UI and error message state the limitation honestly: embedded profile export,
  archive, purge and retention may need an application restart before the files are
  released.

This is a platform/Electron limitation, not a bug in the new code. It is recorded for
CF-14 (backup) and CF-18.

---

## 6. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/profile-manager/profileManager.js` | Source (new) | Inspect, export/import, archive, retention |
| `src/core/session-manager/sessionManager.js` | Source | Profile methods, archive delete option, purge retry |
| `src/main/ipc/index.js` | Main | Profile channels, validation, directory pickers |
| `src/preload/index.cjs` | Bridge | Profile methods and channels |
| `src/renderer/services/api.js` | Bridge | Profile methods; fixed dropped `options` |
| `src/renderer/hooks/useProfileManager.js` | UI (new) | Profile actions and state |
| `src/renderer/pages/SessionsPage.jsx` + `.module.css` | UI | Inspector, archive option, storage maintenance |
| `src/shared/constants/ipcChannels.json` | Config | Six profile channels |
| `tests/unit/profileManager.test.js` | Test (new) | 10 tests: inspect, locks, export/import, archive, retention, symlinks, retry |
| `tests/unit/profilePurge.test.js` | Test | Archive, round trip, export guard, retention |
| `tests/unit/rendererApiBridge.test.js` | Test (new) | Argument forwarding regression |
| `tests/integration/storageLifecycle.test.js` | Test | `archivedDirs` in the delete result |
| `tests/e2e/embedded/main.js` | Test | E2E-21 round trip, E2E-22 archive |

No schema change was required. No secret-handling code was touched.

---

## 7. Testing evidence

### 7.1 Developer testing

- `profileManager` (10), `profilePurge` (9), `rendererApiBridge` (4) passed.
- E2E was run repeatedly while fixing the real profile lock (failures retained as evidence
  of the limitation; final run green).

### 7.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **40 files / 175 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **23 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 7.3 Real browser testing

- E2E-21: real external Chromium profile exported (13 MB, 157 files), imported as a new
  session, and the imported browser still presented the original account cookie.
- E2E-22: archive-before-purge moved the profile into a manifest-bearing archive and the
  session metadata was removed.
- The embedded lock behaviour was observed directly in the real Electron runtime.

---

## 8. Remaining limitations

1. Embedded profile files stay locked until the application exits, so export, archive,
   purge and retention for an embedded profile may require a restart.
2. Import does not carry proxy configuration, secrets, privacy policy or settings.
3. Import/export bundles are directories, not a single compressed archive (no new
   dependency was added).
4. Retention is manual (preview + confirmation); there is no background scheduler.
5. Archives have no automatic restore button; they are re-imported as a new session.
6. Trusted-certificate embedded HTTPS remains BLOCKED; the geolocation callback stays
   pending; capacity above 2 sessions is unmeasured; Windows 11 only; E2E is not in CI.

---

## 9. Documentation and tracking updates

- This report is **DOC-034**, registered in `docs/Document_Register.xlsx` (v2.7; v2.6
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.3**
  with the CF-05 re-run appended; earlier sections are retained.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Security & Audit, Decisions, Release Readiness and Dashboard.

---

## 10. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 11. Next step

Awaiting owner approval of CF-05. The next roadmap package is **CF-06** (Account
Manager) and has not been started.


---

## 12. Independent audit follow-up (11-12-2026)

A read-only independent audit of CF-05 was performed after approval. Regression at audit time:
40 files / 175 tests, ESLint 0.

### 12.1 Verified

- Export/import integrity: manifest and both profile roots, sampled files byte-identical, source
  untouched, real imported browser retained its cookie.
- Import path safety: fixed bundle subpaths (no manifest-controlled paths), rollback on failure,
  pre-existing non-empty directories never deleted.
- Archive recovery: archive can be re-imported; metadata deletion after archive.
- Retention: only old stopped sessions, running excluded, confirmation enforced twice, per-session
  transition guard.
- IPC: sender validation on all six channels; days/mode/confirm validated; no file contents cross
  to the renderer.

### 12.2 Findings

| Severity | Finding | Disposition |
|---|---|---|
| HIGH (data safety, rare path) | On a partial archive failure, if moving the archived directory back also failed, the archive directory was deleted - the only remaining copy was lost | **Fixed**: the archive is kept and its path is reported |
| LOW | A stale `.ak-session.lock` was copied into export bundles | Open (CF-14/CF-18) |
| LOW | A manifest-only bundle imports silently as an empty session | Open (CF-14/CF-18) |
| LOW | Archive/purge/retention surface raw `EBUSY` instead of the export-style explanation | Open (CF-14/CF-18) |
| LOW | Missing tests: retention delete mode, lock-file exclusion, empty bundle, archive rollback, IPC payload rejection | Partially addressed (archive rollback test added) |

### 12.3 Fix

`archiveProfile()` now tracks rollback failures. When every moved directory is restored it removes
the empty archive directory as before; when any restore fails it keeps the archive and throws
`"... Rollback was incomplete; profile data was kept at <archiveDir>."` A fault-injection test
covers the case.

After the fix: 40 files / 176 tests passed, ESLint 0. No source or documentation was modified during
the audit itself.
