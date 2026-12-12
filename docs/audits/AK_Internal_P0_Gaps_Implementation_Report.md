# AK Internal — P0 Gaps Implementation Report

**Document ID:** not registered in this pass (register untouched; next free register ID is DOC-028)
**Version:** v1.0
**Date:** 2026-12-11
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, all pre-existing uncommitted work preserved
**Approved plan:** `docs/audits/AK_Internal_P0_Remaining_Gaps_Implementation_Plan.md`
**Scope:** the five approved P0 fixes only. No Phase 5 features.

---

## 1. Summary

All five approved fixes are implemented with regression tests:

| # | Item | Result |
|---|---|---|
| 1 | Egress verification / stale IPs | **Implemented and tested** |
| 2 | Direct-connection confirmation | **Implemented and tested** |
| 3 | Profile purge | **Implemented and tested** |
| 4 | Headless WebRTC via full Chromium | **Implemented and runtime-verified** |
| 5 | `deny-permission-prompts` experiment | **Verified and enabled** |

Verification: **35 test files / 142 tests pass** (was 32 / 124), ESLint clean, production
build succeeds. Electron smoke is **BLOCKED** because a running AK Internal instance holds
the single-instance lock (see §6).

---

## 2. Changes made and exact files affected

### 2.1 Item 1 — Egress verification and stale IP handling

**`src/core/proxy-manager/proxyManager.js`**

- `compareSessionEgress()`:
  - each session entry now has `verified`, `verifiedIp`, `staleObservedIp`;
  - `verifiedCount` counts only `status === verified` with an IP;
  - summary adds `unverifiedCount` and `staleIpCount`;
  - `separationVerified` now requires at least two bindings, **every** binding verified, and
    no shared IP group.
- `_updateVerificationState()` memory fallback now clears `lastVerifiedIp` and
  `lastVerifiedAt` when verification fails, matching the SQLite repository.

**`tests/unit/egressComparison.test.js`** (new, 5 tests): shared IP is not separation,
distinct verified IPs are, a stale IP cannot count, memory clears on failure, SQLite clears
on failure.

### 2.2 Item 2 — Direct-connection confirmation

**`src/core/session-manager/sessionManager.js`**

- `_assertDirectConnectivityDecision(sessionId, options)`: refuses a start with no proxy
  binding and no stored proxy unless the session policy acknowledged direct connectivity or
  the caller passed `confirmDirect: true`.
- `_prepareLaunch(sessionId, resolveDir, options)` runs the check after the running /
  concurrency checks, so "already running" still wins.
- `startSession()` / `startEmbeddedSession()` forward their options.

**`src/main/ipc/index.js`** — `sessions:start` accepts and validates an options object.
**`src/preload/index.cjs`** — `startSession(sessionId, options)`.
**`src/renderer/hooks/useSessions.js`** — `startSession` forwards options.
**`src/renderer/pages/SessionsPage.jsx`** — single and batch starts ask for confirmation when
a session has no proxy, and pass `confirmDirect`.

**Tests:** 3 new cases in `tests/unit/directConnectivityDecision.test.js` (refusal then
confirmed start, acknowledged/proxied bypass, embedded parity); existing lifecycle tests
updated to pass `confirmDirect`.

### 2.3 Item 3 — Profile purge

**`src/core/session-manager/sessionManager.js`**

- `deleteSession(sessionId, { purgeProfile })` keeps metadata-only deletion as the default.
- With `purgeProfile: true` it removes the external and embedded profile directories before
  deleting metadata, returns `profilePreserved: false` and `purgedDirs`.
- `_purgeProfileDirectories(session)` refuses paths outside the managed roots and profiles
  owned by a live process (uses `ProfileLockManager.acquire`).

**`src/main/ipc/index.js`**, **`src/preload/index.cjs`**, **`src/renderer/hooks/useSessions.js`**,
**`src/renderer/pages/SessionsPage.jsx`** (two explicit actions: "Delete metadata" and
"Delete & purge data", with a warning that purging is permanent).

**`tests/unit/profilePurge.test.js`** (new, 5 tests): default keeps both dirs, purge removes
only the target, live lock refuses, running session refuses, path outside roots refuses.
`tests/integration/storageLifecycle.test.js` updated for the `purgedDirs` field.

### 2.4 Item 4 — Headless WebRTC

**`src/core/browser-manager/localPlaywrightWorker.js`**

- When `headless` is true, the policy is non-default and no explicit `executablePath` was
  supplied, `launchOptions.channel = 'chromium'` selects the full-browser new headless mode.
- An explicit executable path is preserved unchanged.

**`tests/unit/webrtcPolicy.test.js`** (extended): headless restricted sets the channel;
explicit executable path and default policy do not; headed does not.
**`tests/integration/webrtcPolicy.test.js`** (rewritten, 2 tests): real bundled Chromium,
local STUN. Headed and headless restricted sessions produce 0 STUN requests / 0 candidates;
both controls produce requests and candidates.

### 2.5 Item 5 — External permission prompts

**`src/core/browser-manager/localPlaywrightWorker.js`**

- Adds `--deny-permission-prompts` when `blockPermissions` is enabled.
- `--deny-permission-prompts` was first verified in a real headed Chromium run
  (see §3.3) before being enabled.

**`src/core/privacy-manager/checks/permissionAudit.js`** — adds `externalPromptAutoDeny`;
keeps `permissionDenialEnforced` false for external; note states the verified scope.
**`src/renderer/pages/NetworkPage.jsx`** — copy: "embedded denies; external auto-denies
prompts".
**`tests/unit/webrtcPolicy.test.js`** — launch-arg test for the switch.
**`tests/integration/permissionPolicy.test.js`** (new): real Chromium session; notification
resolves `denied`, geolocation returns `error:1`, permission state `denied`.

---

## 3. Runtime verification evidence

### 3.1 Headless WebRTC (bundled Chromium 156)

| Mode | Policy | STUN requests | Candidates |
|---|---|---|---|
| Headed | `disable_non_proxied_udp` | 0 | 0 |
| Headed | control | 1 | mDNS host + `srflx` |
| Headless shell | `disable_non_proxied_udp` | 1 | mDNS host + `srflx` |
| Headless shell | control | 1 | mDNS host + `srflx` |
| New headless (`channel: 'chromium'`) | `disable_non_proxied_udp` | **0** | **0** |
| New headless (`channel: 'chromium'`) | control | 1 | mDNS host + `srflx` |

The regression test now covers both headed and headless pairs.

### 3.2 Embedded WebRTC (Electron 45.6.2)

| Policy | API present | STUN requests | Candidates |
|---|---|---|---|
| `disable_non_proxied_udp` | yes | 0 | 0 |
| `default` | yes | 1 | host UDP + TCP for all interfaces |

The embedded engine was independently verified with a real Electron probe (manual, not part
of Vitest). The unit regression test `tests/unit/embeddedWebRtcPolicy.test.js` guards the
wiring with a mocked Electron module.

### 3.3 External permission experiment (real Chromium)

| Variant | Notification | Geolocation | Permission state |
|---|---|---|---|
| control | `pending` (prompt) | `error:3` (timeout) | `prompt` |
| `--deny-permission-prompts` | `denied` | `error:1` (permission denied) | `denied` |

Only notification and geolocation were verified. The audit does not claim that every
permission API is denied.

### 3.4 Direct-connection confirmation

Unit-verified through `SessionManager`: a direct start without acknowledgement or
confirmation is rejected; a confirmed start runs; an acknowledged or proxied start runs
without confirmation; the embedded start follows the same rule. The UI confirmation was not
exercised in a running renderer (see §6).

### 3.5 Profile purge

Unit-verified against real temporary directories: default deletion keeps both profile
directories; purge removes exactly the target session's external and embedded directories;
a live lock, an active session and a path outside the managed roots are all refused.
Filesystem deletion is not cryptographic erasure.

---

## 4. Test results

| Check | Result |
|---|---|
| Full Vitest suite | **35 files / 142 tests passed** (previous 32 / 124) |
| ESLint | exit 0 |
| Vite build | success, exit 0 |
| Electron smoke | **BLOCKED** (see §6) |
| Browser lifecycle integration | pass (2 visible sessions) |
| WebRTC integration (headed + headless) | pass |
| Permission integration | pass |
| Storage lifecycle | pass after one transient teardown `EPERM` on re-run |

---

## 5. Remaining limitations

1. WebRTC policy verification is still not an ICE test inside the privacy audit; the audit
   reports policy application honestly and the new integration tests cover the engines.
2. `--deny-permission-prompts` was verified for notification and geolocation only; other
   permission APIs are unverified.
3. Embedded WebRTC has no automated Electron E2E; the real check is a manual probe.
4. Profile purge is permanent directory deletion, not secure erasure; no archive-first
   option was added (the approved scope asked for warning and confirmation only).
5. Direct-connection confirmation is per start; the durable `directConnectivityAcknowledged`
   policy still exists and suppresses the prompt for sessions that opted in.
6. Capacity remains verified at 2 sessions; this work did not change it.
7. Headless full-Chromium mode is heavier than the headless shell; resource impact was not
   benchmarked.

---

## 6. Blocked or failed tests

- **Electron smoke: BLOCKED.** A running AK Internal instance (main PID 10836, started
  10:28, before this task) holds the single-instance lock. A smoke launch exits 0 without
  reaching the smoke code and writes no result file; Chromium also logs cache
  "Access is denied" because the user-data directory is shared. The running instance belongs
  to the user and was not closed. To complete this check, close the running app and run:
  `node_modules\electron\dist\electron.exe . --smoke-test`.
- **Transient:** `tests/integration/storageLifecycle.test.js` failed once in the full run with
  an `EPERM` while removing its temp directory during teardown; it passed when re-run and in
  the final full run. The first failure also exposed the new `purgedDirs` field in an exact
  object assertion, which was updated.

---

## 7. Remaining decisions

None for the approved scope. Optional follow-ups that would need approval:

- Add an automated Electron E2E harness for embedded-engine behaviour.
- Add archive-before-purge for profile deletion.
- Benchmark the resource cost of new-headless mode.

---

## 8. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository is still on `master` at `5629e38`; all pre-existing uncommitted work is preserved.
Only additive changes listed in §2 were made.
