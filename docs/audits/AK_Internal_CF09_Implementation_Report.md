# AK Internal — CF-09 Implementation and Testing Report

**Document ID:** DOC-038
**Version:** v1.0
**Date:** 11-12-2026
**Project**: `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-09
**Scope:** Automation Engine only (step executor for external + embedded, stop/timeout/screenshot,
error capture, variable substitution). No unrelated features.

---

## 1. Summary

CF-09 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-09 | Automation engine with ordered step execution | Implemented + 9 unit tests |
| CF-09 | External Playwright adapter | Implemented + E2E |
| CF-09 | Embedded WebContents adapter (fixed templates) | Implemented + E2E |
| CF-09 | Cancellation within 2 s | Implemented + E2E (8 ms measured) |
| CF-09 | Per-step timeout and error capture with step number | Implemented + tested |
| CF-09 | Variable substitution and extractText | Implemented + tested |
| CF-09 | Screenshot capture to disk with path in history | Implemented + E2E both engines |
| CF-09 | Run start/finish lifecycle and active-run reporting | Implemented + tested |
| CF-09 | IPC (run, cancel, active runs, run-changed) and Tasks UI run controls | Implemented; UI not automated |

Verification gate: **ESLint clean**, **47 test files / 224 tests pass** (was 46 / 215),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**29 PASS / 0 FAIL / 1 BLOCKED** (was 27 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-08)

DOC-030 acceptance criteria:

> Runs steps on external and embedded; stop cancels within 2 s; timeout and error
> capture; honors proxy/privacy; E2E passes.

| Criterion | Implementation |
|---|---|
| Runs on external and embedded | Injected adapters: Playwright page and active embedded tab WebContents |
| Stop cancels within 2 s | `cancelRun` rejects the in-flight race immediately; E2E measured 8 ms |
| Timeout | Per-step timeout (30 s default) raced with the operation |
| Error capture | Run finishes `failed` with `Step N (type): message`, redacted |
| Honors proxy/privacy | Uses the session's existing browser runtime; no new network path |
| E2E passes | E2E-26 both engines, E2E-27 cancellation |

---

## 3. Implementation

### 3.1 Automation engine

**File:** `src/core/automation-engine/automationEngine.js` (no Electron dependency)

- Executes steps sequentially through an injected adapter.
- One run per session at a time (`_runIdBySession`).
- `runTask` validates the stored task, resolves the adapter, starts a run in history
  and returns immediately; the run continues in the background.
- Cancellation: `cancelRun(runId)` marks the run, rejects the current cancel waiters and
  reports `cancelling`; the run finishes as `cancelled`. The in-flight engine call is
  abandoned (see limitations).
- Timeouts: `_withTimeout` around every step; the wait step is bounded by its own
  duration.
- Variable substitution: `${name}` in string config values, shared across steps;
  `extractText` writes into the map; an unknown name fails the step instead of sending a
  literal placeholder.
- Screenshots: adapter returns a PNG buffer; the engine writes it under
  `screenshotDir/<runId>/NN-name.png` (0600) and records the path in the run result.
- Run result JSON contains step results, final variables and screenshot paths.

### 3.2 Adapters

- `src/core/automation-engine/adapters/playwrightAdapter.js`: `navigate`, `click`,
  `fill`, `waitForSelector`, `textContent`, `screenshot` on a Playwright page.
- `src/main/browser/embeddedAutomationAdapter.js`: the same interface on the active tab's
  `WebContents`. DOM actions use fixed engine-owned templates with a JSON-encoded
  selector; `fill` uses the native value setter plus `input`/`change` events;
  `waitForSelector` polls; `screenshot` uses `capturePage().toPNG()`.

### 3.3 Run lifecycle and accessors

- `TaskManager.startRun` creates a `running` run; `finishRun` writes a terminal status,
  duration and result. `taskRepository.updateRun` persists it.
- `SessionManager.getAutomationTarget(sessionId)` returns the running session's worker
  and mode (main-process only).
- `LocalPlaywrightWorker.getActivePage()` and
  `EmbeddedWebContentsWorker.getActiveWebContents()` provide the automation surface.

### 3.4 IPC and UI

- Four allow-listed channels: `tasks:run`, `tasks:cancelRun`, `tasks:activeRuns`,
  `tasks:runChanged`. Handlers validate the sender, task/run/session IDs and variable
  payloads.
- Tasks page: a "Run on" session selector (running sessions only), a **Run** button per
  task, an active-run list with **Stop**, and automatic history refresh when a run ends.

---

## 4. Security properties

- No arbitrary code: steps still come from the fixed CF-08 catalog; the embedded
  adapter's page scripts are fixed templates with JSON-encoded selectors.
- The engine only targets a session that is running, through its existing browser
  runtime (proxy/privacy policies apply unchanged).
- Variables are primitive values with validated names (max 100).
- Run errors are redacted; screenshots are local files with 0600 permissions.
- A second run on the same session is refused.

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/automation-engine/automationEngine.js` | Source (new) | Step execution, cancellation, timeout, variables, screenshots |
| `src/core/automation-engine/adapters/playwrightAdapter.js` | Source (new) | External adapter |
| `src/main/browser/embeddedAutomationAdapter.js` | Source (new) | Embedded adapter |
| `src/core/task-manager/taskManager.js` | Source | `startRun` / `finishRun` |
| `src/core/storage/repositories/taskRepository.js` | Source | `updateRun` |
| `src/core/session-manager/sessionManager.js` | Source | `getAutomationTarget` |
| `src/core/browser-manager/localPlaywrightWorker.js` | Source | `getActivePage` |
| `src/main/browser/embeddedWebContentsWorker.js` | Source | `getActiveWebContents` |
| `src/main/index.js` | Main | Wire the engine and adapters |
| `src/main/ipc/index.js` | Main | Four run channels + validation |
| `src/preload/index.cjs` | Bridge | Run methods/channels |
| `src/renderer/services/api.js` | Bridge | Run wrappers |
| `src/renderer/hooks/useTasks.js` | UI | Active runs, run/cancel actions |
| `src/renderer/pages/TasksPage.jsx` + `.module.css` | UI | Run target, Run/Stop, active runs, history refresh |
| `src/shared/constants/ipcChannels.json` | Config | Four run channels |
| `tests/unit/automationEngine.test.js` | Test (new) | 9 engine tests |
| `tests/e2e/embedded/main.js` | Test | E2E-26 both engines, E2E-27 cancellation |

---

## 6. Testing evidence

### 6.1 Developer testing

- `automationEngine.test.js` (9): ordered execution, variable substitution, assert
  failure with step number, unresolved variable, cancellation under 2 s, timeout, one run
  per session, screenshot persistence, invalid task/adapter.
- One defect was found and fixed during this work: the run state did not carry the
  resolved adapter.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **47 files / 224 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **29 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 6.3 Real browser testing

- **E2E-26:** the same 7-step task (navigate, fill, click, waitForSelector, assertText,
  extractText, screenshot) completed on both the embedded WebContents engine and the
  external Playwright engine against the controlled local site; both histories are
  `completed`, both extracted `RESULT:AK`, and both recorded a screenshot path.
- **E2E-27:** a 60 s wait step was cancelled in **8 ms**, and the following step never ran.

---

## 7. Remaining limitations

1. Cancellation abandons the in-flight adapter call rather than hard-killing it; the run
   status is immediate, but a hung page operation can continue until its own timeout.
2. One run per session; no queue (CF-10).
3. Variables are supported by the engine and IPC but there is no variable editor in the
   UI yet.
4. The Tasks UI is not covered by an automated renderer test (CF-16).
5. No per-step run-detail table; steps are stored in the run result JSON.
6. Trusted-certificate HTTPS remains BLOCKED; the geolocation callback stays pending;
   capacity above 2 sessions is unmeasured; Windows 11 only.

---

## 8. Documentation and tracking updates

- This report is **DOC-038**, registered in `docs/Document_Register.xlsx` (v2.11; v2.10
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.7** with
  the CF-09 re-run; earlier sections are retained.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Decisions, Release Readiness and Dashboard.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 10. Next step

Awaiting owner approval of CF-09. The next roadmap package is **CF-10** (Task Queue &
Scheduler) and has not been started.
