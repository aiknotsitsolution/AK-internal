# AK Internal — Two-Session Real-World Test Report

**Document ID:** not registered in this pass (register untouched; next free ID would be DOC-028)
**Version:** v1.0
**Date:** 2026-12-10
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, uncommitted work preserved
**References:** `docs/audits/AK_Internal_Independent_Security_Review.md`,
`docs/audits/AK_Internal_P0_Lifecycle_Remediation_Report.md`
**Scope:** two independent external browser sessions, controlled local sites, failure/recovery
**Source changes:** none. This report is the only file added to the repository.

---

## 1. Summary

Two real Chromium sessions were run through the production `SessionManager`,
`LocalPlaywrightWorker`, `ProxyManager` and `ProfileLockManager` stack against two controlled
local test sites with two authorized test accounts (`alice`, `bob`).

**17 of 17 recorded tests passed** in the final run:

- separate accounts, cookies, localStorage and IndexedDB per session;
- closing one session leaves the other fully operational and does not release its lock or
  proxy allocation;
- restarting a session preserves its profile state;
- two different sites keep separate cookie/storage state;
- each session's traffic goes through its own configured proxy;
- graceful close, forced close, crash recovery, launch failure, repeated stop and
  start/stop conflicts all behaved correctly;
- all browser processes were gone after shutdown (final process sample: 0).

One earlier harness run failed T06 because of a wrong **test assumption**, not a product
defect: cookies are scoped by host, not by port, so two "sites" on `127.0.0.1` with different
ports share cookies. The test was corrected to use `127.0.0.2` for site two (see §6).

---

## 2. Test environment

| Item | Value |
|---|---|
| OS | Windows 11 x64 |
| App runtime inspected | Electron 45.6.2, Chromium 156, Node 24.23.0 |
| Harness runtime | Node 24.23.0 (`C:\Users\91626\AppData\Local\Programs\node-v24.23.0\node.exe`) |
| Browser engine | `playwright-core` 1.65.2 Chromium, **headed (visible)**, Playwright default `chromiumSandbox: false` |
| Sessions | 2 external sessions (`SessionManager` + `LocalPlaywrightWorker`) |
| Session A | `sess_mxhg3mpk_3e44ac`, proxy `http://127.0.0.1:12208` |
| Session B | `sess_mxhg3mpr_8c8062`, proxy `http://127.0.0.1:12209` |
| Test site 1 | Controlled local HTTP site on `127.0.0.1`, accounts `alice` / `bob` |
| Test site 2 | Controlled local HTTP site on `127.0.0.2` (distinct cookie host) |
| Proxies | Two controlled local HTTP forward proxies, tagged `A` / `B` |
| Storage | SQLite schema v3 in a temporary directory (`initializeStorage`) |
| Secrets | Shared in-memory secret store (no `safeStorage`, because the harness is not Electron) |
| Harness location | `C:\Users\91626\AppData\Local\Temp\opencode\ak-two-session\run.mjs` (outside the repo) |
| Raw evidence | `C:\Users\91626\AppData\Local\Temp\ak-2session-MxYViq\results.json` (ephemeral temp path) |

### 2.1 What this does and does not represent

The harness imports the **same production modules** the Electron app uses for external
sessions. It does not use the GUI, Electron's `safeStorage`, or the embedded
`WebContentsView` engine. Proxy credentials were not used (the local test proxies require no
authentication), so no credential handling was exercised in this run.

The test accounts are local synthetic accounts on a site we control; no production account
or third-party website was accessed.

---

## 3. Test cases and outcomes

All tests: engine = external Playwright Chromium (headed). Status is from the final run
(`results.json`, 17/17 PASS).

| ID | Test | Expected | Actual | Status |
|---|---|---|---|---|
| T01 | Start two independent external sessions | Both running, distinct PIDs and profile IDs | statuses `running/running`; PIDs `14208`, `3132`; profile IDs `sess_mxhg3mpk_3e44ac`, `sess_mxhg3mpr_8c8062`; startup 2246 ms / 3167 ms | **PASS** |
| T02 | Same test website, different authorized accounts | A sees alice, B sees bob | A `{account: alice, proxy: A}`, B `{account: bob, proxy: B}` | **PASS** |
| T03 | Cookies / localStorage / IndexedDB isolated | A has alice/A/A, B has bob/B/B, no crossover | cookie A `alice`, cookie B `bob`; storage A `{local: A, idb: A}`, B `{local: B, idb: B}` | **PASS** |
| T04 | Close one session, other remains operational | A stopped, B running and still bob | A `stopped`; B `running`; B `{account: bob, proxy: B}` | **PASS** |
| T05 | Restart first session, check persistence | alice cookie plus A localStorage/IDB survive | `running`; `{account: alice, proxy: A}`; `{local: A, idb: A}` | **PASS** |
| T06 | Two different test websites in separate sessions | Site two has its own empty cookie/storage; site one state survives | site two `{account: null, proxy: B}`, storage `{local: null, idb: null}`; back on site one `{account: bob, proxy: B}`, `{local: B, idb: B}` | **PASS** |
| T07 | Session-specific network configuration | A traffic through proxy A, B through proxy B | proxy tag seen for A: `["A"]`, for B: `["B"]`; proxy A handled 5 requests, proxy B 6 | **PASS** |
| T08 | Each running session owns its lock and allocation | Both lock files exist; distinct proxy servers | lock A `true`, lock B `true`; `http://127.0.0.1:12208` vs `http://127.0.0.1:12209` | **PASS** |
| T08b | Closing A does not release B lock/allocation | A lock gone, B lock present, B binding unchanged | lock A `false`, lock B `true`, binding unchanged `true` | **PASS** |
| T09 | Graceful browser close | A stopped, process gone, lock released | status `stopped`; PID before `21152`; process alive after `false`; lock `false` | **PASS** |
| T10 | Forced browser close | B stopped, process gone, lock released | status `stopped`; PID before `3132`; process alive after `false`; lock `false` | **PASS** |
| T11 | App restart while browser is alive | Lock acquisition refused because the browser PID is alive | lock browser PID `3132` = session PID `3132`; error `Profile is already in use by session "sess_mxhg3mpr_8c8062" (browser PID 3132).` | **PASS (controlled simulation)** |
| T12 | Browser crash recovery | Crash observed, tracking cleared, lock released | crash PID `4568`; process alive `false`; worker cleared `true`; status `stopped`; last error "Browser window closed or process terminated unexpectedly."; lock `false` | **PASS** |
| T13 | Launch failure compensated | Start rejected; no worker or lock retained | error `Mandatory proxy check failed (proxy_unreachable): Could not reach proxy 127.0.0.1:40007 (ECONNREFUSED).`; worker `false`; lock `false`; status `error` | **PASS** |
| T14 | Repeated Stop requests | One succeeds, concurrent duplicate rejected cleanly | `["fulfilled", "Session ... already has an operation in progress (stop). Wait for it to finish."]` | **PASS** |
| T15 | Start/stop conflicts | Both conflicting operations rejected by the guard | stop during start: `...operation in progress (start)...`; start during stop: `...operation in progress (stop)...` | **PASS** |
| T16 | Resource usage recorded | Numbers recorded, no pass threshold | 17 `chrome.exe` processes, 828 MB working set, 10.73 CPU-seconds, **4.2% idle CPU over 3 s**; after stop **0 processes / 0 MB**; host free memory 702 -> 949 MB | **PASS** |

Session IDs are the app-generated non-sensitive identifiers. No password, cookie value,
token or proxy credential is included in this report; `alice`/`bob` are local test labels.

---

## 4. Evidence

### 4.1 Raw run

- Final run: `C:\Users\91626\AppData\Local\Temp\ak-2session-MxYViq\results.json`
- Summary: `{"passed": 17, "failed": 0}`.

### 4.2 Key observed facts

- Two sessions launched with **distinct browser PIDs** and **distinct profile directories**.
- Each session kept its own account cookie (`alice` vs `bob`) and its own
  localStorage/IndexedDB markers (`A` vs `B`), including after a restart.
- Site two (different host) had no cookie and empty storage until used; returning to site one
  kept bob's state.
- Requests to the target site carried proxy tag `A` for session A and `B` for session B,
  proving per-session proxy routing in the real browser.
- Stopping A removed only A's lock; B's lock and proxy binding were unchanged.
- After the crash test the worker entry was cleared, the lock file was gone, and the browser
  PID was dead.
- The final process sample found **zero** `chrome.exe` processes referencing the test profile
  root, i.e. no surviving browser processes at the end of the run.

### 4.3 Not persisted

No screenshots were saved. The evidence is textual (JSON results plus process samples). The
temp path above is ephemeral and will be removed by the OS.

---

## 5. Confirmed limitations

1. **Two sessions only.** No 3- or 5-session measurement was performed, by instruction.
   Capacity remains verified only at 2 sessions.
2. **External engine only.** The embedded `WebContentsView` engine was not exercised; it
   needs the Electron runtime. Its isolation and lifecycle remain covered by code
   inspection and unit tests with fakes.
3. **Not the GUI.** The harness drives the production core stack directly. Renderer, IPC
   and `safeStorage` were not part of this test.
4. **T11 is a controlled simulation.** The app PID in the lock file was replaced with `0`
   while a real browser was alive; the process was not actually restarted. It verifies the
   lock ownership logic, not a real crash/restart of the Electron app.
5. **T13 is a pre-launch failure.** The proxy was unreachable, so `startSession` failed
   before Chromium started. A failure *after* browser creation is covered by unit tests with
   fakes, not reproduced with real Chromium.
6. **Process-tree termination** is evidenced by the final zero-process sample and by the
   dead main PIDs. Individual child PIDs were not tracked one by one.
7. **CPU/memory numbers are host-wide and noisy.** Working set is summed over matching
   `chrome.exe` processes; system free memory is not per-session RSS.
8. **No real third-party site or real account** was tested, by instruction. Fingerprint and
   account-linkage behaviour on real platforms is out of scope.
9. **No Tor** was installed or tested; network verification for Tor remains blocked.

---

## 6. Failed or blocked cases

- **Final run:** none.
- **Earlier harness run:** T06 failed because site one and site two were both on
  `127.0.0.1` with different ports. Cookies are host-scoped, so both origins shared the
  `account=bob` cookie. This is expected browser behaviour, not an AK Internal defect. The
  harness was corrected to host site two on `127.0.0.2`; T06 then passed.
- **Blocked for this campaign (not attempted):** embedded-engine real-world flow, live Tor
  routing, 3/5/10/100 session capacity, Linux/Windows 10.

---

## 7. Recommendations for network verification

1. **Manual proxy with a real egress endpoint:** bind each session to a distinct
   authenticated manual proxy, load an IP echo page in the tab, and compare the tab-observed
   IP with `ProxyManager.verifySessionEgress()` and `compareSessionEgress()`. This closes the
   "verification measures the proxy, not the tab" gap.
2. **Fail-closed under real disconnect:** while a session is running on a mandatory proxy,
   stop the proxy or point it at a dead port, then attempt navigation and capture traffic
   (proxy log or packet capture with approval) to prove no direct request escapes.
3. **DNS:** run a DNS canary page in both sessions and record the observed resolver. Treat it
   as indicative; OS-level DNS capture needs approval.
4. **WebRTC:** run a STUN-based ICE test and confirm no non-proxied local/public candidates,
   then compare with the `getWebRTCIPHandlingPolicy()` read-back.
5. **Tor:** only after explicit approval to install `tor.exe`. Then verify real circuit
   routing, rotation, and the fact that exit IPs may repeat.
6. **Keep the matrix at two sessions** for network work; capacity stays at 2 until a separate benchmark.
7. **Prefer per-process RSS** (`Get-Process -Id ... WorkingSet64`) over system free memory for capacity numbers.
8. **Add an automated Electron embedded test** before claiming embedded real-world results.

---

## 8. Readiness for network verification

**Yes, ready for network verification of the manual-proxy path, with conditions.**

- Two-session storage, account, proxy-routing and lifecycle behaviour is verified on real
  Chromium with controlled infrastructure.
- Network verification can proceed for manual proxies, DNS canary observation, WebRTC policy
  checks and fail-closed disconnect testing.
- Tor verification is **blocked** until a Tor executable is approved and installed.
- Capacity claims must stay at **2 sessions**; do not treat 5, 10 or 100 as verified.
- The embedded engine and the Electron GUI still need their own runtime verification.

No source code was modified for this test, and no Git commit, push, reset, clean, checkout,
staging or branch switch was performed.
