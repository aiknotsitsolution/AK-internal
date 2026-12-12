# AK Internal — CF-08 Implementation and Testing Report

**Document ID:** DOC-037
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-08
**Scope:** Task Manager only (task/step model, validation, save/duplicate/delete, run history, UI,
IPC, persistence). No execution engine. No unrelated features.

---

## 1. Summary

CF-08 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-08 | Schema v6: `tasks`, `task_steps`, `task_runs` | Implemented + migration tested |
| CF-08 | Task repository with ordered steps and run history | Implemented + tested |
| CF-08 | Fixed step catalog and strict validation (no arbitrary JS) | Implemented + tested |
| CF-08 | TaskManager CRUD, validate, duplicate, delete (history preserved) | Implemented + tested |
| CF-08 | Run recording and history reads (execution is CF-09) | Implemented + tested |
| CF-08 | Nine allow-listed IPC channels + bridge | Implemented + parity test |
| CF-08 | Automation Tasks page: list/search, step editor, validation, history | Implemented; UI not automated |

Verification gate: **ESLint clean**, **46 test files / 215 tests pass** (was 44 / 200),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**27 PASS / 0 FAIL / 1 BLOCKED** (was 26 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-07)

DOC-030 acceptance criteria:

> Ordered steps validated; save/duplicate/delete; run history with status/duration/error/
> screenshot; no arbitrary code execution in v1.

| Criterion | Implementation |
|---|---|
| Ordered steps validated | Steps stored with a 0-based `position`; `validateTaskInput` checks order, type and per-field rules |
| Save/duplicate/delete | `TaskManager.createTask/updateTask/duplicateTask/deleteTask` |
| Run history with status/duration/error/result | `task_runs` stores status, started/finished, duration, redacted error and a JSON result (screenshot path can live in `result`) |
| No arbitrary code | Fixed catalog, unknown types rejected, unknown config fields rejected, no `evaluate` step |
| UI | Automation Tasks page with list/search, editor, validation and history |

---

## 3. Implementation

### 3.1 Storage (schema v6)

**Files:** `src/core/storage/schema.js`, `src/core/storage/repositories/taskRepository.js`,
`src/core/storage/index.js`

- Migration `006_task_manager` creates:
  - `tasks` (`task_id` unique, name, description, timestamps)
  - `task_steps` (`step_id` unique, task_id, position, step_type, config_json, timestamps)
  - `task_runs` (`run_id` unique, task_id, task_name snapshot, session_id, account_id,
    status, started/finished, duration, error, result_json, created)
  - indexes on task/step/run lookups.
- `deleteTask` removes the task and its steps in one transaction and **keeps run history**.
- `replaceSteps` is transactional, so a failed update cannot leave half a step list.
- Config and result JSON are parsed defensively.

### 3.2 Shared task model

**File:** `src/shared/validation/task.js`

- Eight step types in one catalog used by both the validator and the editor:
  `navigate`, `click`, `fill`, `wait`, `waitForSelector`, `extractText`, `assertText`,
  `screenshot`.
- Limits: 50 steps, name 80, description 1000, selector 500, URL 2048, value 5000,
  wait <= 300 s, timeout <= 120 s.
- `navigate` accepts only http(s) URLs (no `file:`, `javascript:`, `chrome:`).
- Each step's config is allow-listed per type; extra keys are rejected.
- Validation errors name the failing step (`Step 3: ...`).
- Run statuses are a closed set (`queued`, `running`, `completed`, `failed`, `cancelled`).

### 3.3 TaskManager

**File:** `src/core/task-manager/taskManager.js`

- `listTasks`, `getTask` (with ordered steps), `createTask`, `updateTask`,
  `deleteTask`, `duplicateTask`, `validateTask`, `recordRun`, `listRuns`, `getRun`.
- Existing step IDs are preserved on update when valid, otherwise regenerated.
- `recordRun` computes duration from timestamps when not supplied and redacts errors.
- The manager never executes a step.

### 3.4 IPC, bridge and UI

- Nine allow-listed channels: `tasks:list`, `tasks:get`, `tasks:create`, `tasks:update`,
  `tasks:delete`, `tasks:duplicate`, `tasks:validate`, `tasks:runs`, `tasks:changed`.
  Every handler validates the sender, task ID (`task_...`) and payloads.
- `useTasks` hook and a new **Automation Tasks** route: search, task cards with
  Edit/Duplicate/Validate/History/Delete, a step editor driven by the catalog
  (add, reorder, remove, per-field inputs), validation results and a run-history table.
- The page deliberately has no Run button; a note states that execution arrives with
  CF-09.

---

## 4. Security properties

- No arbitrary code: only the fixed catalog is accepted; config fields are allow-listed.
- Navigation steps are restricted to http(s).
- Task IDs and step IDs are validated before reaching the repository.
- Run errors are redacted; tasks and runs contain no proxy or account secrets.
- Run history is preserved after task deletion for audit.

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/storage/schema.js` | Source | Schema v6 migration |
| `src/core/storage/repositories/taskRepository.js` | Source (new) | Tasks, steps, runs |
| `src/core/storage/index.js` | Source | Expose the task repository |
| `src/shared/validation/task.js` | Source (new) | Step catalog and validation |
| `src/core/task-manager/taskManager.js` | Source (new) | Task service and run history |
| `src/main/index.js` | Main | Wire TaskManager |
| `src/main/ipc/index.js` | Main | Nine task channels + validation |
| `src/preload/index.cjs` | Bridge | Task methods/channels |
| `src/renderer/services/api.js` | Bridge | Task wrappers |
| `src/renderer/hooks/useTasks.js` | UI (new) | Task state and actions |
| `src/renderer/pages/TasksPage.jsx` + `.module.css` | UI (new) | Tasks page |
| `src/renderer/app/routes.jsx` | UI | Automation Tasks route |
| `src/shared/constants/ipcChannels.json` | Config | Nine task channels |
| `tests/unit/taskValidation.test.js` | Test (new) | 8 validation tests |
| `tests/integration/tasksLifecycle.test.js` | Test (new) | 8 repository/manager/restart tests |
| `tests/unit/proxyIpcAndMigration.test.js` | Test | Schema assertion now tracks the latest migration |
| `tests/e2e/embedded/main.js` | Test | E2E-25 task CRUD/validation/history |

---

## 6. Testing evidence

### 6.1 Developer testing

- Task validation (8) and task lifecycle integration (8) pass.
- Schema v6 applied and upgraded in the storage tests.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **46 files / 215 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **27 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 6.3 Real runtime testing

E2E-25 in the real Electron runtime with SQLite v6: a three-step task was created and
validated, duplicated as an independent copy, a completed run was recorded with a computed
2 s duration, the copy was deleted, the run history remained, and a step with the unknown
type `evaluate` was rejected.

---

## 7. Remaining limitations

1. Task execution, stop control and screenshots are CF-09, so run history stays empty until
   then; screenshot paths are only possible in the run `result` JSON.
2. The Tasks UI is not covered by an automated renderer test (no UI test framework yet;
   planned CF-16).
3. No per-step run-detail table yet; the run result is a single JSON document.
4. No task scheduling or queueing (CF-10).
5. Variable substitution between steps is defined by the schema (`extractText` variable) but
   executed in CF-09.
6. Trusted-certificate HTTPS remains BLOCKED; the geolocation callback stays pending;
   capacity above 2 sessions is unmeasured; Windows 11 only.

---

## 8. Documentation and tracking updates

- This report is **DOC-037**, registered in `docs/Document_Register.xlsx` (v2.10; v2.9
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.6** with
  the CF-08 re-run; earlier sections are retained.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Decisions, Release Readiness and Dashboard.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 10. Next step

Awaiting owner approval of CF-08. The next roadmap package is **CF-09** (Automation
Engine) and has not been started.
