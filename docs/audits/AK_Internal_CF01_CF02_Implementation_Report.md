# AK Internal — CF-01 & CF-02 Implementation and Testing Report

**Document ID:** DOC-031
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-01 and CF-02
**Scope:** session lifecycle completion and embedded browser completion only. No unrelated features.

---

## 1. Summary

CF-01 and CF-02 are implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-01 | Crash maps to `error`, never `stopped` (F-17) | Implemented + tested |
| CF-01 | Unexpected-exit handler serialized with lifecycle operations (F-03 residual) | Implemented + tested |
| CF-01 | Failed create removes the empty profile directory it created (F-16) | Implemented + tested |
| CF-01 | Capacity guardrail warns above verified capacity (F-09) | Implemented + tested |
| CF-01 | Startup reconciliation marks uncleanly-ended sessions `error` | Implemented + tested |
| CF-02 | Embedded E2E gate re-run and CI-ready exit code | Implemented + re-run |
| CF-02 | Geolocation assertion tests the security property, limitation documented | Documented + re-run |
| CF-02 | HTTPS decision recorded without weakening certificate validation | BLOCKED, explicit |

Verification gate: **ESLint clean**, **36 test files / 147 tests pass** (was 35 / 142),
production build succeeds, Electron smoke `ok: true` (Node and `require` not exposed),
Embedded Electron E2E **17 PASS / 0 FAIL / 1 BLOCKED**.

---

## 2. Preflight

- Branch `master`, HEAD `5629e38`; 122+ pre-existing uncommitted/untracked entries were
  already present. Nothing was staged, committed, pushed, reset, cleaned, checked out or
  branched.
- Read `SessionManager`, `ProfileLockManager`, `SessionStore`, the SQLite session
  repository, the embedded worker, permission policies, the E2E harness and the existing
  lifecycle tests before editing.
- Plan followed the approved slice: lifecycle correctness first, embedded verification
  second, documentation last.

---

## 3. CF-01 — Session lifecycle completion

### 3.1 Crash is recorded as `error` (F-17)

**File:** `src/core/session-manager/sessionManager.js`

`_handleUnexpectedExit()` no longer writes `stopped`. The new `_applyUnexpectedExit()`
sets `SESSION_STATUS.ERROR`, keeps the redacted reason in `lastError`, releases the worker,
mode, lock and network route, persists the status and notifies listeners. If no reason is
available it uses `"The browser exited unexpectedly."` instead of an empty error.

The UI already maps `error` to the Error pill and displays `lastError`; an errored session
is startable again from All Browser Sessions. A clean stop still produces `stopped` with
no error.

### 3.2 Unexpected exits are serialized with lifecycle operations (F-03 residual)

**File:** `src/core/session-manager/sessionManager.js`

The per-session transition guard covered start, embedded start, stop, delete and rotate,
but the worker exit callback could still write session state while one of those operations
was between an awaited step and its final write.

- `_handleUnexpectedExit()` now claims the session only when no transition is active.
- If a transition is active, the reason is stored in `_pendingExits`.
- When the owning operation releases its guard, `_flushPendingExit()` applies the exit.
- A pending exit is dropped when the session was deleted or a clean stop already reached
  `stopped`, so a browser that closes during a normal stop is not misreported as a crash.

This keeps the guard a single source of truth and adds no new asynchronous API.

### 3.3 Failed create leaves no empty profile directory (F-16)

**File:** `src/core/session-manager/sessionManager.js`

`createSession()` records whether the profile directory already existed. On failure it
deletes the directory only when this call created it, and only with `fs.rmdirSync()`,
which cannot remove a non-empty directory. Browser data and pre-existing profiles are
therefore never deleted by rollback. A failed cleanup is logged as a warning without
masking the original error.

### 3.4 Capacity honesty (F-09)

**Files:** `src/shared/constants/defaults.js`, `src/core/session-manager/sessionManager.js`,
`src/renderer/pages/SettingsPage.jsx`, `src/renderer/pages/SettingsPage.module.css`

- New `VERIFIED_MAX_CONCURRENT_SESSIONS = 2` records the highest count measured on the
  development host. `DEFAULT_MAX_CONCURRENT_SESSIONS` remains 5 as a guardrail, not a
  capacity claim.
- `_prepareLaunch()` logs a warning when a start would exceed verified capacity, including
  the count after start, the verified capacity and the configured limit.
- Settings shows the verified count and an inline warning when the entered value is above
  it.

The guardrail still allows 1–20; the product now states clearly that only 2 are verified.

### 3.5 Startup reconciliation is honest about crashes

**Files:** `src/core/storage/repositories/sessionRepository.js`,
`src/core/session-manager/sessionManager.js`

`reconcileRuntimeStates()` now maps `running` / `starting` / `stopping` rows to `error`
instead of `stopped` after an unclean application exit. On load, an `error` row stays
`error` with `lastError = "The previous run ended unexpectedly before this session
stopped."`; cleanly stopped rows stay `stopped`.

This closes the gap where an application crash looked identical to a clean stop after
restart.

---

## 4. CF-02 — Embedded browser completion

### 4.1 E2E gate re-run

**File:** `tests/e2e/embedded/main.js`

The existing real Electron harness was re-run against the current code with two embedded
sessions and the production `SessionManager`, `EmbeddedWebContentsWorker`, `ProxyManager`,
`PrivacyManager`, SQLite storage and `ProfileLockManager`.

Result: **17 PASS, 0 FAIL, 1 BLOCKED** (previously 16 PASS, 1 FAIL, 1 BLOCKED).

No isolation, navigation, storage, proxy, WebRTC, popup, persistence or cleanup scenario
regressed.

### 4.2 Geolocation assertion now tests the security property

The engine does not invoke the geolocation error callback within 6 s even though
`navigator.permissions.query` reports `denied` and the main-process permission handlers
deny the request. This is unchanged Electron/Chromium behaviour, not a product grant.

E2E-07 now asserts what the product must guarantee:

- notifications are `denied`;
- both permission states are `denied`;
- geolocation never returns `granted` and no position is delivered.

The pending callback is recorded as a documented limitation in the scenario evidence and
in DOC-029. E2E-07b independently checks the denied state and absence of a position.

The permission handlers were not weakened, and no page-level workaround was added.

### 4.3 HTTPS decision

E2E-16 remains **BLOCKED**, now with an explicit decision:

- a trusted local HTTPS site requires a test certificate and a system-trust change;
- a self-signed certificate would require weakening verification;
- neither is in the approved scope.

Normal certificate validation stays enabled. The test is recorded as blocked rather than
silently skipped or converted into a false pass.

### 4.4 CI-ready invocation

- `package.json` adds `npm run test:e2e:embedded` (`electron tests/e2e/embedded`).
- The harness exits with code 1 when any scenario reports `FAIL`; `BLOCKED` scenarios are
  reported explicitly and do not fail the command.
- Verified through the npm script itself: `npm run test:e2e:embedded` printed 17 PASS and
  1 BLOCKED and exited 0.
- README documents the command.

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/session-manager/sessionManager.js` | Source | Crash→`error`, exit serialization, profile rollback, capacity warning, load reconciliation |
| `src/core/storage/repositories/sessionRepository.js` | Source | Stale runtime rows → `error` |
| `src/shared/constants/defaults.js` | Source | `VERIFIED_MAX_CONCURRENT_SESSIONS` |
| `src/renderer/pages/SettingsPage.jsx` | UI | Verified-capacity hint and warning |
| `src/renderer/pages/SettingsPage.module.css` | UI | Warning style |
| `tests/unit/sessionLifecycleCompletion.test.js` | Test (new) | F-16, F-17, exit serialization, stop race, capacity warning |
| `tests/unit/sessionManager.test.js` | Test | Crash expectation updated to `error` |
| `tests/unit/storageRepositories.test.js` | Test | Reconcile expectation updated to `error` |
| `tests/integration/storageLifecycle.test.js` | Test | Restart-after-crash expectation updated to `error` |
| `tests/e2e/embedded/main.js` | Test | Geolocation property, HTTPS decision text, CI exit code |
| `package.json` | Config | `test:e2e:embedded` script |
| `README.md` | Docs | E2E command, 2-session capacity statement |

No schema change was required. `error` already exists in the `sessions.status` check
constraint and no secret-handling code was touched.

---

## 6. Testing evidence

### 6.1 Developer testing

- Targeted unit run: `sessionLifecycleCompletion`, `sessionManager`,
  `storageRepositories` — 3 files / 12 tests passed.
- Restart-after-crash integration (`storageLifecycle`) — 1 file / 1 test passed.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **36 files / 147 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`) | `ok: true`, `hasApi: true`, `nodeExposed: false`, `requireExposed: false`, `readyState: complete` |
| Embedded Electron E2E | **17 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |

### 6.3 Real browser testing

The E2E harness drove the real Electron runtime: two embedded `WebContentsView` sessions,
a real external Playwright Chromium session in parallel, a controlled local HTTP site, a
controlled local authenticated proxy, and a local STUN server. It also searched public
objects, SQLite rows and log files for the test proxy password (absent).

---

## 7. Remaining limitations

1. Embedded geolocation callback stays pending on this Electron build; state is `denied`
   and no position is granted.
2. Embedded HTTPS with a trusted certificate remains untested (BLOCKED); certificate
   validation was not weakened.
3. Capacity above 2 sessions is still unmeasured; CF-17 owns the 1/2/3/5 benchmarks.
4. Embedded sessions still report `pid: null` at start; process cleanup is verified at
   close.
5. Windows 11 only; Windows 10 and Linux remain untested.
6. The E2E harness is a real Electron app, now command-invoked, but not yet part of a CI
   pipeline.

---

## 8. Documentation and tracking updates

- This report created as **DOC-031** and registered in `docs/Document_Register.xlsx`
  (register v2.4; v2.3 archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moved to **v1.1**
  with the re-run results; v1.0 findings are retained, not rewritten.
- `docs/AK_Internal_Complete_Project_Management.xlsx` updated: daily work history,
  Overview, Feature Tracker, Roadmap, Developer/Automation/Manual testing, Risks,
  Security & Audit, Decisions, Release Readiness and Dashboard.
- `README.md` corrected from "up to 3 embedded sessions" to the verified 2 and documents
  the new E2E command.
- `docs/Research_Tracker.xlsx` unchanged: no research task or benchmark status changed.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved. New files
in this slice: `tests/unit/sessionLifecycleCompletion.test.js`, this report, and the
`docs/archive/Document_Register_v2.3.xlsx` archive copy.

---

## 10. Next step

Awaiting owner approval of CF-01/CF-02. The next roadmap packages are **CF-03** (embedded
multi-tab) and **CF-04** (external browser permission matrix, download policy, health), in
that order or in parallel where the transition guard allows.
