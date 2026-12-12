# AK Internal — P0 Lifecycle Reliability Remediation Report

**Document ID:** not registered in this pass (register untouched; registration can be done in a separate documentation pass)
**Version:** v1.0
**Date:** 2026-12-10
**Baseline:** branch `master`, HEAD `5629e38`, uncommitted Phase 4 / Multi-Session Privacy work preserved
**Reference audit:** `docs/audits/AK_Internal_Independent_Security_Review.md` (F-01, F-02, F-03)
**Scope:** lifecycle reliability only. No Phase 5 work, no unrelated features.
**Code changes:** 3 source files, 3 new test files, 1 existing test file updated.

---

## 1. Summary

The three P0 findings from the independent review are fixed:

| Finding | Fix | Result |
|---|---|---|
| F-01 close timeout / lock handling | `LocalPlaywrightWorker.close()` now confirms process death before clearing state; `SessionManager.stopSession()` releases the lock only after a confirmed close, otherwise marks the session `error` and keeps the runtime; the profile lock now records the browser PID for crash recovery | Implemented + tested |
| F-02 partial launch cleanup | `SessionManager._executeLaunch()` closes the partially created worker before releasing the lock or network route; if cleanup fails it keeps tracking and records the cleanup error separately | Implemented + tested |
| F-03 transition races | A synchronous per-session transition guard now serializes start / embedded start / stop / delete / rotate, released in `finally` | Implemented + tested |

Verification: ESLint clean, **29 test files / 116 tests pass** (was 26 / 92), production
build succeeds, Electron smoke `ok: true` with Node not exposed.

---

## 2. Preflight

- `git status --porcelain`: 30+ modified tracked files and many untracked files, all
  pre-existing user work. Nothing was staged, committed, reset, cleaned or checked out.
- `git rev-parse --abbrev-ref HEAD` → `master`; `git log -1` → `5629e38`.
- Read the independent review and the source: `SessionManager`,
  `LocalPlaywrightWorker`, `EmbeddedWebContentsWorker`, `ProfileLockManager`.
- Existing lifecycle tests identified: `tests/unit/sessionManager.test.js`,
  `tests/unit/embeddedValidation.test.js`, `tests/unit/sessionRotation.test.js`,
  `tests/integration/browserLifecycle.test.js`.
- Implementation plan prepared before editing (guard first, then lock retention, then
  launch compensation).

---

## 3. F-01 — Reliable browser shutdown

### 3.1 Root cause

`src/core/browser-manager/localPlaywrightWorker.js` `close()` raced `context.close()`
against a 5 s timer, then unconditionally cleared `_running`, `_context` and `_pid` in a
`finally` block, even when the browser had not died. `src/core/session-manager/sessionManager.js`
`stopSession()` also ran its cleanup in a `finally`, so it released the profile lock and wrote
`status = stopped` even when `worker.close()` threw. The result was a session that claimed to
be stopped while its Chromium process could still be exiting, with the profile lock already
released.

Second gap: the lock file stored only the app PID. After an app crash, the old app PID is
dead, so a surviving browser child would be treated as a stale lock and removed on the next
start.

### 3.2 Exact fix

**`src/core/browser-manager/localPlaywrightWorker.js`**

- Added `defaultIsProcessAlive(pid)` (`process.kill(pid, 0)`; `EPERM` means alive) and an
  injectable `isProcessAlive` dependency.
- `close({ force, timeoutMs, confirmTimeoutMs })`:
  - graceful `context.close()` success → clear state and return;
  - graceful failure/timeout → attempt `terminateProcessTree(pid)`, then poll the PID with
    `_waitForTermination(pid, confirmTimeoutMs)`;
  - confirmed dead → clear state and return (logged);
  - not confirmed (including `pid === null`) → keep `_context`, `_pid`, `_running` and
    throw `Failed to close browser cleanly ... termination could not be confirmed`.
- `_clearProcessState()` and `_waitForTermination()` helpers.

**`src/core/session-manager/sessionManager.js`**

- `stopSession()` keeps the worker, mode, lock, proxy route and health monitor when close
  fails, sets `status = error` with the redacted error, and rethrows. A later stop retries the
  close; success then performs the normal cleanup.
- `_prepareLaunch()` refuses a session that still has an active runtime
  (`_activeWorkers` / `_activeLocks`), so an unsafe restart is impossible even when status is
  `error`.

**`src/core/session-manager/profileLock.js`**

- Lock payload now includes `browserPid` (initially `null`) and the handle exposes
  `setBrowserPid(pid)` (`_updateBrowserPid`, best effort, ownership-checked).
- `acquire()` treats the lock as owned if **either** the app PID or the browser PID is alive;
  the error names the browser PID when only it survives.
- `_executeLaunch()` records the browser PID in the lock after a successful launch.

### 3.3 Tests added

`tests/unit/browserCloseReliability.test.js` (10 tests):

- graceful close clears state and never touches the process tree;
- close timeout → terminate → confirmed → closed;
- force termination success;
- force termination failure → rejects and retains `_running`, `_pid`, `_context`;
- PID unavailable → rejects and retains state;
- lock/worker retained after unconfirmed close, restart refused, recovery on retry;
- second stop rejected while the first is in progress;
- lock kept when the app PID is gone but the browser PID is alive;
- lock removed when both PIDs are gone;
- a non-owner handle cannot overwrite the browser PID.

### 3.4 Remaining limitations

- Termination confirmation checks the main browser PID. If `taskkill /T` fails and the
  fallback kills only the parent, children could survive; this is not detected.
- PID reuse can produce a conservative false "still alive", keeping the lock until manual
  intervention or app restart.
- On POSIX, an unreaped zombie can appear alive.
- Embedded `close()` is synchronous view teardown with no PID confirmation; the lock is
  released once the view is closed.
- Recovery after an unconfirmed close is manual (retry stop or restart the app).
- On app quit, `shutdownAll()` uses `Promise.allSettled`, so an unconfirmed close does not
  prevent quitting; the process may outlive the app.

---

## 4. F-02 — Partial launch failure compensation

### 4.1 Root cause

`_executeLaunch()`'s `catch` deleted the worker/mode maps and released the lock without
closing the worker. A worker can throw after its browser context or embedded view already
exists (`LocalPlaywrightWorker.launch()` creates the context before `context.route` and
listener registration).

### 4.2 Exact fix

In `src/core/session-manager/sessionManager.js` `_executeLaunch()`:

1. Unsubscribe the exit listener and run `onCleanup` in a guarded block.
2. Preserve the original launch error (redacted).
3. `await worker.close({ force: true })` before any lock/route release.
4. On cleanup failure: keep `_activeWorkers`, `_activeModes`, `_activeLocks`, set
   `status = error`, keep the original `lastError`, store `lastCleanupError` in memory, log
   both errors, and throw the original error.
5. On cleanup success: delete tracking, release the lock, release the Tor/network runtime
   route, set `error` status and rethrow.

Cleanup is idempotent because a retried `worker.close()` returns immediately once state is
cleared, and lock release tolerates a missing file.

### 4.3 Tests added

`tests/unit/launchFailureCompensation.test.js` (6 tests):

- launch fails before browser creation → worker closed, lock released;
- launch fails after browser creation → partial browser closed, no orphan lock;
- launch fails during a later step (handler registration) → same;
- embedded launch fails → embedded worker closed, lock released;
- worker cleanup itself fails → runtime and lock retained, original error preserved,
  restart refused;
- network allocation released only after confirmed cleanup (not released on failure,
  released once on success).

### 4.4 Remaining limitations

- The "embedded view created then attachment fails" path is covered at `SessionManager`
  level with a fake embedded worker. The real `WebContentsView` attachment path needs an
  Electron runtime test, which does not exist in this repository.
- Cleanup failure keeps the runtime tracked but requires a manual stop retry.
- The empty profile directory created before the repository insert is not removed on a
  failed create (unrelated to launch cleanup, noted for completeness).

---

## 5. F-03 — Per-session transition guard

### 5.1 Root cause

`_prepareLaunch()` checked session status, then awaited proxy preparation and lock
acquisition. Two concurrent IPC calls could both pass the check. External and embedded use
different profile directories, so the per-directory lock did not stop them; `_executeLaunch`
then overwrote `_activeWorkers` / `_activeLocks`, orphaning the first worker and lock.

### 5.2 Exact fix

In `src/core/session-manager/sessionManager.js`:

- `_transitions = new Map()` in the constructor.
- `_beginTransition(sessionId, operation)` claims the slot synchronously (token object) and
  returns an idempotent release; a second call throws
  `Session "..." already has an operation in progress (...)`.
- Guard applied at the top of `startSession`, `startEmbeddedSession`, `stopSession`,
  `deleteSession`, `rotateSessionProxy`, each released in `finally`.
- `rotateSessionProxy` additionally rejects while `starting` / `stopping`, and rejects when a
  worker exists but the session is not `running`.
- The guard is per session, so unrelated sessions run concurrently.

### 5.3 Tests added

`tests/unit/sessionTransitionGuard.test.js` (8 tests):

- start + start → exactly one succeeds;
- external start + embedded start → exactly one succeeds;
- start + delete → delete rejected;
- stop + start → start rejected;
- rotate + start → rotate rejected;
- rotate + stop → rotate rejected;
- two independent sessions start simultaneously → both succeed;
- guard released after a failed start → retry succeeds.

### 5.4 Remaining limitations

- `_handleUnexpectedExit()` runs from a worker event outside the guard; it is designed to
  stay safe via the `stopping` status check and idempotent cleanup, but it is not serialized
  with an in-flight transition.
- `shutdownAll()` can race an in-flight transition: the second stop is rejected and
  `allSettled` continues. On quit this is bounded by process exit.
- The guard is in-process only. The profile lock remains the cross-process protection.

---

## 6. Compatibility and security invariants

| Invariant | Result |
|---|---|
| `BrowserWorker` architecture | Preserved; additive `isProcessAlive` dependency and helpers only |
| Electron sandbox / contextIsolation | Untouched (`mainWindow.js`, `embeddedWebContentsWorker.js`) |
| W-1 CSP | `src/main/security/csp.js` not changed |
| W-2 origin checks | `originPolicy.js`, navigation/redirect checks not changed |
| safeStorage credentials | Unchanged; no credential added to locks, logs or SQLite |
| SQLite schema v3 | Unchanged; no migration |
| New dependencies | None |
| Fail-closed network behaviour | Unchanged; routes are released later (only after confirmed cleanup) |
| Process-termination claims | Confirmed by PID polling; never asserted without evidence |

---

## 7. Verification evidence

| Check | Command | Result |
|---|---|---|
| ESLint | `node node_modules/eslint/bin/eslint.js .` | exit 0, no findings |
| Unit + integration | `node node_modules/vitest/vitest.mjs run` | **29 files / 116 tests passed**, ~41.7 s |
| Production build | `node node_modules/vite/bin/vite.js build` | success, 51 modules, exit 0 |
| Electron smoke | `electron . --smoke-test` | exit 0, `ok: true`, `nodeExposed: false`, `requireExposed: false`, `readyState: complete` |

**Test counts:** before this remediation 26 files / 92 tests (22 unit / 86, 4 integration /
6); after 29 files / 116 tests (25 unit / 110, 4 integration / 6). 24 tests were added.

**Honesty note:** the F-01/F-02 termination tests use fake contexts, injected liveness
checks and fake workers. They verify the decision logic, not real OS process termination.
Real process cleanup is exercised only by
`tests/integration/browserLifecycle.test.js`, which checks with `process.kill(pid, 0)` that
the launched browser PIDs are gone after shutdown; that suite passed in the full run.

The earlier close-timeout flake did not reproduce in this run. With the fix, a future
timeout surfaces as an `error` state with the lock retained instead of a false stop.

---

## 8. Files changed

| File | Change |
|---|---|
| `src/core/browser-manager/localPlaywrightWorker.js` | Confirmed-termination close, liveness injection, state retention |
| `src/core/session-manager/sessionManager.js` | Transition guard, stop lock retention, launch compensation, browser PID registration, active-runtime start guard, rotation status guard |
| `src/core/session-manager/profileLock.js` | Browser PID in lock, crash-aware ownership check |
| `tests/unit/browserCloseReliability.test.js` | New (10 tests) |
| `tests/unit/launchFailureCompensation.test.js` | New (6 tests) |
| `tests/unit/sessionTransitionGuard.test.js` | New (8 tests) |
| `tests/unit/sessionRotation.test.js` | Updated to model a running session (`status = running`) |
| `docs/audits/AK_Internal_P0_Lifecycle_Remediation_Report.md` | This report |
| `docs/audits/AK_Internal_Independent_Security_Review.md` | Appended remediation follow-up |

No schema, IPC channel, preload, CSP, origin-policy or dependency file was changed.

---

## 9. Remaining risks

1. Process-tree confirmation is main-PID based (children not independently verified).
2. Embedded engine still lacks an automated Electron runtime test.
3. Unconfirmed-close recovery is manual.
4. App-quit path cannot refuse to quit on an unconfirmed close.
5. Cross-process protection remains the profile lock, and PID reuse can keep it conservative.
6. Capacity is still only verified at 2 sessions; this work does not change that.

None of these is a regression: each is either unchanged from the baseline or a bounded
limitation of the new, safer behaviour.

---

## 10. Git status

No commit, push, reset, clean, checkout, branch switch or staging was performed. The working
tree still contains the original uncommitted project work plus these additive changes. See
`git status --porcelain` for the live list.
