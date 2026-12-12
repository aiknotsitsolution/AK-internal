# AK Internal — CF-13 Implementation and Testing Report

**Document ID:** DOC-042
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-13
**Scope:** Settings completion only. No unrelated features. No schema change.

---

## 1. Summary

CF-13 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-13 | 11 new validated settings (automation, monitoring, logs, backup) | Implemented + tested |
| CF-13 | Reset every setting to defaults (live guardrails updated) | Implemented + tested |
| CF-13 | Read-only runtime data locations over IPC | Implemented + E2E |
| CF-13 | Settings UI sections, reset button and data-locations panel | Implemented; UI not automated |
| CF-13 | New settings wired into the engine, monitoring and logs at startup | Implemented |

Verification gate: **ESLint clean**, **54 test files / 267 tests pass** (was 52 / 259),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**33 PASS / 0 FAIL / 1 BLOCKED** (was 32 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-12)

DOC-030 acceptance criteria:

> All new settings validated and persisted; reset to defaults; data locations
> displayed read-only.

| Criterion | Implementation |
|---|---|
| New settings validated | One spec table drives validation and the UI; ranges enforced for every key |
| Persisted | Existing `settings` key/value repository; restart test |
| Reset to defaults | `settings:reset` -> repository reset -> live SessionManager guardrails |
| Data locations read-only | `app:paths` returns nine absolute runtime paths; the UI renders them as text |

---

## 3. Implementation

### 3.1 Settings schema

**File:** `src/shared/validation/settings.js`

New keys (all with defaults and integer ranges):

| Key | Default | Range |
|---|---|---|
| `automationStepTimeoutMs` | 30000 | 5000-300000 |
| `monitoringSampleIntervalMs` | 5000 | 2000-60000 |
| `monitoringRetentionDays` | 7 | 1-30 |
| `monitoringMaxRowsPerSession` | 2000 | 100-20000 |
| `monitoringAppMemoryMb` | 4096 | 512-32768 |
| `monitoringSessionMemoryMb` | 1024 | 256-16384 |
| `monitoringCpuPercent` | 80 | 10-100 |
| `logRetentionDays` | 14 | 1-90 |
| `logMaxTotalMb` | 50 | 5-1024 |
| `backupRetentionCount` | 5 | 1-50 |
| `backupIncludeProfiles` | false | boolean |

`NUMERIC_SETTING_SPECS` is the single source of truth for validation, defaults and the
renderer form, so the two cannot drift. Unknown keys are still rejected.

### 3.2 Persistence and reset

**Files:** `src/core/storage/repositories/settingsRepository.js`,
`src/core/session-manager/sessionManager.js`

- `settingsRepository.reset()` deletes all rows in a transaction; `getAll()` then returns
  the defaults.
- `SessionManager.resetSettings()` resets and applies live guardrails
  (`maxConcurrentSessions`, `defaultHeadless`) through the shared `_applyLiveSettings`, the
  same path used by `updateSettings`.
- `settings:reset` is registered with sender validation.

### 3.3 Runtime consumers

**File:** `src/main/index.js`

- The automation engine step timeout, monitoring interval/retention/thresholds and log
  retention/size cap are read at startup from the persisted settings.
- Screenshot and profile-archive roots now come from `paths.js`.
- Values that are captured at startup take effect after a restart; the UI hint says so.

### 3.4 Data locations

**Files:** `src/main/app/paths.js`, `src/main/ipc/index.js`

- Added `screenshotsDir()` and `profileArchivesDir()` beside the existing providers.
- `app:paths` returns data root, database, logs, profiles, embedded profiles, secrets,
  backups, screenshots, profile archives and the legacy sessions file - all read-only.

### 3.5 UI

**File:** `src/renderer/pages/SettingsPage.jsx`

- New sections for Automation, Monitoring, Logs and Backup (reserved), generated from the
  spec table.
- **Reset to defaults** with confirmation.
- **Data Locations (read-only)** list.
- Boolean backup-profile checkbox reserved for CF-14.

---

## 4. Security properties

- Every setting is validated against an explicit type and range; unknown keys are rejected.
- Data locations are read-only text and cannot be changed from the renderer.
- Reset requires a sender-validated IPC call and a UI confirmation.
- No secrets are stored in settings; the backup flags contain no credentials.

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/shared/validation/settings.js` | Source | New defaults, specs and validation |
| `src/core/storage/repositories/settingsRepository.js` | Source | `reset()` |
| `src/core/session-manager/sessionManager.js` | Source | `resetSettings` + shared live apply |
| `src/main/app/paths.js` | Main | Screenshot and archive providers |
| `src/main/index.js` | Main | Consume the new settings |
| `src/main/ipc/index.js` | Main | `settings:reset`, `app:paths` |
| `src/preload/index.cjs` | Bridge | New methods/channels |
| `src/renderer/services/api.js` | Bridge | Settings/reset/locations wrappers |
| `src/renderer/hooks/useSettings.js` | UI | Locations state + reset action |
| `src/renderer/pages/SettingsPage.jsx` + `.module.css` | UI | New sections and panel |
| `src/shared/constants/ipcChannels.json` | Config | Two channels |
| `tests/unit/settingsValidation.test.js` | Test (new) | 5 tests |
| `tests/integration/settingsLifecycle.test.js` | Test (new) | 3 tests |
| `tests/e2e/embedded/main.js` | Test | E2E-31 settings/reset/locations |

---

## 6. Testing evidence

### 6.1 Developer testing

- Settings validation (5), settings lifecycle (3) and the existing storage repository tests pass.
- Two unused imports found by ESLint after the refactor were removed.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **54 files / 267 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **33 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 6.3 Real runtime testing

E2E-31 updated new settings, verified an out-of-range value was rejected with the field
message, reset to defaults and resolved all nine runtime path providers - every path was
absolute and inside the Electron user-data root.

---

## 7. Remaining limitations

1. The Settings UI is not covered by an automated renderer test (CF-16).
2. Settings consumed at startup (monitoring interval/retention/thresholds, log retention,
   automation timeout) apply after an application restart; the UI states this.
3. Backup settings are validated and persisted but have no effect until CF-14.
4. Data locations are read-only by design; there is no relocation feature.
5. A transient Windows `EPERM` can delay profile archive renames while a scanner holds the
   directory; the operation retries for 5 s and fails safely without deleting metadata.
6. Trusted-certificate HTTPS remains BLOCKED; the geolocation callback stays pending;
   capacity above 2 sessions is unmeasured; Windows 11 only.

---

## 8. Documentation and tracking updates

- This report is **DOC-042**, registered in `docs/Document_Register.xlsx` (v2.15; v2.14
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.11**.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Decisions, Release Readiness and Dashboard.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 10. Next step

Awaiting owner approval of CF-13. The next roadmap package is **CF-14** (Backup &
Recovery) and has not been started.
