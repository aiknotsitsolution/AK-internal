# AK Internal — Independent Security Review

**Document ID:** not registered in this pass (next free register ID would be DOC-028; the register was not modified because this review is read-only by instruction)
**Version:** v1.0
**Date:** 2026-12-10
**Reviewer role:** Independent read-only security review
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, working tree with uncommitted Phase 4 and Multi-Session Privacy work
**Runtime inspected:** Windows 11 x64, Electron 45.6.2, Chromium 156, Node 24.23.0
**Code changes made:** none. This report is the only file created.

---

## 1. Executive summary

I inspected the implementation directly rather than trusting the documents. The Electron
security foundation is sound: the main window is sandboxed with context isolation, the
preload exposes an allow-listed API, every IPC handler validates the sender frame and its
arguments, secrets stay in `safeStorage`, SQLite stores no credentials, and embedded web
content gets its own persistent profile with `sandbox: true`.

I found **no High-severity vulnerability** and no way for one session to read another
session's cookies or storage through the application. I did find **five Medium-severity
lifecycle and honesty problems** that matter for the next phase, real-world testing:

1. A browser that fails to close within 5 seconds is still reported as stopped, and its
   profile lock is released, while the process may still be exiting (this is the
   close-timeout that already appeared once under load).
2. A launch that fails after the browser process was created is not closed by
   `SessionManager`, leaving an orphan browser with a released lock.
3. Concurrent start calls are not serialized, so a session can get two workers (external +
   embedded) with one silently orphaned.
4. Direct connectivity is still the silent runtime default; the new acknowledgement is
   advisory and only visible if someone runs an audit.
5. External-engine permission requests are still not denied (a Playwright API limit). The
   audit now says so, but the control does not block.

The 8 recent changes are present and behave as designed at unit level. Only the Tor
credential change is exercised against a running (mock) SOCKS daemon; the live rotation path
is verified with fakes, not with a real Electron session.

**Readiness:** the implementation is **ready for controlled real-world testing at 2
sessions**, but **not ready for unsupervised use** until findings F-01 to F-03 are fixed.

---

## 2. Scope, method and evidence standard

### 2.1 In scope

- Electron security: window options, preload, IPC, CSP, origin policy, permissions.
- Browser workers: `EmbeddedWebContentsWorker`, `LocalPlaywrightWorker`.
- `SessionManager`, profile locking, lifecycle and concurrency.
- `ProxyManager`, Tor provider/service/bridge, rotation, egress verification, leak tests.
- `PrivacyManager` and its diagnostics.
- SQLite schema, migrations and repositories.
- Profile isolation and secret handling.

### 2.2 Method

1. `git status`, branch and HEAD inspection (no git writes).
2. Direct reading of the implementation files listed in §4.
3. Cross-checking the documents (`DOC-022` audit, `DOC-023` threat model, `DOC-024`
   correlation research, `DOC-025` roadmap, `DOC-026` change map, `DOC-027` final report)
   against the code.
4. Re-running only non-browser checks on this host:
   - ESLint over the whole repository: exit 0, no findings.
   - Unit tests only (22 files / 86 tests): all pass, 10.2 s.
5. Integration results are cited from runs already made in this engagement; **no browser
   sessions were started during this review**, per the instruction not to start large
   numbers of browser sessions.

### 2.3 Evidence standard

- **Confirmed** — read in code and/or executed on this host.
- **Partially confirmed** — code read plus a test with fakes or a mock, not the real
  component.
- **Unverified** — no runtime evidence on this host; must not be treated as working.

---

## 3. Repository state inspected

`git status --porcelain` shows:

- Branch `master`, HEAD `5629e38` (`feat: add embedded browser and harden Electron origin security`).
- 30+ modified tracked files, including `src/core/session-manager/sessionManager.js`,
  `src/core/browser-manager/localPlaywrightWorker.js`,
  `src/main/browser/embeddedWebContentsWorker.js`,
  `src/main/security/permissions.js`, `src/main/ipc/index.js`,
  `src/main/windows/mainWindow.js`, `src/preload/index.cjs`,
  `src/shared/validation/proxy.js`, `docs/Document_Register.xlsx`,
  `docs/Research_Tracker.xlsx`.
- Many untracked files, including `src/core/proxy-manager/`,
  `src/core/privacy-manager/`, `src/main/proxy/`,
  `src/main/security/sessionPolicyRegistry.js`, `tests/integration/proxyNetworkIsolation.test.js`,
  `tests/integration/torAndPrivacyIsolation.test.js`, and the new audit/research documents.

All of this is uncommitted user work. Nothing was modified, staged, committed or deleted by
this review.

---

## 4. Verified architecture

| Layer | Files | What was verified |
|---|---|---|
| App entry / lifecycle | `src/main/index.js`, `src/main/lifecycle/shutdown.js`, `src/main/lifecycle/singleInstance.js` | Single-instance lock; shutdown coordinator deduplicates session shutdown and closes SQLite once; `before-quit` prevents double shutdown |
| Main window | `src/main/windows/mainWindow.js` | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`; loads local renderer file |
| Preload | `src/preload/index.cjs` | Allow-listed API only; no `ipcRenderer` exposure; channels mirrored from the shared JSON and enforced by `tests/unit/ipcChannels.test.js` |
| IPC | `src/main/ipc/index.js`, `src/main/proxy/proxyIpcHandlers.js`, `src/main/security/originPolicy.js` | Every handler calls `assertTrustedSender` before arguments; `isTrustedIpcEvent` requires top-level frame and exact app URL; session IDs length-checked; payloads object-checked; errors redacted |
| CSP | `src/main/security/csp.js` | Header-based CSP on the default session; production `script-src 'self'`, `connect-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` |
| Permissions / navigation | `src/main/security/permissions.js`, `src/main/security/sessionPolicyRegistry.js` | Default-session deny handlers; window-open deny; webview attach blocked; embedded origin allow-list for navigation and stricter http/https redirect policy; session-scoped handlers now idempotent |
| Embedded engine | `src/main/browser/embeddedWebContentsWorker.js` | `session.fromPath(profileDir)`; `setProxy` before first navigation; `sandbox`, `contextIsolation`, no `nodeIntegration`; fail-closed `will-navigate`; proxy `login` handler; `closeAllConnections` |
| External engine | `src/core/browser-manager/localPlaywrightWorker.js` | `launchPersistentContext` per profile; fail-closed `context.route`; download cancel; `clearPermissions`; process-tree termination fallback |
| Session lifecycle | `src/core/session-manager/sessionManager.js`, `src/core/session-manager/profileLock.js` | Per-profile `O_EXCL` lock with stale-PID recovery; status persistence; unexpected-exit handling; max-concurrency guard |
| Network | `src/core/proxy-manager/proxyManager.js`, `providers/*`, `verification/*` | Fail-closed `prepareForLaunch`; endpoint uniqueness; Tor consumer ref-counting; `IsolateSOCKSAuth`; `ControlPort 0`; loopback bridge with random Basic auth; egress verification never falls back to direct |
| Privacy | `src/core/privacy-manager/privacyManager.js`, `privacyPolicy.js`, `privacyDiagnostics.js`, `checks/*` | Standard non-spoofing policy; `randomizeFingerprint` forced false; honest limitation notes; status mapping |
| Storage | `src/core/storage/database.js`, `schema.js`, `migrations.js`, `repositories/*` | WAL, foreign keys, busy timeout, quick_check; versioned idempotent migrations; parameterized SQL; no credentials persisted |
| Secrets | `src/main/platform/secretStore.js` | `safeStorage` encryption; memory-only fallback when unavailable; no plaintext on disk |

---

## 5. Findings

Severity reflects impact on the product's stated promise (isolated, independently
manageable, auditable sessions), not abstract CVSS.

### F-01 — Medium — Failed browser close still marks the session stopped and releases its lock

**Location:** `src/core/session-manager/sessionManager.js` `stopSession()` (~818-859);
`src/core/browser-manager/localPlaywrightWorker.js` `close()` (220-265).

**Evidence:** `stopSession()` runs the cleanup in a `finally` block, so even when
`worker.close()` throws, it deletes the active worker, releases the profile lock and writes
`status = 'stopped'`. `LocalPlaywrightWorker.close()` races `context.close()` against a 5 s
timer (`DEFAULT_CLOSE_TIMEOUT_MS = 5000`), kills the process tree best-effort, and then
throws when `force` is false. This actually happened during the engagement:

```
FAIL tests/integration/browserLifecycle.test.js
Error: Failed to close browser cleanly: Browser close timed out
  at LocalPlaywrightWorker.close (localPlaywrightWorker.js:255)
  at SessionManager.stopSession (sessionManager.js:841)
```

It passed when re-run alone and on the next full run.

**Impact:** The renderer receives an error while the session is already reported stopped and
its lock is gone. A restart can then open the same profile while the previous Chromium
process is still exiting. If `_resolveBrowserPid()` returned `null`, or
`terminateProcessTree` fails, the browser becomes an orphan the app can no longer manage.
`terminateProcessTree` resolves unconditionally on Windows even when `taskkill` fails
(`src/main/platform/processControl.js:18-59`), so success is not detectable.

**Recommendation:** keep the lock until the process is confirmed dead; mark the session
`error`, not `stopped`, when close fails; force-terminate and verify PID liveness before
releasing; raise or make the timeout configurable; add a test for the rejection path.

### F-02 — Medium — Launch failure after partial browser creation leaks the browser and the lock

**Location:** `src/core/session-manager/sessionManager.js` `_executeLaunch()` (~758-810).

**Evidence:** The `catch` deletes `_activeWorkers` / `_activeModes`, calls `_releaseLock()`
and releases the Tor route, but never calls `worker.close()`. A worker can throw after its
browser already exists: `LocalPlaywrightWorker.launch()` creates the context at line 131 and
only afterwards registers `context.route` (162), `context.on('close')` (173) and the download
handlers (147-159). Any throw in that window leaves a running Chromium. The embedded
`launch()` similarly creates the `WebContentsView` before `addChildView` / `setBounds`.

**Impact:** Orphan browser or embedded view, released profile lock, stale SQLite status
`error`. The operator can start again and collide with the orphan.

**Recommendation:** in the `_executeLaunch` catch, `await worker.close({ force: true })`
before releasing the lock; add a fake worker whose `launch` throws after simulating partial
startup and assert `close` was called.

### F-03 — Medium — Start/delete and start/start races are not serialized

**Location:** `src/core/session-manager/sessionManager.js` `_prepareLaunch()` (~659-756),
`_executeLaunch()` (~758-810), `deleteSession()` (~432-517).

**Evidence:** The status check happens before two `await`s
(`proxyManager.prepareForLaunch`, `lockManager.acquire`). Two concurrent IPC calls
(`sessions:start` and `embedded:open`, or a double start) can both pass the check. External
and embedded use different profile directories, so the per-directory lock does not stop them.
`_executeLaunch` then overwrites `_activeWorkers` and `_activeLocks` (761-763); the first worker
and its lock handle are lost. A concurrent delete can remove the row while a start is in
flight, producing a running worker for a session no longer in `_sessions`.

**Impact:** Two browsers for one session, leaked lock file, leaked process, inconsistent
UI state. Requires concurrency (double click, automation), but the IPC surface allows it.

**Recommendation:** an in-memory per-session transition guard set synchronously before any
`await`; reject any second start/delete/rotate for that session until it completes; test with
`Promise.all`.

### F-04 — Medium — Direct connectivity remains the silent runtime default

**Location:** `src/renderer/pages/NewSessionPage.jsx` (checkbox block ~296-316);
`src/core/session-manager/sessionManager.js` `createSession()` (records the flag only);
`src/core/privacy-manager/checks/networkExposureAudit.js` (reports only).

**Evidence:** The acknowledgement is persisted in `policy_json` and reported as
`directDecision`, but neither creation nor `startSession()` requires it. An operator who
never opens the audit still gets a fully working direct session. `DOC-025` §R-2 records this
as a deliberate supersession of the original acceptance criterion; `DOC-027` §8.2 repeats it.

**Impact:** The most common real-world de-anonymization path (no proxy at all) is still
one click away with no blocking confirmation. The change improves honesty, not enforcement.

**Recommendation:** require the decision at start time (not create time) with an explicit
dialog, or show a persistent warning banner on running direct sessions. Keep creation
unblocked for the create-then-configure flow.

### F-05 — Medium — External sessions still cannot deny permission prompts

**Location:** `src/core/browser-manager/localPlaywrightWorker.js` `launch()` (143-145);
`src/core/privacy-manager/checks/permissionAudit.js`.

**Evidence:** Only `context.clearPermissions()` is called. Playwright exposes
`grantPermissions` / `clearPermissions`, not a deny handler. The audit now returns
`permissionDenialEnforced: false` for the external engine and the UI copy was corrected, but
the browser can still prompt and the operator can accept.

**Impact:** A privacy policy that says permissions are blocked is false for external
sessions at the engine level. This is an honest-label fix, not a control.

**Recommendation:** treat as a documented limitation; evaluate only supported engine
mechanisms. Do not simulate a denial in the audit.

### F-06 — Low — Verification labels can overstate the evidence

**Location:** `src/core/proxy-manager/proxyManager.js` `compareSessionEgress()` (100-146);
`src/core/privacy-manager/checks/webrtcAudit.js` (25); `verification/egressVerifier.js`.

**Evidence:**
- `verifiedCount` counts every session with `observedIp`, regardless of `binding.status`.
  `separationVerified` can therefore be true for two stale or unavailable bindings.
- `runtimeVerified: Boolean(runtimeHealth?.running)` means "the browser is running", not
  "the WebRTC policy was exercised".
- Egress verification runs through a separate Node transport, not through the tab
  (`proxyTransport.js`). Post-rotation ordering is now correct, but the label still
  describes route posture, not per-tab proof.

**Impact:** Operator over-trust, especially the words "verified" and "separationVerified".

**Recommendation:** rename to `routeVerification` / `distinctObservedIps`; count only
`status === verified`; label WebRTC as `policyReadBack` with a separate `iceTested: false`.

### F-07 — Low — Rotation can race an in-progress start or stop

**Location:** `src/core/session-manager/sessionManager.js` `rotateSessionProxy()` (~959-1010);
`src/main/browser/embeddedWebContentsWorker.js` `applyProxy()` (105-112);
`src/core/proxy-manager/providers/torSocksBridge.js` `updateCredentials()` (77-79).

**Evidence:** `isLive` is `Boolean(worker)`, which is true during `starting` and `stopping`.
During `starting`, `applyProxy` returns early if `_embSession` is not yet set (line 108), but
the binding is already rotated and verification runs; the launch then uses the proxy captured
earlier by `_prepareLaunch`. For Tor, `updateCredentials` only changes the credentials used by
new bridge tunnels; in-flight upstream sockets can stay on the old circuit until they close.

**Impact:** Stored route and live route can disagree for a window. No cross-session leak.

**Recommendation:** allow rotation only when `status === running`; serialize per session
(F-03 guard); for Tor, close the bridge's upstream sockets on rotation or document the
transition window.

### F-08 — Low — `allowDirectFallback` does not produce an actual direct fallback

**Location:** `src/shared/validation/proxy.js` (`DEFAULT_PROXY_POLICY`),
`src/core/session-manager/sessionManager.js` `_prepareLaunch()` (698-736),
`src/core/browser-manager/localPlaywrightWorker.js` (124-127),
`src/main/browser/embeddedWebContentsWorker.js` `buildElectronProxyConfig()` (12-29).

**Evidence:** With `allowDirectFallback: true` the app skips the hard pre-launch failure and
the fail-closed navigation block, but Chromium is still configured with a fixed proxy. On
proxy failure Chromium does not transparently reconnect directly. The flag therefore relaxes
verification and blocking, not routing.

**Impact:** The policy name promises a behaviour the runtime does not have.

**Recommendation:** document the real semantics, or rename to `allowProxyFailure`.

### F-09 — Low — Capacity documentation contradicts the code

**Location:** `src/shared/constants/defaults.js` (`DEFAULT_MAX_CONCURRENT_SESSIONS = 5`);
`src/shared/validation/settings.js` (`MAX_CONCURRENT_SESSIONS_LIMIT = 20`);
`docs/architecture/AK_Internal_Multi_Session_Privacy_Roadmap.md` §6.1;
`docs/audits/AK_Internal_Multi_Session_Privacy_Final_Report.md` §11.1.

**Evidence:** Both documents state "No hard session cap in code". The code defaults to 5
and accepts up to 20, while tested capacity is 2.

**Impact:** Planning error and possible resource exhaustion on an 8 GB host if the default
is trusted.

**Recommendation:** correct the documents; consider lowering the default on low-memory
hosts or showing a capacity warning at start.

### F-10 — Low — External Chromium runs without the OS sandbox

**Location:** `src/core/browser-manager/localPlaywrightWorker.js` `launch()` (109-127).

**Evidence:** No `chromiumSandbox` option is set; Playwright's default is `false`. The
embedded engine is sandboxed, the external one is not.

**Impact:** A renderer exploit in an external session has more reach. Already documented in
`DOC-023`, but it is a real difference between the two engines.

**Recommendation:** validate `chromiumSandbox: true` on Windows before enabling; document the
difference in the UI if not.

### F-11 — Low — GPC header and JS property disagree

**Location:** `src/main/security/permissions.js` (header injection),
`src/core/browser-manager/localPlaywrightWorker.js` (`extraHTTPHeaders`),
`src/core/privacy-manager/privacyDiagnostics.js` (note).

**Evidence:** `Sec-GPC: 1` is sent, but `navigator.globalPrivacyControl` is not set. The
W3C specification expects them to agree. The audit note now states header-only support.

**Impact:** A site checking the property sees "no GPC" while the header says otherwise.

**Recommendation:** keep the note; implement only if Electron exposes a supported
preference.

### F-12 — Low — Deleting a session preserves its browser data

**Location:** `src/core/session-manager/sessionManager.js` `deleteSession()` (485-517);
`src/preload/index.cjs` (`deleteSession` comment).

**Evidence:** The profile directory is never removed; the function returns
`profilePreserved: true`. This is documented in `DOC-023`/`DOC-027`, but an operator who
clicks "delete" may reasonably expect the account data to be gone.

**Impact:** Account cookies and storage remain on disk after deletion.

**Recommendation:** either implement an explicit purge with a confirmation and backup story,
or make the UI say "delete metadata only; browser data is kept".

### F-13 — Low — Any listener on the Tor SOCKS port is trusted as Tor

**Location:** `src/core/proxy-manager/providers/torService.js` `_ensureStarted()` (170-183).

**Evidence:** If `127.0.0.1:<torSocksPort>` is already listening, the service assumes an
external Tor daemon (`_externalDaemon = true`) without a Tor handshake.

**Impact:** A different local SOCKS service on that port would be used for Tor sessions.
Verification normally fails, but an open SOCKS proxy could route traffic unexpectedly.

**Recommendation:** probe with a SOCKS5 handshake or document the assumption.

### F-14 — Low / accepted — Plaintext secrets live in memory for the process lifetime

**Location:** `src/main/platform/secretStore.js` (13-56).

**Evidence:** `memoryFallback` caches serialized secrets after save/load and is only cleared
on delete. When `safeStorage` is unavailable, secrets are memory-only by design.

**Impact:** Accepted in-process exposure; a compromised renderer cannot reach it (no IPC
path), a compromised main process can.

**Recommendation:** no change required; keep the existing no-plaintext-on-disk property.

### F-15 — Low — Session policy disposal is not guarded against active navigation

**Location:** `src/main/security/sessionPolicyRegistry.js` `applySessionScopedPolicies()`.

**Evidence:** A policy-signature change disposes and re-registers handlers synchronously.
Today this happens only at a new launch after the previous session was stopped, but nothing
in the module enforces that precondition.

**Impact:** If a future caller applies a policy while a page is loading, a request could
escape the GPC/permission handlers during the swap window.

**Recommendation:** assert/guard "not running" at the call site or pass a running flag into
the registry.

### F-16 — Low — Create rollback leaves the empty profile directory

**Location:** `src/core/session-manager/sessionManager.js` `createSession()`.

**Evidence:** `fs.mkdirSync(profileDir, ...)` happens inside the guarded block, but the catch
removes the secret, allocation and DB row only.

**Impact:** Clutter; no data exposure (the directory is empty because the browser never
launched).

**Recommendation:** remove the directory only if it was created by this call and is empty.

### F-17 — Low — Crashes are recorded as `stopped`

**Location:** `src/core/session-manager/sessionManager.js` `_handleUnexpectedExit()`
(1104-1122).

**Evidence:** On an unexpected browser exit the session status becomes `stopped` with a
`lastError` string, not `error`.

**Impact:** The UI cannot reliably distinguish a clean stop from a crash except by reading
the error text.

**Recommendation:** use `error` status for unexpected exits.

---

## 6. Verification of the 8 recent changes

| # | Change | What the documents claim | What I could verify | Verdict |
|---|---|---|---|---|
| C-1 | Rotation integrity | Refuse running external; embedded apply → close sockets → verify; unblock only on verified | Logic present in `rotateSessionProxy`; 2 unit tests with fake workers assert refusal and call order. No test for verification failure keeping the block; no real Electron session; race with start/stop (F-07) | **Partially confirmed** |
| C-2 | Direct-connectivity decision | Explicit choice, persisted, audited | `privacyPolicy.js` validates the boolean; `createSession` persists it; audit returns `directDecision`; 3 unit tests. No enforcement (F-04); no UI test | **Partially confirmed** |
| C-3 | Audit label honesty | `pass_with_limitations` distinct from `pass` | Mapping in `privacyManager.runAudit`; unit test asserts `audited_pass_with_limitations` persistence and legacy rows remain readable | **Confirmed** |
| C-4 | Idempotent embedded policies | One registration per cached Session | `sessionPolicyRegistry.js` implements signature-keyed `WeakMap`; 4 unit tests with a fake session. No real `session.fromPath` runtime test; disposal guard missing (F-15) | **Partially confirmed** |
| C-5 | Orphan secret compensation | No secret/allocation survives a failed create | `createSession` try/catch deletes in-memory record, secret, allocation, DB row; 2 unit tests with failing repository. Empty profile dir remains (F-16) | **Confirmed for secrets/allocations** |
| C-6 | Endpoint normalization | Equivalent spellings collide | `normalizeProxyEndpoint` in `shared/validation/proxy.js`; `_findConflictingByServer` uses it; 3 unit tests. Display string unchanged | **Confirmed** |
| C-7 | Tor isolation credentials | `<torS0X>` username + random isolation password | `torProvider.allocateProxy` / `rotateProxy`; mock Tor server receives `<torS0X>0` and distinct passwords; integration test asserts it. Bridge-vs-Tor credential separation is true by code but untested (AC-7.4); real Tor unavailable | **Partially confirmed** |
| C-8 | Honesty flags and copy | `permissionDenialEnforced`, `gpcHeaderOnly`, direct decision | Implemented in `permissionAudit.js`, `networkExposureAudit.js`, `privacyDiagnostics.js`, `NetworkPage.jsx`; 2 unit tests cover engine and direct cases | **Confirmed** |

Summary: **3 fully confirmed at unit level, 5 partially confirmed, 0 contradicted.** None is
verified end-to-end in the real Electron embedded engine.

---

## 7. Confirmed versus unverified claims

| Claim | Source | Status | Evidence |
|---|---|---|---|
| ESLint clean | DOC-027 | **Confirmed now** | Re-ran over the repo: exit 0 |
| 26 test files / 92 tests pass | DOC-027 | **Confirmed** | 22 unit files / 86 tests re-run now; 4 integration files / 6 tests observed in this engagement |
| Production build succeeds | DOC-027 | **Confirmed earlier in engagement** | `vite build` exit 0; no source changes since |
| Electron smoke passes, Node not exposed | DOC-027 | **Confirmed earlier in engagement** | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Tested capacity 2 sessions | DOC-025/027 | **Confirmed** | Integration metrics and a headless measurement (§11) |
| Live Tor routing | DOC-025/027 | **Unverified** | No `tor.exe`; only a mock SOCKS daemon |
| Windows 10 / Linux | DOC-025/027 | **Unverified** | Windows 11 only |
| 5 / 10 / 100 sessions | DOC-025/027 | **Unverified** | Only 1-2 sessions measured |
| Embedded WebContentsView end-to-end | DOC-027 implied | **Unverified automatically** | No Electron E2E suite in `package.json`; only the smoke test, which does not open an embedded browser. Embedded worker tests use fakes |
| W-1 CSP enforced in packaged binary | DOC-022/027 | **Unverified** | Header CSP code confirmed; packaging not available |
| W-2 exact-origin checks | DOC-022/027 | **Confirmed at unit level** | `tests/unit/securityHardening.test.js`; `file://` prefix residuals remain open by design |
| External permissions blocked | UI before this cycle | **False, now corrected** | `clearPermissions` only; audit flag now false |
| "No hard session cap" | DOC-025 §6.1, DOC-027 §11.1 | **False** | Default 5, max 20 (F-09) |
| Profile data removed on delete | Common operator assumption | **False** | Profile preserved by design (F-12) |
| 8 recent changes work as documented | DOC-027 | **Partially** | §6 above |

---

## 8. Close-timeout investigation

**Question:** does the transient `Browser close timed out` indicate a real lifecycle risk?

**Observation:** during the engagement, one full test run failed in
`tests/integration/browserLifecycle.test.js > runs multiple independent visible sessions...`
with `Failed to close browser cleanly: Browser close timed out` at
`localPlaywrightWorker.js:255`, called from `sessionManager.js:841`. An isolated re-run and
the next full run passed.

**Code path:**

1. `SessionManager.stopSession()` sets `stopping`, then `await worker.close({ force: false })`.
2. `LocalPlaywrightWorker.close()` races `context.close()` against a 5 s timer
   (`DEFAULT_CLOSE_TIMEOUT_MS`).
3. On timeout it tries `terminateProcessTree(pid)` (best effort), then throws because
   `force` is false.
4. The `finally` in `close()` clears `_context` / `_pid` / `_running` regardless.
5. The `finally` in `stopSession()` releases the lock and writes `stopped` regardless.

**Why it can happen:** visible Chromium shutdown on a loaded 8 GB host can exceed 5 s,
especially while the whole Vitest suite is running. The test host had heavy parallel work.

**Risk assessment:** this is a **real but bounded** lifecycle risk (F-01), not just a flaky
test:

- The state written to SQLite and the UI says stopped while the process may still be alive.
- The profile lock is released early, so a restart can collide with the exiting browser.
- If the PID was never resolved, or `taskkill` fails, the process survives unmanaged;
  `terminateProcessTree` cannot report failure.
- The window-close and app-quit paths are safer because they call `shutdownAll()` with
  `force: true`; the risk is the explicit Stop button and embedded close.

**Conclusion:** the timeout itself is environmental, but the cleanup semantics turn it into
a state-consistency defect. It should be fixed before real-world testing stresses shutdown
(crashes, hangs, proxy failures). See F-01 for recommendations.

---

## 9. Security and privacy gaps

1. **Route verification is not tab verification.** Egress is measured through a separate
   Node connection with the same proxy/credentials. The browser tab could still differ
   (bypass rules, cached sockets, auth failure). Post-rotation ordering now reduces the gap
   (F-06).
2. **External engine is unsandboxed and cannot deny permissions** (F-05, F-10).
3. **Direct routing is the default runtime path** (F-04).
4. **Tor exit uniqueness is not guaranteed** and is only disclosed, not solved.
5. **Device-level correlation is not addressed** and must never be claimed as addressed:
   same UA, TLS stack, fonts, GPU, timezone, screen and behaviour across sessions.
6. **DNS posture is heuristic.** No OS-level DNS capture or canary was run (F-06, leak notes).
7. **WebRTC is policy-verified, not ICE-tested.** No STUN probe was performed.
8. **GPC is header-only** (F-11).
9. **Profile data survives deletion** (F-12).
10. **Same-user local process can read profiles and decrypt secrets** (OS boundary only,
    F-14).

---

## 10. Missing test coverage

Specific negative and failure-path tests that do not exist today:

| Area | Missing test |
|---|---|
| Shutdown | `stopSession` when `worker.close()` rejects: lock, status, process cleanup (F-01) |
| Launch | `_executeLaunch` when `worker.launch()` throws after partial startup: assert `worker.close()` (F-02) |
| Concurrency | `Promise.all([startSession, startEmbeddedSession])` and `startSession` + `deleteSession` (F-03) |
| Rotation | Verification fails after rotation → blocked flag retained; reason never contains credentials |
| Rotation | Rotate during `starting` / `stopping` is refused (F-07) |
| Embedded runtime | Real `WebContentsView`: proxy before first navigation, permission denial, download prevention, GPC header, fail-closed navigation, `closeAllConnections` |
| Session registry | Real `session.fromPath` reuse: one handler after repeated start/stop |
| External permissions | Assert `clearPermissions` is invoked at launch and that no denial is claimed |
| Downloads | Initial page download attempt is cancelled |
| IPC | Untrusted sender rejected on the main `ipc/index.js` channels, not only proxy handlers |
| Preload | Arbitrary channel names are unreachable through `window.api` |
| Secrets | Corrupted encrypted file; `safeStorage` unavailable fallback |
| Tor | Bridge Basic auth differs from Tor isolation credentials (AC-7.4); shutdown during an in-flight start |
| Storage | v2 → v3 migration with existing privacy/proxy rows; DB corruption during migration |
| Capacity | 3 and 5 session runs with per-process memory/CPU and orphan check |
| Crash | Real renderer/browser crash, restart, lock recovery, data persistence |
| Egress | `compareSessionEgress` with stale/unavailable statuses (F-06) |
| WebRTC | Actual ICE candidate test against a STUN server |

---

## 11. Resource usage and capacity constraints

### 11.1 Recorded measurements

| Date | Scenario | Startup | Memory signal | Source |
|---|---|---|---|---|
| 2026-12-09 | 1 visible Playwright session | 1.24 s | ~305 MB system free-RAM delta | `Research_Tracker` B-05 |
| 2026-12-10 | 2 visible Playwright sessions via `SessionManager` | 1.83 s / 2.82 s / 3.29 s (runs) | system free memory 692→469→292 MB; 534→375→548 MB; 716→400→443 MB | integration metrics |
| 2026-12-10 | 2 headless Playwright sessions, `about:blank` | 324 ms / 282 ms | 195 MB summed working set (~98 MB/session), 4 processes, 0% idle CPU over 5 s | independent measurement script |

The system free-memory numbers are host-wide and noisy (other processes allocate and free
concurrently), which is why they are not per-session RSS. The working-set figure is the
only trustworthy per-process number, and it is for headless sessions on a blank page, so it
is a lower bound.

### 11.2 Capacity constraints

- **Process model:** every external session is a full Chromium process tree (browser, GPU,
  network utility, renderer(s)). Embedded sessions share the Electron browser process but
  add at least one renderer/GPU workload per view.
- **Host:** 8 GB Windows 11. Electron shell + main window + SQLite typically add a few
  hundred MB before any session.
- **Tor:** one shared `tor.exe` daemon plus one loopback bridge per active Tor session.
- **Disk:** each profile grows with cache, IndexedDB and service workers; secrets, logs and
  the SQLite WAL add more. No retention or purge policy exists.
- **In-memory caches:** `session.fromPath` sessions stay cached for the app lifetime, so
  opening many distinct profiles over time grows memory even after views close.
- **Configured limits:** default 5 concurrent sessions, hard maximum 20
  (`DEFAULT_MAX_CONCURRENT_SESSIONS`, `MAX_CONCURRENT_SESSIONS_LIMIT`), both **above** the
  tested capacity of 2.

### 11.3 Assessment (estimate, not measurement)

- **2 sessions:** verified, comfortable on this host.
- **3 sessions:** plausible, should be measured; expect roughly 0.3-1 GB of browser memory
  plus app overhead depending on engine mix and page weight.
- **5 sessions:** the shipped default, but unverified and likely tight on 8 GB with other
  applications; must be measured before being recommended.
- **10 sessions:** high risk on this host; no evidence.
- **100 sessions:** not achievable on one 8 GB machine; would need distributed workers.

These estimates must not be promoted to facts without the benchmark in §13.

---

## 12. Recommended remediation order

**P0 — before real-world testing (lifecycle correctness):**

1. F-01: close-timeout state/lock semantics.
2. F-02: close the worker when launch fails.
3. F-03: per-session transition guard for start/stop/delete/rotate.

**P1 — before unsupervised use (honesty and control):**

4. F-04: enforce or prominently warn on direct connectivity at start.
5. F-06: rename/clarify verification fields.
6. F-07: restrict rotation to a fully running session.
7. F-08: correct `allowDirectFallback` semantics.
8. F-09: correct capacity documentation and default.

**P2 — hardening and evidence:**

9. F-10, F-05, F-11, F-13, F-15, F-16, F-17.
10. Real embedded-engine E2E harness.
11. Live Tor verification with approval.
12. 3/5-session benchmark.
13. Linux / Windows 10 runtime verification.
14. F-12: decide the profile-purge policy.

---

## 13. Real-world verification plan

### 13.1 Preconditions

- Fix P0 items (or run with a monitor and accept the risk explicitly).
- Use only authorized test accounts and a test site you control; do not use production accounts.
- Record branch/HEAD, build hash and host memory.
- Keep the app's own logs and a Task Manager / `Get-CimInstance Win32_Process` capture open.

### 13.2 Storage isolation (2 sessions)

1. Same site, two authorized test accounts, one session each.
2. In each session set distinct markers in cookies, `localStorage`, `sessionStorage`,
   IndexedDB, Cache Storage and a service worker.
3. Verify each session sees only its own markers, including after restart and after
   closing one session while the other stays open.
4. Inspect the two profile directories: distinct paths, distinct cookie databases,
   no shared files.
5. Repeat with two different sites in the two sessions.

### 13.3 Crash and restart recovery

1. Kill the renderer process of one session; confirm the app reports the exit and the session
   state is consistent (see F-17).
2. Kill the browser process tree; confirm unexpected-exit handling releases the lock and
   allows a restart.
3. Force a Windows "end task" during a page load; restart the same session; confirm the
   profile still opens and data persists.
4. Stop a session, verify no browser processes remain
   (`Get-CimInstance Win32_Process` filtered by profile path), then restart.

### 13.4 Network verification

1. Manual proxy: bind each session to a distinct proxy; load an IP echo page in each tab;
   compare the page-observed IP with the Node verifier's `observedIp` and with
   `compareSessionEgress`.
2. Tor: only if a `tor.exe` is supplied and approved. Verify a real circuit, rotate, and
   confirm the exit IP can repeat (expected).
3. DNS: run a DNS-leak page in each session; record which resolver is observed; treat the
   result as indicative, not proof.
4. WebRTC: run a WebRTC test page; confirm no local/public non-proxied candidates; compare
   with the `getWebRTCIPHandlingPolicy` read-back.
5. Fail-closed: while a session is running on a mandatory proxy, stop the proxy (or point it
   at a dead port); confirm navigation fails and no direct request succeeds. Use a local
   capture or the proxy's own log as evidence.
6. Disconnect and reconnect: confirm the health monitor marks the binding unavailable, the
   session blocks, and a restart with the proxy back restores service.

### 13.5 Session count matrix

| Sessions | Engine | What to record |
|---|---|---|
| 2 | external + external | startup, working set per process tree, CPU idle, stop cleanup |
| 2 | embedded + external | same, plus view memory |
| 3 | external | same |
| 5 | external | same, only proceed if the 3-session run is safe |

Stop criteria: system memory pressure, sustained high CPU, a close timeout, any orphan
process after stop, or any cross-session data visible.

### 13.6 What remains unverified afterwards

Even a successful campaign does not verify 10 or 100 sessions, Linux, Windows 10, or real Tor
on this host. Those stay in the resource-dependent category.

---

## 14. Final security readiness assessment

**Assessment: conditionally ready for controlled real-world testing; requires remediation
first for unsupervised use.**

- No High-severity vulnerability and no cross-session data disclosure path through the app
  were found.
- The Electron hardening (sandbox, context isolation, allow-listed preload, sender-validated
  IPC, header CSP, origin checks, `safeStorage`, parameterized SQLite) is in place and
  consistent.
- The 8 recent changes are real and directionally correct, but most are proven with fakes or
  mocks. The embedded engine still has no automated runtime test.
- The Medium findings are lifecycle and honesty issues that real-world testing will
  deliberately stress (close hangs, crashes, concurrent starts, direct sessions). Fixing
  F-01 to F-03 first will make the testing campaign produce trustworthy results instead of
  ambiguous failures.
- 2 sessions is the only defensible capacity number. 5 is the shipped default but unproven;
  10 and 100 must not be treated as verified.

Proceed with the controlled 2-session testing plan in §13 after addressing P0, and keep the
limitations in §9 visible in the product and the reports.

---

## 15. Remediation follow-up (2026-12-10)

F-01, F-02 and F-03 were remediated after this review. The findings above are kept unchanged
as the independent record. Details: `docs/audits/AK_Internal_P0_Lifecycle_Remediation_Report.md`.

- **F-01**: `LocalPlaywrightWorker.close()` now confirms process termination before clearing
  state; `SessionManager.stopSession()` releases the lock only after a confirmed close and
  otherwise keeps the runtime with an `error` state. The profile lock now records the browser
  PID so a surviving browser is not mistaken for a stale lock after an app crash.
- **F-02**: `_executeLaunch()` closes a partially created worker before releasing the lock or
  network route; cleanup failures keep the runtime tracked and are recorded separately from
  the original launch error.
- **F-03**: a synchronous per-session transition guard serializes start / embedded start /
  stop / delete / rotate, released in `finally`.

Verification after the fix: ESLint clean, 29 test files / 116 tests passed, build succeeded,
Electron smoke `ok: true`. Remaining limitations (main-PID-based termination confirmation,
no embedded Electron E2E, manual recovery after an unconfirmed close) are listed in the
remediation report.

## 16. Remediation follow-up (2026-12-11, CF-01)

F-09, F-16 and F-17 were remediated in the approved CF-01 lifecycle work, and the residual
race in F-03 was closed. The findings above remain unchanged as the independent record.
Details and test evidence: `docs/audits/AK_Internal_CF01_CF02_Implementation_Report.md`
(DOC-031).

- **F-17**: `_handleUnexpectedExit()` now records `error`, not `stopped`, and keeps a
  redacted `lastError`. Startup reconciliation also maps sessions that were active when the
  application exited to `error`, so a crash is distinguishable from a clean stop after a
  restart.
- **F-16**: `createSession()` rollback removes the profile directory only when this call
  created it, and only with a non-recursive `rmdirSync()` that cannot delete browser data.
- **F-09**: the code and UI now state that only **2** concurrent sessions are verified
  (`VERIFIED_MAX_CONCURRENT_SESSIONS`), warn above that count, and no longer present the
  default of 5 as measured capacity.
- **F-03 residual**: an unexpected exit that arrives during a lifecycle operation is queued
  and applied when the operation releases the transition guard. It is dropped for a deleted
  session or a clean stop, so a normal close is not misreported as a crash.

Verification after the fix: ESLint clean, **36 test files / 147 tests passed**, production
build succeeded, Electron smoke `ok: true`, Embedded Electron E2E **17 PASS / 0 FAIL /
1 BLOCKED**.

## 17. Remediation follow-up (2026-12-11, CF-04)

F-05 (external permissions were not denied) was re-examined in the approved CF-04 work. The
finding above remains the independent record and is not rewritten. Details:
`docs/audits/AK_Internal_CF03_CF04_Implementation_Report.md` (DOC-032).

- The automated matrix against the bundled Chromium 156 recorded: notification **denied**,
  geolocation **error:1**, and camera / microphone / clipboard-read **NotAllowedError**;
  no permission was ever granted. Most `navigator.permissions` states still report
  `prompt`, so the product does not claim they are `denied`.
- The privacy audit now separates verified denials (notifications, geolocation) from
  "never granted" evidence and keeps `permissionDenialEnforced` false for the external
  engine, because Playwright has no full deny API.
- Remaining risk: other permission APIs are unverified, and `NotAllowedError` can have
  non-policy causes. F-05 stays **Partially Fixed**; CF-18 owns the full matrix.
