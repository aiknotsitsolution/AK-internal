# AK Internal — CF-12 Implementation and Testing Report

**Document ID:** DOC-041
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-12
**Scope:** Logs & Diagnostics only. No unrelated features. No schema change.

---

## 1. Summary

CF-12 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-12 | Bounded log reader with parsing | Implemented + 9 unit tests |
| CF-12 | Level / date / text / file / limit filters | Implemented + tested |
| CF-12 | Path guards and large-file tail reading | Implemented + tested |
| CF-12 | Sanitized JSON export | Implemented + tested |
| CF-12 | Retention prune and clear | Implemented + tested |
| CF-12 | Sanitized diagnostic bundle (manifest + summary + logs) | Implemented + E2E |
| CF-12 | Six IPC channels and Logs & Diagnostics page | Implemented; UI not automated |

Verification gate: **ESLint clean**, **52 test files / 259 tests pass** (was 51 / 250),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**32 PASS / 0 FAIL / 1 BLOCKED** (was 31 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-11)

DOC-030 acceptance criteria:

> Viewer with level/date/search; export bundle sanitized; retention and clear work;
> no secrets in export.

| Criterion | Implementation |
|---|---|
| Viewer with level/date/search | Logs page with level, from/to date, text, file and limit filters |
| Export bundle sanitized | `exportLogs` re-redacts every entry; `buildDiagnosticBundle` re-redacts every log line |
| Retention and clear | `pruneLogs` (14 days / 50 MB defaults) and confirmed `clearLogs` |
| No secrets in export | Verified in unit tests and E2E-30 (proxy password absent from the bundle) |

---

## 3. Implementation

### 3.1 LogService

**File:** `src/core/logging/logService.js` (no Electron dependency)

- **Path guards:** only `ak-internal-YYYY-MM-DD.log` is accepted; `path.basename` plus a
  directory check prevents traversal. Symlinked or non-regular files are ignored/rejected.
- **Bounded reads:** at most 5 MB per file (the newest tail is read for larger files and the
  first partial line dropped), at most 5000 entries.
- **Filtering:** level, case-insensitive text search (200-char limit), ISO since/until,
  file selection and limit. Newest first with a sequence tiebreaker for identical
  timestamps.
- **Export:** JSON with format/version/filters and re-redacted entries; target must be a
  `.json` file outside the managed log directory.
- **Retention:** age-based prune plus a total-size cap; unmanaged files are never touched.
- **Clear:** removes only managed log files.
- **Diagnostic bundle:** a unique directory containing `manifest.json`
  (format/version/appInfo/file stats), `summary.json` (redacted) and sanitized copies of up
  to 20 recent log files. Database and browser profiles are explicitly not included.

### 3.2 Runtime, IPC and UI

- `src/main/index.js` creates the service with the real logs directory.
- Six validated channels: `logs:listFiles`, `logs:read`, `logs:export`, `logs:bundle`,
  `logs:prune`, `logs:clear`. Export and bundle use native dialogs; the renderer never
  supplies a path. Options are whitelisted and validated.
- `useLogs` hook and a new **Logs & Diagnostics** route: filters, entry list, export,
  bundle, prune and confirmed clear.

---

## 4. Security properties

- Every log line is redacted when written and redacted again when read/exported/bundled.
- File names are allow-listed and paths are checked, so a renderer cannot read arbitrary files.
- Reads are bounded in bytes and entries; large files cannot exhaust memory.
- The bundle contains no database, profile or credential data.
- Export/bundle targets are chosen by native dialogs, not by renderer-supplied paths.

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/logging/logService.js` | Source (new) | Reader, filters, export, retention, bundle |
| `src/main/index.js` | Main | Wire the service |
| `src/main/ipc/index.js` | Main | Six log channels + validation |
| `src/preload/index.cjs` | Bridge | Log methods/channels |
| `src/renderer/services/api.js` | Bridge | Log wrappers |
| `src/renderer/hooks/useLogs.js` | UI (new) | Filters and actions |
| `src/renderer/pages/LogsPage.jsx` + `.module.css` | UI (new) | Logs & Diagnostics page |
| `src/renderer/app/routes.jsx` | UI | Logs route |
| `src/shared/constants/ipcChannels.json` | Config | Six log channels |
| `tests/unit/logService.test.js` | Test (new) | 9 tests |
| `tests/e2e/embedded/main.js` | Test | E2E-30 real logs + bundle scan |

---

## 6. Testing evidence

### 6.1 Developer testing

- `logService` (9) passes.
- One defect was found and fixed during this work: entries with identical timestamps were
  not ordered newest-first; a sequence tiebreaker fixed it.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **52 files / 259 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **32 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 6.3 Real runtime testing

E2E-30 read the real log directory produced during the harness run, filtered entries by
level, built a diagnostic bundle and scanned every bundle file: the manifest format was
valid and the test proxy password was absent.

---

## 7. Remaining limitations

1. The Logs UI is not covered by an automated renderer test (CF-16).
2. Retention values are fixed defaults; the Settings UI is CF-13.
3. The bundle is a directory (no zip dependency), not a single compressed file.
4. The log list has no live tailing; refresh is manual/filter-driven.
5. Only daily logger files are managed; other files in the directory are ignored.
6. Bundle contents are limited to logs, app info and a small summary - no database or crash dumps.
7. Trusted-certificate HTTPS remains BLOCKED; the geolocation callback stays pending;
   capacity above 2 sessions is unmeasured; Windows 11 only.

---

## 8. Documentation and tracking updates

- This report is **DOC-041**, registered in `docs/Document_Register.xlsx` (v2.14; v2.13
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.10**.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Decisions, Release Readiness and Dashboard.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 10. Next step

Awaiting owner approval of CF-12. The next roadmap package is **CF-13** (Settings
completion) and has not been started.
