# AK Internal — P0 Final Verification Report

**Document ID:** DOC-028
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, all uncommitted work preserved
**Mode:** read-only verification. No application source code was modified. No running process was terminated.
**Plan reference:** `docs/audits/AK_Internal_P0_Remaining_Gaps_Implementation_Plan.md`
**Implementation reference:** `docs/audits/AK_Internal_P0_Gaps_Implementation_Report.md`

---

## 1. Executive summary

All five approved P0 fixes were re-verified against the actual implementation and existing tests.

| # | Item | Verdict |
|---|---|---|
| 1 | Headless WebRTC protection | **PASS** (external engine, real Chromium) — embedded WebRTC not re-run |
| 2 | Direct-connection confirmation | **PASS** (main-process enforcement) — renderer dialog not runtime-tested |
| 3 | External permission behaviour | **PASS for verified scope** (notification + geolocation) — other APIs unverified |
| 4 | Profile deletion and permanent purge | **PASS** (logic and filesystem tests) — UI purge path not runtime-tested |
| 5 | Egress verification and stale IPs | **PASS** (logic, memory and SQLite paths) |

Full gate: **35 test files / 142 tests passed**, ESLint clean, production build succeeded,
Electron smoke test **PASS** (`ok: true`, Node not exposed).

The earlier smoke blockage was caused by a running AK Internal instance holding Electron's
single-instance lock. No process was terminated by this audit; the app had been closed by
the owner before verification, after which the smoke test passed.

No FAIL and no BLOCKED item remains. Two UI-level paths and the embedded permission path are
recorded as **NOT VERIFIED** rather than assumed.

---

## 2. Test environment

| Item | Value |
|---|---|
| OS | Windows 11 x64 |
| Electron / Chromium / Node | 45.6.2 / Chromium 156 / Node 24.23.0 |
| Test runner | Vitest 5.1.2 |
| Browser engine | `playwright-core` 1.65.2 Chromium (headed and full new headless) |
| Smoke | `electron.exe . --smoke-test` with isolated APPDATA/LOCALAPPDATA |
| Date | 11-12-2026 |

---

## 3. Item-by-item verification

### 3.1 Headless WebRTC protection

**Implementation inspected:** `src/core/browser-manager/localPlaywrightWorker.js` `launch()`:

- `--webrtc-ip-handling-policy=<policy>` for non-default policies (the real Chromium switch).
- `launchOptions.channel = 'chromium'` when `headless && policy !== 'default' && !executablePath`.
- Explicit `executablePath` preserved.

**Tests run:** `tests/unit/webrtcPolicy.test.js` and
`tests/integration/webrtcPolicy.test.js` (part of the 27 focused tests) — passed.

**Runtime evidence (real Chromium 156, local STUN):**

| Mode | Restricted | Control |
|---|---|---|
| Headed | 0 STUN / 0 candidates | 1 STUN / srflx |
| Headless shell (without channel) | 1 STUN / srflx (policy ignored) | 1 STUN / srflx |
| New headless (`channel: 'chromium'`) | **0 STUN / 0 candidates** | 1 STUN / srflx |

**Verdict: PASS** for the external engine. The headless shell limitation is why the channel
is forced.

**Gaps:** embedded WebContentsView WebRTC was verified earlier by a manual Electron probe,
not re-run in this audit; it remains covered by a mocked wiring test only.

---

### 3.2 Mandatory confirmation for direct connections

**Implementation inspected:** `src/core/session-manager/sessionManager.js`:

- `_assertDirectConnectivityDecision(sessionId, options)` is called from `_prepareLaunch()`
  after the running/concurrency checks.
- It refuses a start with no proxy binding and no stored proxy unless
  `directConnectivityAcknowledged` is true or `confirmDirect: true` was passed.
- `sessions:start` and `embedded:open` carry the option through preload; `SessionsPage.jsx`
  asks for confirmation for single and batch starts.

**Tests run:** `tests/unit/directConnectivityDecision.test.js` (6 tests) — passed:
refusal then confirmed start, acknowledged/proxied bypass, embedded parity, plus the original
persistence/compensation tests.

**Verdict: PASS** for main-process enforcement.

**Gaps:** the renderer confirmation dialog was not exercised in a running GUI (no renderer
automation). The durable `directConnectivityAcknowledged` flag can still suppress later
prompts by design.

---

### 3.3 External browser permission behaviour

**Implementation inspected:** `src/core/browser-manager/localPlaywrightWorker.js`:

- `--deny-permission-prompts` added when `blockPermissions` is enabled.
- `context.clearPermissions()` retained at launch.
- `src/core/privacy-manager/checks/permissionAudit.js` keeps
  `permissionDenialEnforced: false` for external and adds `externalPromptAutoDeny`.

**Tests run:** `tests/integration/permissionPolicy.test.js` (real headed Chromium) and
`tests/unit/privacyAuditHonesty.test.js` — passed.

**Runtime evidence:**

| Variant | Notification | Geolocation | Permission state |
|---|---|---|---|
| Control | pending (prompt) | timeout | prompt |
| `--deny-permission-prompts` | denied | permission denied | denied |

**Verdict: PASS** for notification and geolocation. No broader denial is claimed.

**Gaps:** other permission APIs (camera, microphone, clipboard, MIDI, etc.) are unverified;
embedded permission denial has no automated Electron E2E.

---

### 3.4 Safe profile deletion and permanent purge

**Implementation inspected:** `src/core/session-manager/sessionManager.js`:

- `deleteSession(sessionId, { purgeProfile })` keeps metadata-only deletion as the default.
- `_purgeProfileDirectories(session)` resolves both managed roots, refuses paths outside them,
  refuses profiles owned by a live process (via `ProfileLockManager`), then removes the
  directories before deleting metadata.
- The UI offers separate "Delete metadata" and "Delete & purge data" actions with a permanent
  deletion warning.

**Tests run:** `tests/unit/profilePurge.test.js` (5 tests) and the storage lifecycle
integration test — passed.

**Verdict: PASS** for logic, path safety and filesystem behaviour.

**Gaps:** the purge button was not exercised through the live renderer; no archive-before-purge
option exists; deletion on SSD is not cryptographic erasure.

---

### 3.5 Accurate egress verification and stale-IP handling

**Implementation inspected:** `src/core/proxy-manager/proxyManager.js`:

- `compareSessionEgress()` counts only bindings with `status === verified` and an IP, exposes
  `verified`, `verifiedIp`, `staleObservedIp`, and requires **every** binding verified before
  `separationVerified` can be true.
- `_updateVerificationState()` memory path clears `lastVerifiedIp` / `lastVerifiedAt` on
  failure, matching `proxyRepository.updateVerification()` in SQLite.

**Tests run:** `tests/unit/egressComparison.test.js` (5 tests) — passed: shared IP is not
separation, distinct verified IPs are, stale IP cannot count, memory clears on failure,
SQLite clears on failure.

**Verdict: PASS.**

**Gaps:** egress is still measured by the Node transport, not the browser tab; no packet
capture exists.

---

## 4. Smoke blockage investigation

**Reported symptom:** an Electron smoke run exited 0 but wrote no result file; Chromium also
logged cache "Access is denied" errors.

**Cause (confirmed):**

- An AK Internal instance was already running (main PID 10836, started 10:28, before the
  verification task) using `%APPDATA%\AK Internal`.
- `src/main/lifecycle/singleInstance.js` calls `app.requestSingleInstanceLock()`; the second
  instance calls `app.quit()` and exits before `attachSmokeTest()` runs, so no
  `ak-internal-smoke.json` is written.
- Both instances share the same user-data directory, which explains the cache errors.
- Overriding `APPDATA` does not help because Electron resolves the Windows known-folder path.

**Resolution:** no process was terminated by this audit. The owner closed the app, and the
smoke test then passed:

```json
{ "ok": true, "hasApi": true, "nodeExposed": false, "requireExposed": false, "readyState": "complete" }
```

This is expected Electron single-instance behaviour, not a defect.

---

## 5. Full gate results

| Check | Result |
|---|---|
| Focused P0 tests | 6 files / 27 tests passed |
| Full Vitest suite | **35 files / 142 tests passed**, 46.5 s |
| ESLint | exit 0, no findings |
| Production build | success, 51 modules, exit 0 |
| Electron smoke | **PASS**, exit 0, `ok: true`, `nodeExposed: false`, `requireExposed: false` |

---

## 6. Remaining gaps and limitations

1. No automated Electron E2E for the embedded engine; embedded permission and purge UI paths
   are not runtime-tested.
2. Renderer dialogs (direct confirmation, purge warning) are unit/service-level only.
3. Permission auto-deny is verified for notification and geolocation only.
4. WebRTC verification used a local STUN server; no public STUN/TURN test.
5. Egress verification remains Node-transport based, not tab-captured.
6. Capacity remains verified at 2 sessions only.
7. Profile purge is directory deletion, not secure erasure.
8. Windows 10 and Linux runtime remain untested.

---

## 7. Documentation updates performed

- This report created as **DOC-028** and registered in `docs/Document_Register.xlsx`
  (register version 2.1; previous version archived).
- `docs/AK_Internal_Complete_Project_Management.xlsx` updated on the 11-12-2026 work record,
  Feature Tracker, Developer Testing, Automation Testing, Security & Audit and Dashboard.
- Research Tracker not changed: this verification did not alter any research task status or
  benchmark, so no version bump was required by the existing rules.

---

## 8. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository is still on `master` at `5629e38`; all pre-existing uncommitted work is preserved.
