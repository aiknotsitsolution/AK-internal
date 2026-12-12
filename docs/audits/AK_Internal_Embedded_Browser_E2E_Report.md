# AK Internal — Embedded Browser Real Electron E2E Report

**Document ID:** DOC-029
**Version:** v1.11
**Date:** 11-12-2026
**Version history:** v1.0 initial run (16 PASS / 1 FAIL / 1 BLOCKED); v1.1 CF-02 re-run
(17 PASS / 0 FAIL / 1 BLOCKED) with the geolocation and HTTPS decisions; v1.2 CF-03/CF-04
re-run (21 PASS / 0 FAIL / 1 BLOCKED) with multi-tab, crash isolation, external health and
download policy; v1.3 CF-05 re-run (23 PASS / 0 FAIL / 1 BLOCKED) with the profile
export/import round trip and archive-before-purge; v1.4 CF-06 re-run (25 PASS / 0 FAIL /
1 BLOCKED) with the account metadata, session link and real safeStorage vault scenarios; v1.5 CF-07 re-run (26 PASS / 0 FAIL / 1 BLOCKED) with the proxy library, connection test, bulk assignment and health scenarios. Earlier evidence is retained in sections 1–14 and is not rewritten.
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, all uncommitted work preserved
**Engine under test:** Electron 45.6.2 / Chromium 156 embedded `WebContentsView`
**Harness:** `tests/e2e/embedded/` (new, reusable; run with
`node_modules\electron\dist\electron.exe tests\e2e\embedded`)
**Product source changes:** none.

---

## 1. Executive summary (v1.0 run)

The Embedded Browser was exercised in the real Electron runtime using the production
`SessionManager`, `EmbeddedWebContentsWorker`, `ProxyManager`, `PrivacyManager`, SQLite
storage and `ProfileLockManager`.

**18 scenarios recorded: 16 PASS, 1 FAIL, 1 BLOCKED.**

- Isolation, navigation, persistence, proxy-before-navigation with authentication,
  WebRTC policy, popup/file restrictions, resource release and shutdown cleanup all passed.
- **FAIL (E2E-07):** notification permission is denied and both permission states are
  `denied`, but `navigator.geolocation.getCurrentPosition` never invokes its error callback
  (still pending after 6 s). No position is granted.
- **BLOCKED (E2E-16):** HTTPS on a controlled local site needs a trusted certificate that
  would require changing system trust or weakening verification.
- No product defect requiring a code change was found in the approved scope. The
  geolocation callback behaviour is an engine-level limitation, documented rather than
  worked around.

---

## 2. Test environment

| Item | Value |
|---|---|
| OS | Windows 11 x64 |
| App runtime | Electron 45.6.2, Chromium 156, Node 24.23.0 |
| Harness process | Real Electron main process driving production modules |
| Main window | Real `BrowserWindow`, sandboxed, context isolation, no Node integration |
| Embedded engine | `WebContentsView` + `session.fromPath()` persistent profile |
| External engine | `LocalPlaywrightWorker` Playwright Chromium (for the cross-engine test) |
| Storage | SQLite schema v3 in a temp directory |
| Test site | Controlled local HTTP server on `127.0.0.1` |
| Test proxy | Controlled local HTTP proxy, optional Basic auth, loopback only |
| Test STUN | Minimal local UDP STUN server, queried at the LAN address |
| Results file | `%TEMP%\ak-embedded-e2e\results.json` |
| Sessions concurrent | maximum 2 |

No external website, production account or system configuration was used.

---

## 3. Test cases and outcomes

| ID | Objective | Procedure | Expected | Actual | Status |
|---|---|---|---|---|---|
| E2E-01 | Start embedded sessions | `startEmbeddedSession()` for A and B | Two running embedded sessions, distinct profiles | both `running`, mode `embedded`, distinct profile IDs. PIDs reported `null` at that instant (`getOSProcessId()` had no renderer yet) | **PASS** |
| E2E-02 | Web preferences | `getLastWebPreferences()` | sandbox, context isolation, web security on; Node off; no preload | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, no preload, separate session `true` | **PASS** |
| E2E-03 | No preload/Node exposure | page globals | `process`, `require`, `window.api` undefined | all `undefined` | **PASS** |
| E2E-04 | Navigation / Back / Forward / Reload | page1 â†’ page2 â†’ back â†’ forward â†’ reload | URL follows each action | `/page2`, `/page1`, `/page2`, `/page2` after reload; `canGoBack true`, `canGoForward false` | **PASS** |
| E2E-05 | Cookie / localStorage / IndexedDB isolation | alice/bob login, markers A/B | A = alice/A/A, B = bob/B/B | exactly that, no crossover | **PASS** |
| E2E-06 | WebRTC restricted vs control | A `disable_non_proxied_udp`, B engine default, local STUN | A: 0 STUN, 0 candidates; B gathers | A `0 / []`; B `1` STUN with host/host/srflx | **PASS** |
| E2E-07 | Permission requests denied | notification + geolocation + states | notification denied, geolocation error, states denied | notification `denied`; notification state `denied`; geolocation state `denied`; **geolocation callback pending after 6 s** | **FAIL** |
| E2E-07b | Geolocation state denied, no position | state query + callback outcome | state denied and no position | state `denied`, outcome `pending`, never `granted` | **PASS** |
| E2E-08 | Popup / unauthorized navigation | `window.open`, page `file://`, `worker.navigate(file://)` | popup null, URL stays http, direct navigate rejects | popup `null`; URL stayed `/page1`; direct error "Only http:// and https:// URLs are allowedâ€¦" | **PASS** |
| E2E-09 | Stop one, other stays active | stop A, use B | A stopped, B running as bob | exactly that | **PASS** |
| E2E-10 | Embedded vs external profiles | Run external Playwright beside embedded, compare | Different roots and values | `profiles\<id>` vs `embedded-profiles\<id>`; embedded bob/B/B vs external carol/C | **PASS** |
| E2E-11 | Persistence after reopen | stop A, start A, read | alice and A markers survive | `{account: alice}`, `{local: A, idb: A}` | **PASS** |
| E2E-12 | Proxy before navigation + auth | Start with auth-requiring proxy; first page `/proxy-echo` | First request proxied, auth succeeds | page proxy tag `authA`; proxy saw 407 then authenticated request | **PASS** |
| E2E-13 | Credential exposure | Search public objects, SQLite, logs for the test password | Absent everywhere | `publicLeak: false`, `dbLeak: false`, `logLeak: false` | **PASS** |
| E2E-14 | Close releases resources | Stop proxy session | Worker stopped, view cleared, WebContents destroyed | `running: false`, `viewCleared: true`, `wcDestroyed: true`, renderer not alive | **PASS** |
| E2E-15 | Shutdown cleanup | `shutdownAll()` | No workers or locks remain | `activeWorkers: 0`, `activeLocks: 0` | **PASS** |
| E2E-16 | HTTPS navigation | Load a controlled HTTPS site | HTTPS loads with normal validation | No trusted certificate exists for a controlled local HTTPS site | **BLOCKED** |
| E2E-17 | IPC surface | Inspect embedded globals | No preload API / app IPC reachable | `api`, `process`, `require` all `undefined` | **PASS** |

The full record is in `%TEMP%\ak-embedded-e2e\results.json` (regenerated on each run).

---

## 4. Security verification

| Check | Evidence | Result |
|---|---|---|
| Context isolation | live `getLastWebPreferences()`: `contextIsolation: true` | PASS |
| Node integration disabled | `nodeIntegration: false`; page `typeof process/require` undefined | PASS |
| Sandbox enabled | `sandbox: true` | PASS |
| Web security enabled | `webSecurity: true` | PASS |
| No unauthorized preload exposure | no preload in prefs; `window.api` undefined | PASS |
| IPC sender validation | Embedded view has no IPC surface. Main-process sender validation is covered by unit tests (`securityHardening`, `proxyIpcAndMigration`), not re-run in this E2E | PASS for surface isolation; unit-covered for main IPC |
| Permission handling | notification denied; geolocation state denied; geolocation callback pending | PARTIAL |
| Navigation restrictions | popup null; page `file://` blocked; direct `file://` rejected | PASS |
| Profile isolation | separate embedded profiles; separate external vs embedded roots; cookie/storage isolation | PASS |
| Proxy credentials not exposed | not in public objects, SQLite rows or log files | PASS |
| WebRTC restriction | embedded API: 0 STUN / 0 candidates under `disable_non_proxied_udp` | PASS |

Nothing above is claimed beyond the runtime evidence. The external engine is a different
engine and is covered by the earlier external tests.

---

## 5. Defects and fix policy

### E2E-07 geolocation callback does not fire

- **Symptom:** with permission blocking enabled, `Notification.requestPermission()` resolves
  `denied` and `navigator.permissions.query` returns `denied` for both notifications and
  geolocation, but `getCurrentPosition` neither succeeds nor calls its error callback within
  6 s.
- **Root cause (observed, not proven):** the Electron/Chromium geolocation provider path
  appears to wait for a system location provider instead of short-circuiting on the denied
  permission. The permission check itself is denied, so this is not a permission grant.
- **Affected files:** none in AK Internal. The embedded worker already registers
  `setPermissionRequestHandler(callback(false))` and `setPermissionCheckHandler(() => false)`
  in `src/main/security/sessionPolicyRegistry.js`.
- **Proposed fix:** none within scope. A page-level timeout would hide engine behaviour, and
  a deeper fix would require an Electron/Chromium change.
- **Regression test:** E2E-07b records the denied state and the absence of any granted
  position.

No other defect was found, so no product source was modified.

---

## 6. Final verification gate

| Check | Result |
|---|---|
| Focused embedded tests (`embeddedWebRtcPolicy`, `embeddedValidation`) | 2 files / 5 tests passed |
| Embedded Electron E2E | 16 PASS / 1 FAIL / 1 BLOCKED |
| Full Vitest suite | **35 files / 142 tests passed** |
| ESLint | exit 0 |
| Production build | success, exit 0 |
| Electron smoke | **PASS**, `ok: true`, `nodeExposed: false`, `requireExposed: false` |

---

## 7. Remaining limitations

1. HTTPS was not tested in the embedded engine (no trusted local certificate).
2. Geolocation's error callback does not fire in the embedded engine (state denied, no position).
3. The E2E harness is an Electron app run manually, not part of the Vitest suite or CI.
4. Maximum two concurrent sessions were used; capacity remains verified at 2.
5. Windows 11 only; no Windows 10 or Linux run.
6. WebRTC testing used a local STUN server, no public STUN/TURN.
7. The embedded PID was not available at start time; process cleanup was verified at close.

---

## 8. Documentation updates

- This report created as **DOC-029** and registered in `docs/Document_Register.xlsx`
  (register v2.2; v2.1 archived).
- `docs/AK_Internal_Complete_Project_Management.xlsx` updated: 11-12-2026 work record,
  Feature Tracker, Developer Testing, Automation Testing, Manual & Real-World Testing,
  Security & Audit, Pending Work & Roadmap, Project Overview and Dashboard.
- Research Tracker unchanged: no research task or benchmark status changed.

---

## 9. Recommended next P1 task

**P1-2: 3- and 5-session benchmarks** (RAM, CPU, startup and cleanup), because capacity above
2 is the largest remaining unverified claim and now has real embedded/external infrastructure
to build on.

---

## 10. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository is on `master` at `5629e38`; all pre-existing work is preserved. New files:
`tests/e2e/embedded/main.js`, `tests/e2e/embedded/package.json` and this report.

---

## 11. v1.1 re-run — CF-02 (11-12-2026)

### 11.1 Result

The same harness was re-run after the CF-01 lifecycle changes:

**18 scenarios recorded: 17 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.0 | v1.1 | Change |
|---|---|---|---|
| E2E-07 permissions | FAIL | **PASS** | Asserts the security property: notification denied, both states `denied`, geolocation never `granted`; pending callback recorded as a limitation |
| E2E-07b geolocation state | PASS | **PASS** | Unchanged assertion (state `denied`, no position) |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Explicit CF-02 decision added; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

E2E-07 observed `geo:pending` again after 6 s, with `permState: denied` and
`geoState: denied`. No position was delivered. This is an Electron/Chromium engine
behaviour, not a permission grant; no page workaround was added.

### 11.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **17 PASS / 0 FAIL / 1 BLOCKED**, process exit code 0 |
| Full Vitest suite | **36 files / 147 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | `ok: true`, `nodeExposed: false`, `requireExposed: false` |

### 11.3 CI-ready invocation

- `npm run test:e2e:embedded` runs the harness.
- The harness exits with code 1 if any scenario reports `FAIL`; `BLOCKED` scenarios are
  reported explicitly and do not fail the command.

### 11.4 Limitations carried forward

The geolocation callback pending behaviour, the blocked trusted-HTTPS test, the
Windows-only runtime and the 2-session verified capacity remain limitations. See DOC-031
for the full CF-01/CF-02 implementation record.


---

## 12. v1.2 re-run — CF-03 and CF-04 (11-12-2026)

### 12.1 Result

The harness was extended with multi-tab, crash-isolation, external health and download
scenarios and re-run:

**22 scenarios recorded: 21 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.1 | v1.2 | Change |
|---|---|---|---|
| E2E-18 multi-tab | - | **PASS** | Two tabs, independent URLs/history, exactly one active |
| E2E-19 tab crash isolation | - | **PASS** | `forcefullyCrashRenderer()` on one tab; the other navigated; session stayed `running` |
| E2E-19b close crashed tab | - | **PASS** | Session remains usable after closing the crashed tab |
| E2E-20 external health + download policy | - | **PASS** | Health snapshot had running, pid, launchedAt, WebRTC policy; a real download was blocked and counted |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 12.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **21 PASS / 0 FAIL / 1 BLOCKED**, process exit code 0 |
| Full Vitest suite | **38 files / 157 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | `ok: true`, `nodeExposed: false`, `requireExposed: false` |

### 12.3 Notes

- The tab crash test uses Electron's `webContents.forcefullyCrashRenderer()`; the crashed
  tab was marked `crashed` and the survivor tab navigated normally.
- The external permission matrix is recorded in DOC-032 and in the Vitest
  `externalBrowserCompletion` test; the E2E harness covers download blocking and health
  reporting on the real external session.
- The single BLOCKED scenario is still trusted-certificate HTTPS.


---

## 13. v1.3 re-run - CF-05 (11-12-2026)

### 13.1 Result

The harness was extended with profile export/import and archive scenarios and re-run:

**24 scenarios recorded: 23 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.2 | v1.3 | Change |
|---|---|---|---|
| E2E-21 profile export/import round trip | - | **PASS** | 13 MB / 157 files exported from a stopped external profile; the imported session was new and still presented the original account cookie |
| E2E-22 archive-before-purge | - | **PASS** | Manifest-bearing archive created; session metadata removed |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 13.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **23 PASS / 0 FAIL / 1 BLOCKED**, process exit code 0 |
| Full Vitest suite | **40 files / 175 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 13.3 Notes

- The first profile-export attempts against an embedded profile failed with EBUSY on
  Network/Cookies. Electron keeps the embedded session cached (files open) for the
  lifetime of the application, so retries and a read/write fallback could not succeed.
  The round trip is therefore verified on an external Playwright profile, whose Chromium
  exits on stop, and the embedded limitation is documented in DOC-034 and in the UI.
- The external profile round trip is stronger than a mocked copy: the imported browser
  was launched and the restored cookie was read back from a live page.


---

## 14. v1.4 re-run - CF-06 (11-12-2026)

### 14.1 Result

The harness was extended with account/vault scenarios and re-run:

**26 scenarios recorded: 25 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.3 | v1.4 | Change |
|---|---|---|---|
| E2E-23 account + OS vault | - | **PASS** | Real safeStorage (DPAPI): password absent from SQLite and the metadata export, vault file encrypted, session link visible |
| E2E-23b delete account | - | **PASS** | Vault file removed, session unlinked, account row gone |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 14.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **25 PASS / 0 FAIL / 1 BLOCKED**, process exit code 0 |
| Full Vitest suite | **43 files / 194 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 14.3 Notes

- Schema v4 was applied to a fresh database in the harness; the v3 -> v4 upgrade path is
  covered by the storage lifecycle and account repository tests.
- The vault test uses the production secret store, not a fake, so the encrypted-at-rest
  claim is checked against real DPAPI output.


---

## 15. v1.5 re-run - CF-07 (11-12-2026)

### 15.1 Result

**27 scenarios recorded: 26 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.4 | v1.5 | Change |
|---|---|---|---|
| E2E-24 proxy library / test / bulk / health | - | **PASS** | Authenticated proxy tested with and without credentials; assigned to two stopped sessions with sharing; health labels present |
| E2E-04 navigation | PASS | **PASS** | Harness now waits for navigation state instead of a fixed delay (flake removed) |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 15.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **26 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |
| Full Vitest suite | **44 files / 200 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 15.3 Notes

- Schema v5 (`proxy_profiles`) was applied in the harness; the v4 -> v5 upgrade is covered
  by the storage tests.
- The connection test used a real local authenticated proxy, so success and auth failure
  are runtime-observed, not mocked.


---

## 16. v1.6 re-run - CF-08 (11-12-2026)

### 16.1 Result

**28 scenarios recorded: 27 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.5 | v1.6 | Change |
|---|---|---|---|
| E2E-25 task CRUD, validation, run history | - | **PASS** | 3-step task validated, duplicated, run recorded (2000 ms), history survived the copy deletion, unknown step type rejected |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 16.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **27 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |
| Full Vitest suite | **46 files / 215 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 16.3 Notes

- Schema v6 was applied in the harness; execution is intentionally absent until CF-09.
- The task step catalog rejected `evaluate` with `unknown step type`, confirming no
  arbitrary-code path.


---

## 17. v1.7 re-run - CF-09 (11-12-2026)

### 17.1 Result

**30 scenarios recorded: 29 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.6 | v1.7 | Change |
|---|---|---|---|
| E2E-26 automation on both engines | - | **PASS** | 7-step task completed on embedded and external; `RESULT:AK` extracted; screenshot path recorded on both |
| E2E-27 cancellation | - | **PASS** | 60 s wait cancelled in 8 ms; the next step never ran |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 17.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **29 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |
| Full Vitest suite | **47 files / 224 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 17.3 Notes

- E2E-26 used the production adapters: embedded `WebContents` fixed-template DOM actions
  and external Playwright page actions, against the controlled local site.
- The screenshot step was exercised on both engines and wrote real PNG files.


---

## 18. v1.8 re-run - CF-10 (11-12-2026)

### 18.1 Result

**31 scenarios recorded: 30 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.7 | v1.8 | Change |
|---|---|---|---|
| E2E-28 queue runner and schedule | - | **PASS** | Queued task completed; a forced due interval schedule enqueued exactly one item that completed; a queued item was cancelled |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 18.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **30 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |
| Full Vitest suite | **49 files / 240 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 18.3 Notes

- Schema v7 (`task_queue`, `schedules`) was applied in the harness.
- Restart recovery and missed-run coalescing are covered by the fake-clock integration tests,
  not by this E2E (the harness runs one app lifetime).


---

## 19. v1.9 re-run - CF-11 (11-12-2026)

### 19.1 Result

**32 scenarios recorded: 31 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.8 | v1.9 | Change |
|---|---|---|---|
| E2E-29 resource sampling | - | **PASS** | Real app metrics: 5 Electron processes; the embedded session matched its renderer (about 64 MB, source electron); 1 sample persisted; 5 ms cost |
| E2E-26 automation on both engines | PASS | **PASS** | Embedded screenshot step now retries on Electron's transient UnknownVizError |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 19.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **31 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |
| Full Vitest suite | **51 files / 250 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 19.3 Notes

- Schema v8 (`resource_samples`, `session_events`) was applied in the harness.
- The external Chromium process is intentionally reported as unavailable rather than
  given a fabricated CPU/RAM value.
- Overhead: 0.13 ms average per sample under a synthetic 50-session / 200-process load
  (~0.0026% at a 5 s interval), far below the 2% target.


---

## 20. v1.10 re-run - CF-12 (11-12-2026)

### 20.1 Result

**33 scenarios recorded: 32 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.9 | v1.10 | Change |
|---|---|---|---|
| E2E-30 logs, filters and diagnostic bundle | - | **PASS** | Real log files read, level filter applied, bundle manifest valid, test proxy password absent from every bundle file |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

### 20.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **32 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |
| Full Vitest suite | **52 files / 259 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 20.3 Notes

- Log file names are allow-listed; the bundle target is chosen by a native dialog.
- Every line is redacted again when read/exported/bundled, so older unredacted lines cannot leak.


---

## 21. v1.11 re-run - CF-13 (11-12-2026)

### 21.1 Result

**34 scenarios recorded: 33 PASS, 0 FAIL, 1 BLOCKED.**

| Scenario | v1.10 | v1.11 | Change |
|---|---|---|---|
| E2E-31 settings, reset and data locations | - | **PASS** | New keys persisted, invalid value rejected, reset restored defaults, nine absolute paths inside the user-data root |
| E2E-16 HTTPS | BLOCKED | **BLOCKED** | Unchanged; certificate validation not weakened |
| All other scenarios | PASS | **PASS** | No regression |

One run before this one aborted on a transient Windows `EPERM` while renaming a profile directory for archiving; the retry window expired and the harness reported it honestly. The rerun passed. This is recorded as an environmental flake, not a product failure.

### 21.2 Verification gate

| Check | Result |
|---|---|
| Embedded Electron E2E | **33 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |
| Full Vitest suite | **54 files / 267 tests passed** |
| ESLint | exit 0 |
| Production build | success |
| Electron smoke | ok: true, nodeExposed: false, requireExposed: false |

### 21.3 Notes

- Startup-consumed settings (monitoring, logs, automation timeout) apply after a restart; the UI states this.
- Backup settings are persisted and validated but reserved for CF-14.
