# AK Internal — CF-10 Implementation and Testing Report

**Document ID:** DOC-039
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-10
**Scope:** Task Queue & Scheduler only. No unrelated features.

---

## 1. Summary

CF-10 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-10 | Schema v7: `task_queue`, `schedules` | Implemented + migration tested |
| CF-10 | Persistent queue state machine (FIFO/priority, attempts, backoff) | Implemented + tested |
| CF-10 | Pause / resume / cancel (cancels the engine run too) | Implemented + tested |
| CF-10 | Restart recovery for interrupted items | Implemented + tested |
| CF-10 | One-off / interval / cron schedules with missed-run policy | Implemented + tested with a fake clock |
| CF-10 | Queue runner draining through the Automation Engine | Implemented + E2E |
| CF-10 | IPC (9 channels) and Queue & Schedules UI | Implemented; UI not automated |

Verification gate: **ESLint clean**, **49 test files / 240 tests pass** (was 47 / 224),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**30 PASS / 0 FAIL / 1 BLOCKED** (was 29 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-09)

DOC-030 acceptance criteria:

> Queue survives restart; FIFO/priority; max concurrency; retries/backoff;
> one-off/interval/cron; pause/resume/cancel; missed runs documented.

| Criterion | Implementation |
|---|---|
| Queue survives restart | SQLite rows; interrupted `running` items are re-queued or failed on startup |
| FIFO/priority | `ORDER BY priority DESC, created_at ASC` |
| Max concurrency | `QueueRunner.maxConcurrency` (1 by default on this host) |
| Retries/backoff | attempts counted at dequeue; exponential backoff up to 5 minutes while attempts remain |
| One-off/interval/cron | Validated schedule kinds; 5-field Vixie-style cron parser |
| Pause/resume/cancel | Per-item states; cancelling a running item also cancels the engine run |
| Missed runs documented | One catch-up run per schedule, then advance to the next future occurrence; no backlog flood |

---

## 3. Implementation

### 3.1 Storage (schema v7)

**Files:** `src/core/storage/schema.js`,
`src/core/storage/repositories/taskQueueRepository.js`, `src/core/storage/index.js`

- `task_queue` holds status (`queued`, `running`, `completed`, `failed`, `cancelled`,
  `paused`), priority, attempts/max, source, schedule link, run ID, next run and errors.
- `schedules` holds kind (`once`, `interval`, `cron`), expression/time, enabled flag,
  last run and next run.
- Indexes support ready-item selection and due-schedule lookup.
- `task_run_events` from the DOC-030 schema sketch was **not** added: step results already
  live in `task_runs.result_json`. It is deferred to CF-11/CF-16 if per-step events are
  needed.

### 3.2 Queue state machine

**File:** `src/core/task-queue/taskQueue.js`

- `enqueue` validates task/session IDs, priority (-100..100) and max attempts (1..10).
- `dequeueNext` claims the highest-priority ready item and increments attempts.
- `complete`, `fail` (retry with backoff or terminal failure), `cancel`, `pause`, `resume`.
- `recoverOnStartup` re-queues interrupted runs when attempts remain, otherwise fails them
  with "Interrupted by application exit.".

### 3.3 Scheduler

**Files:** `src/core/task-queue/taskScheduler.js`, `src/shared/utils/cron.js`

- Cron parser supports `*`, lists, ranges and steps, numeric fields, Sunday as 0 or 7, and
  the Vixie day-of-month/day-of-week OR rule; local time.
- `computeNextRun` handles one-off, interval (advance to the future) and cron.
- `tick` enqueues one run per due schedule (coalescing if a previous run is still pending),
  then advances and disables finished one-off schedules.
- The UI validates expressions before saving; the service re-validates.

### 3.4 Queue runner

**File:** `src/core/task-queue/queueRunner.js`

- One tick: scheduler pass, then claim items while concurrency slots are free.
- For each item: require a running session, start the Automation Engine, wait for the final
  run status, then mark the queue item completed / cancelled / failed (retryable).
- Re-entrant ticks are ignored.
- `cancel` also cancels the active engine run.

### 3.5 Runtime wiring

**File:** `src/main/index.js`

- Queue, scheduler and runner are constructed after the engine; interrupted items are
  recovered before the first tick; the runner ticks every 5 s and the interval is cleared
  on `before-quit`.
- `AutomationEngine.waitForRun(runId)` returns the final run status without polling.

### 3.6 IPC and UI

- Nine allow-listed channels: `tasks:queueState`, `tasks:queueEnqueue`,
  `tasks:queueCancel`, `tasks:queuePause`, `tasks:queueResume`, `tasks:scheduleCreate`,
  `tasks:scheduleEnable`, `tasks:scheduleDelete`. Sender, task/session/queue/schedule IDs
  and payloads are validated.
- `useTaskQueue` polls state every 4 s; `TaskQueuePanel` on the Automation Tasks page shows
  the queue with status/attempts/next run/error and pause/resume/cancel, a schedule form
  (once/interval/cron), an enable toggle and delete, and an "Add to queue" control.

---

## 4. Security properties

- No arbitrary code: queued tasks are still validated against the fixed step catalog.
- Only a running session can execute; the adapter path is the existing engine one.
- Queue/schedule IDs and payloads are validated at IPC; cron expressions are bounded.
- Errors are redacted before storage; no credentials are involved.
- Interrupted items never remain silently `running` after a restart.

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/storage/schema.js` | Source | Schema v7 migration |
| `src/core/storage/repositories/taskQueueRepository.js` | Source (new) | Queue + schedule persistence |
| `src/core/storage/index.js` | Source | Expose repositories |
| `src/shared/utils/cron.js` | Source (new) | Cron parse/next occurrence |
| `src/shared/validation/queue.js` | Source (new) | Queue/schedule validation |
| `src/core/task-queue/taskQueue.js` | Source (new) | Queue state machine |
| `src/core/task-queue/taskScheduler.js` | Source (new) | Schedules and tick |
| `src/core/task-queue/queueRunner.js` | Source (new) | Drains the queue through the engine |
| `src/core/automation-engine/automationEngine.js` | Source | `waitForRun` |
| `src/main/index.js` | Main | Wire queue runner + interval + recovery |
| `src/main/ipc/index.js` | Main | Nine queue channels + validation |
| `src/preload/index.cjs` | Bridge | Queue methods/channels |
| `src/renderer/services/api.js` | Bridge | Queue wrappers |
| `src/renderer/hooks/useTaskQueue.js` | UI (new) | Queue state/actions |
| `src/renderer/components/TaskQueuePanel.jsx` + `.module.css` | UI (new) | Queue/schedules panel |
| `src/renderer/pages/TasksPage.jsx` | UI | Renders the queue panel |
| `src/shared/constants/ipcChannels.json` | Config | Nine queue channels |
| `tests/unit/taskQueueScheduler.test.js` | Test (new) | 12 tests (cron, queue, scheduler, runner) |
| `tests/integration/queueLifecycle.test.js` | Test (new) | 4 tests (schema v7, restart recovery, schedule persistence, runner) |
| `tests/integration/tasksLifecycle.test.js` | Test | Schema assertion now version-tolerant |
| `tests/e2e/embedded/main.js` | Test | E2E-28 queue/schedule/cancel |

---

## 6. Testing evidence

### 6.1 Developer testing

- `taskQueueScheduler` (12) and `queueLifecycle` (4) pass.
- One defect was found and fixed during this work: the cron day-of-week spec rejected Sunday as 7 before the normalization step.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **49 files / 240 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **30 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 6.3 Real runtime testing

E2E-28 in the real Electron runtime: a task was enqueued and completed by the runner; a due
interval schedule was forced and enqueued exactly one item that also completed; a queued
item was cancelled successfully. All against SQLite v7 and the live engine.

---

## 7. Remaining limitations

1. The Queue & Schedules UI is not covered by an automated renderer test (CF-16).
2. Concurrency is fixed at 1 in the main process; the runner supports more but the host is
   not benchmarked for it.
3. `task_run_events` is not implemented; per-step data stays in `task_runs.result_json`.
4. No global queue pause; pause/resume is per item.
5. Cron is numeric/local-time only (no names or timezone field); DST follows local time.
6. A scheduled run against a stopped session fails without retry, by design.
7. Trusted-certificate HTTPS remains BLOCKED; the geolocation callback stays pending;
   capacity above 2 sessions is unmeasured; Windows 11 only.

---

## 8. Documentation and tracking updates

- This report is **DOC-039**, registered in `docs/Document_Register.xlsx` (v2.12; v2.11
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.8**.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Decisions, Release Readiness and Dashboard.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 10. Next step

Awaiting owner approval of CF-10. The next roadmap package is **CF-11** (Monitoring &
Resource) and has not been started.
