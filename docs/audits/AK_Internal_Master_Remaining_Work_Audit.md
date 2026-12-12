# AK Internal — Master Remaining Work & Feature Gap Audit

**Document ID:** not registered in this pass (register untouched; next free register ID is DOC-028)
**Version:** v1.0
**Date:** 2026-12-10
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, 104 pre-existing changed/untracked status entries (105 after this report), all prior work preserved
**Mode:** read-only audit. No source, docs, spreadsheet, register, tracker, schema or Git state was modified. This report is the only file created.
**Runtime under discussion:** Electron 45.6.2, Chromium 156, Node 24.23.0, Windows 11 x64

---

## 1. Executive summary

AK Internal is a strong **browser-session isolation and network-policy foundation** with a
working Electron security baseline. It is **not yet a complete product** and **not
release-ready**.

- **Working and verified on this host:** session create/start/stop/delete, external
  Playwright sessions, embedded `WebContentsView` sessions (code path), SQLite v3 storage,
  manual proxy binding, Tor adapter (mock/live-binary absent), fail-closed policy, egress
  verification, two-session storage isolation, crash recovery, P0 lifecycle remediation,
  and headed/embedded WebRTC policy suppression.
- **Verified capacity:** **2 external sessions** (real measurements). The code default is 5
  and accepts up to 20; 3, 5, 10 and 100 sessions are unverified.
- **Major missing product areas:** Account Manager, Automation Engine, Task Queue/Scheduler,
  resource monitoring dashboard, log viewer, backup/restore, packaging/release.
- **Security posture:** no High-severity vulnerability was found in the last independent
  review; several Medium items remain open (headless WebRTC, external permission prompts,
  direct-connect default, profile data retention, external OS sandbox).
- **Platform readiness:** Windows 11 only. Windows 10, Linux, packaging, signing and
  auto-update are absent or unverified.

Readiness verdict: suitable for **controlled local testing** with 2 sessions and an
explicitly configured proxy; **not ready for reliable daily use or release**.

---

## 2. Scope, method and evidence quality

### 2.1 Method

1. Inspected Git state and the complete `src/` tree (104 entries, including assets).
2. Read the renderer routes and all six pages, the preload bridge, IPC handlers, main
   lifecycle, security modules, both browser workers, `SessionManager`, `ProxyManager`,
   Tor service/provider/bridge, Privacy Manager and SQLite schema/repositories.
3. Searched the source for automation, scheduler, backup, monitoring and packaging code.
4. Cross-checked the current architecture, roadmap, research tracker, register and audit
   reports produced during the engagement.
5. Reconciled the 17 independent security findings against the current code and later
   verification work.

No heavy browser test was run for this audit, per instruction. Runtime evidence is cited from
the verification work done earlier in this engagement and labelled as such.

### 2.2 Evidence labels

- **Measured** — executed on this host during the engagement (tests, probes, benchmarks).
- **Code-verified** — read directly in the current source, no runtime experiment.
- **Reported** — documented previously, not independently re-checked here.
- **Assumed** — engineering judgement, not evidence.

---

## 3. Current project state

### 3.1 Repository

- Branch `master`, HEAD `5629e38` (`feat: add embedded browser and harden Electron origin security`).
- 104 status entries at audit start: 37 modified tracked files and many untracked modules
  (privacy manager, proxy manager, renderer pages, tests, documents). This report adds one
  untracked file. All prior work is preserved.
- No commits were made during the engagement.

### 3.2 Source inventory (current tree)

| Layer | Modules present |
|---|---|
| Main | `index.js`, `windows/mainWindow.js`, `ipc/index.js`, `proxy/proxyIpcHandlers.js`, `security/{csp,originPolicy,permissions,sessionPolicyRegistry}.js`, `lifecycle/{singleInstance,shutdown,smokeTest}.js`, `platform/{secretStore,processControl}.js`, `app/{config,paths}.js`, `browser/embeddedWebContentsWorker.js` |
| Core | `session-manager/{sessionManager,sessionStore,profileLock}.js`; `browser-manager/{browserWorker,localPlaywrightWorker}.js`; `proxy-manager/{proxyManager,proxyRotationManager,proxyHealthMonitor}.js` + `providers/*` + `verification/*`; `privacy-manager/{privacyManager,privacyPolicy,privacyDiagnostics}.js` + `checks/*`; `storage/{database,schema,migrations,index}.js` + `repositories/*`; `logging/{logger,redact}.js` |
| Renderer | 6 routes (Overview, New Session, All Sessions, Running Sessions, Network & Proxies, Settings), 5 hooks, 3 components, API service |
| Shared | IPC channel constants, validation (`session`, `proxy`, `settings`, `embedded`), defaults, `batchRunner`, `gridLayout`, `format` |

**Absent modules (searched, no matches):** automation engine, task queue, scheduler, cron,
backup/restore, resource monitor, log viewer.

### 3.3 Test inventory

- 32 test files, **124 tests**, all passing at the last full run.
- Unit: 27 files / 118 tests (fakes, mocks, temp SQLite).
- Integration: 5 files / 6 tests (real Chromium where noted: browser lifecycle, proxy
  isolation, Tor bridge with mock daemon, storage lifecycle, WebRTC policy).
- **E2E: none.** No Electron embedded-engine E2E suite exists; only the Electron smoke test.

### 3.4 Documentation state

Register holds DOC-001…DOC-027 (v2.0). Recent unregistered audits: independent security
review, P0 lifecycle remediation, two-session real-world test, manual proxy network
verification, WebRTC investigation and fix. DOC-005 is corrupt/unreadable and untouched.
README describes Phase 4 as implemented and lists account management, residential API keys and
automation as deferred.

---

## 4. Feature completion matrix

Status definitions: **Verified** = real runtime evidence on this host; **Partial** =
implemented but only partially verified or incomplete; **Unverified** = implemented, no
runtime evidence; **Not implemented**; **Blocked** = needs unavailable environment;
**Decision needed**.

| # | Area | Status | Evidence | Main gap |
|---|---|---|---|---|
| 1 | Browser Session Management | **Verified (2 sessions)** | Real start/stop/restart/crash, locks, concurrency guard, P0 fixes, 124 tests | 3/5/10 capacity unmeasured; default 5 exceeds tested 2 |
| 2 | Embedded Browser | **Partial** | `WebContentsView`, `session.fromPath`, nav controls, bounds, permission denial, WebRTC probe | No automated Electron E2E; multi-tab absent; real proxy-auth path unverified |
| 3 | External Browser | **Verified (2 sessions)** | Playwright persistent contexts, proxy routing, storage isolation, crash/close | Headless WebRTC unprotected; OS sandbox off; downloads/permissions limits |
| 4 | Account Management | **Not implemented** | No module, page or IPC; README defers it | No account store, grouping, credential vault, import/export |
| 5 | Profile Management | **Partial** | Per-session profile dirs, separate roots, lock, preserved on delete | No purge, backup, import/export or profile inspector UI |
| 6 | SQLite Storage | **Verified** | Schema v3, WAL, migrations v1→v3, 4 repositories, corruption and rollback tests | No backup/restore, retention or vacuum policy |
| 7 | Network & Proxy Management | **Partial** | Manual provider, policies, uniqueness, egress, leak tests, rotation, fail-closed | Distinct-egress proxies untested; tab-level proof absent; external proxy auth matrix thin |
| 8 | Tor Integration | **Blocked (live)** | Shared service, `IsolateSOCKSAuth`, `ControlPort 0`, bridge, provider, `<torS0X>` creds, mock tests | No `tor.exe` installed; live circuit/rotation unverified |
| 9 | IP Verification & Rotation | **Partial** | Real IP comparison, shared-IP honesty, rotation ordering fix | Rotation live only unit-tested; verifier is Node transport, not tab |
| 10 | Browser Privacy Manager | **Partial** | Policy persistence, audits, SQLite, UI | External permissions cannot be denied; GPC property not set; WebRTC audit has no ICE probe |
| 11 | WebRTC & DNS Protection | **Partial** | Headed external + embedded WebRTC measured effective; DNS proxy-side observed | Headless WebRTC ignores the switch; DNS canary blocked; no OS-level DNS proof |
| 12 | Automation Engine | **Not implemented** | No module/page; Overview marks it Phase 6+ | No script runner, step engine or browser automation UI |
| 13 | Task Queue & Scheduler | **Not implemented** | No module; only sequential UI batch helpers (`batchRunner`) | No persistent queue, cron, retries or worker pool |
| 14 | Monitoring & Resource Management | **Partial** | Proxy health monitor, session status, test metrics | No live CPU/RAM dashboard, alerts, history or per-session resource sampling |
| 15 | Logs & Diagnostics | **Partial** | Redacted file logger, leak test, privacy audit, per-session errors | No log viewer, export, retention or diagnostic bundle |
| 16 | Backup & Recovery | **Not implemented** | `backupsDir()` reserved only | No DB backup/restore, profile backup, export or disaster recovery |
| 17 | Security & Permissions | **Verified with residuals** | Sandbox, context isolation, allow-listed preload, sender-validated IPC, header CSP, `safeStorage`, parameterized SQL | W-2 `file://` residual, external sandbox off, external permission prompts, same-user OS boundary |
| 18 | Application Packaging & Release | **Not implemented** | No packager dependency or script; README says Phase 7 | No installer, signing, auto-update, versioned release or packaged CSP test |

### 4.1 Feature-count summary

- Verified: 4 (sessions, external browser, SQLite, security baseline)
- Partial: 8 (embedded, profiles, network/proxy, IP verification, privacy, WebRTC/DNS, monitoring, logs)
- Blocked: 1 (live Tor)
- Not implemented: 5 (accounts, automation, scheduler, backup, packaging)

---

## 5. Security audit reconciliation (F-01 … F-17)

Previous statuses are from `docs/audits/AK_Internal_Independent_Security_Review.md`.
"Current status" reflects the code as it stands now.

| ID | Previous | Current code evidence | Verification evidence | Current status | Remaining risk | Recommended action |
|---|---|---|---|---|---|---|
| F-01 | Medium: close timeout still marked stopped | `LocalPlaywrightWorker.close()` confirms PID death before clearing; `SessionManager.stopSession()` keeps worker/lock on failure; lock records `browserPid` | 10 unit tests; integration suite; close-timeout flake no longer falsely stops | **Fixed** | Confirmation is main-PID based; child survival possible; app-quit still cannot refuse | Keep; add child-process check if feasible |
| F-02 | Medium: partial launch orphan | `_executeLaunch()` closes partial worker before releasing lock/route; retains tracking on cleanup failure | 6 unit tests; no real post-creation failure reproduced | **Fixed (unit-verified)** | Cleanup failure needs manual stop retry | Add a real failure-injection test when feasible |
| F-03 | Medium: start/delete/start races | `_transitions` guard on start/embedded/stop/delete/rotate, released in `finally` | 8 unit tests incl. concurrent starts; full suite | **Fixed (unit-verified)** | Exit handler not serialized; shutdown can race an in-flight transition | Document; optionally serialize exit handling |
| F-04 | Medium: direct routing silent default | Acknowledgement persisted and audited; creation/start not blocked | Unit tests for persistence/audit | **Open (advisory only)** | Operator can still run direct without noticing | Enforce at start or persistent warning |
| F-05 | Medium: external permissions not denied | `clearPermissions()` only; audit now `permissionDenialEnforced: false`; UI wording corrected | Code + audit tests | **Open (engine limitation)** | Site can prompt and be accepted in external sessions | Evaluate a supported deny mechanism; otherwise keep explicit limitation |
| F-06 | Low: verification labels overstate | WebRTC audit now honest; `compareSessionEgress()` still counts any `observedIp` regardless of status; egress is Node transport | WebRTC tests; code inspection | **Partially fixed** | Stale IP can look verified; tab route not proven | Require `status === verified`; rename separation fields |
| F-07 | Low: rotation races | Transition guard; rotation refused unless fully running; embedded apply→close→verify | 2 rotation unit tests | **Partially fixed** | Tor bridge upstream sockets can outlive credential rotation | Close bridge upstream sockets on rotation |
| F-08 | Low: `allowDirectFallback` semantics | Unchanged: relaxes verification/blocking, does not route direct | Code inspection | **Open** | Policy name overpromises | Rename or document |
| F-09 | Low: capacity docs contradict code | Default 5, max 20, tested 2; DOC-025/DOC-027 still say "no hard cap" | Code + measurements | **Open (documentation)** | Planning error, resource exhaustion | Correct documents; align default |
| F-10 | Low: external Chromium unsandboxed | `chromiumSandbox` not set (Playwright default false) | Code inspection | **Open** | Renderer exploit reach | Validate `chromiumSandbox: true` matrix |
| F-11 | Low: GPC header/property mismatch | Header only; property not overridden; notes updated | Code inspection | **Open (documented)** | Inconsistent signal | Implement only with a supported API |
| F-12 | Low: profile data survives delete | `deleteSession()` preserves profile dir; preload comment says so | Code inspection | **Open (by design)** | Operator may think data is gone | Decide purge policy and UI wording |
| F-13 | Low: any listener on Tor port trusted as Tor | `TorService._ensureStarted()` probes the port only | Code inspection | **Open** | Wrong local service could be used | SOCKS handshake check |
| F-14 | Low: plaintext secrets cached in memory | `secretStore` memory map | Code inspection | **Accepted** | In-process exposure | No change |
| F-15 | Low: policy disposed during navigation | Registry disposes on signature change with no running guard | Code inspection | **Open** | Request could escape during swap | Guard at call site |
| F-16 | Low: empty profile dir left after failed create | `createSession()` catch does not remove the directory | Code inspection | **Open** | Clutter only | Remove empty dir |
| F-17 | Low: crash recorded as stopped | `_handleUnexpectedExit()` writes `stopped` + `lastError` | Two-session test T12 observed exactly this | **Open (confirmed)** | Crash indistinguishable from clean stop | Use `error` status |

**Summary:** 3 fixed (F-01…F-03), 2 partially fixed (F-06, F-07), 1 accepted (F-14),
11 open (F-04, F-05, F-08…F-13, F-15…F-17). No finding was reopened without new evidence.

---

## 6. Network and privacy audit

| Topic | Measured | Current state | Gap / assumption |
|---|---|---|---|
| Headed external WebRTC | **Measured** | `--webrtc-ip-handling-policy` suppresses STUN/candidates | Requires the correct switch; regression test exists |
| Headless external WebRTC | **Measured** | Switch ignored by the headless shell; STUN and `srflx` still gathered | **Unprotected headless mode**; needs a decision |
| Embedded WebRTC | **Measured** | `setWebRTCIPHandlingPolicy` → 0 STUN, 0 candidates | Only manual Electron probe, no automated E2E |
| DNS | **Measured (proxy-side)** | Browser sends hostnames to the proxy; proxy resolves | Controlled canary unavailable; no OS-level/DoH proof |
| Tab egress vs Node verifier | **Measured (local proxies)** | Tab IP = verifier IP = host IP; shared-IP honesty correct | Same host egress; not proof for remote proxies |
| Session-wise proxy binding | **Measured** | Distinct endpoints, locks and bindings; closing one keeps the other | Two sessions only |
| Tor daemon / circuit isolation | **Mock-verified** | Shared daemon, `IsolateSOCKSAuth`, `<torS0X>` credentials, bridge | No live `tor.exe`; exit reuse unquantified |
| IP rotation integrity | **Unit-verified** | External refuses while running; embedded applies then verifies | No live embedded rotation test |
| Fail-closed | **Measured** | Dead proxy → blocked flag, navigation fails, 0 proxy requests | No packet capture; direct traffic not proven absent |
| External sandbox | **Code-verified** | Not enabled | Real isolation is process/profile only |
| Permission limitations | **Code-verified** | External cannot deny; audit now honest | Residual prompt risk |
| GPC consistency | **Code-verified** | Header only; JS property untouched | Site-visible mismatch |
| Profile retention | **Code-verified** | Delete removes metadata, keeps browser data | Privacy expectation mismatch |

**Assumptions that must not be promoted to facts:** that a verified egress IP proves a tab's
route; that Tor circuits imply distinct exits; that DNS is never resolved locally; that
headless sessions are protected by the WebRTC policy.

---

## 7. Testing and platform gaps

| Gap | Status | Why it matters |
|---|---|---|
| Real Electron embedded-engine E2E | **Missing** | Embedded browser is a core advertised mode, tested only with fakes and one manual WebRTC probe |
| Browser crash/recovery | **Partial** | Real external crash covered; embedded `render-process-gone` not tested |
| Session concurrency | **Partial** | Unit-tested; no stress test of concurrent IPC under load |
| 3-session and 5-session benchmarks | **Missing** | Default is 5 but only 2 are verified |
| Live Tor tests | **Blocked** | No `tor.exe` approved/installed |
| DNS canary tests | **Blocked** | No canary domain or packet capture |
| Packaged binary CSP test | **Missing** | W-1 verified on `file://` in dev build; packaged app pending |
| Windows 10 tests | **Missing** | Supported platform per README |
| Ubuntu/Debian tests | **Missing** | Secondary supported platform per README |
| Headless WebRTC regression | **Missing** | Headless remains unprotected |
| External sandbox launch matrix | **Missing** | `chromiumSandbox: true` untested |
| Backup/restore tests | **Missing** | No implementation |
| IPC fuzz/negative matrix | **Partial** | Sender validation tested on proxy handlers, not every channel |
| Permission denial matrix | **Partial** | Embedded deny tested; external limitation only documented |

---

## 8. Prioritized implementation roadmap

### P0 — Security/correctness blockers

| ID | Item | Dependency | Acceptance criteria | Tests | Risk |
|---|---|---|---|---|---|
| P0-1 | Headless WebRTC exposure | None | A headless restricted session produces 0 STUN requests and 0 candidates; or headless is refused/warned when the policy is enforced | Local STUN probe in headless mode | Switching to full Chromium new headless may change behaviour/perf |
| P0-2 | Direct-connect enforcement | None | Starting a session with no proxy requires an explicit confirmation or shows a persistent warning; audit records `unacknowledged` | Start/create matrix | UI friction |
| P0-3 | External permission honesty/control | Playwright/Chromium capabilities | No UI or audit implies external denial; a supported deny mechanism evaluated | Permission matrix | Engine may not support it |
| P0-4 | Profile retention decision | Owner decision | Delete either purges browser data with confirmation, or the UI says metadata-only | Delete/restore test | Destructive; needs backup story |
| P0-5 | `compareSessionEgress` correctness | None | Only `status === verified` counts; stale IPs cannot set `separationVerified` | Unit test with stale binding | Low |

### P1 — Required before reliable daily use

| ID | Item | Dependency | Acceptance criteria | Tests | Risk |
|---|---|---|---|---|---|
| P1-1 | Real embedded E2E harness | Electron test runner decision | Embedded start/navigate/stop/proxy/permission flow automated | New Electron E2E | Flakiness, CI complexity |
| P1-2 | 3- and 5-session benchmark | P0-1 done | RAM/CPU/startup/cleanup recorded; default aligned to measured capacity | Benchmark script | 8 GB host may cap at 3 |
| P1-3 | Backup/restore | P0-4 | SQLite + secrets + profile metadata export/import with integrity check | Round-trip test | Secret re-encryption |
| P1-4 | DNS canary | Approval + canary domain | Browser DNS path observed under proxy and direct; limitations recorded | Canary probe | Requires infrastructure |
| P1-5 | External sandbox validation | Launch matrix | `chromiumSandbox: true` works on Win11 or is documented unsupported | Launch matrix | May break under some environments |
| P1-6 | Live Tor verification | Tor binary approval | Real circuit, rotation, exit comparison, failure modes | Tor E2E | External binary |
| P1-7 | Rotation live test | P1-1 | Embedded apply→close→verify with a real session | Integration | Timing |
| P1-8 | Remaining low findings | None | F-06…F-09, F-13, F-15…F-17 closed or explicitly accepted | Unit tests | Low |

### P2 — Missing product features

| ID | Item | Dependency | Acceptance criteria | Tests | Risk |
|---|---|---|---|---|---|
| P2-1 | Account Manager | Storage schema | Accounts CRUD, grouping by session, no plaintext secrets | Repository + UI tests | Schema migration |
| P2-2 | Automation Studio | P2-1, embedded E2E | Authorized scripted workflows per session with stop controls | Unit + E2E | Abuse guardrails |
| P2-3 | Task Queue & Scheduler | P2-2 | Persistent queue, retries, cron, cancellation | Queue tests | Complexity |
| P2-4 | Monitoring dashboard | P1-2 | Live per-session CPU/RAM/process count and history | Sampling tests | Noise |
| P2-5 | Logs viewer/export/retention | None | Filtered, redacted log view; retention policy | Renderer tests | Privacy |
| P2-6 | Multi-tab embedded | Embedded E2E | Tabs per embedded session with isolation | E2E | View management |
| P2-7 | Profile import/export/purge UI | P0-4 | Explicit purge with confirmation and backup | Round-trip | Data loss |

### P3 — Packaging and cross-platform release

| ID | Item | Dependency | Acceptance criteria | Tests | Risk |
|---|---|---|---|---|---|
| P3-1 | Packager (NSIS / DEB / AppImage) | P1 complete | Reproducible installers, versioned, no secrets bundled | Packaging CI | Native module/sqlite packaging |
| P3-2 | Code signing | Certificate | Signed Windows installer | Verify signature | Certificate cost |
| P3-3 | Auto-update | Signing | Signed update channel with rollback | Update test | Supply chain |
| P3-4 | Packaged CSP/smoke test | P3-1 | Production CSP enforced in packaged binary | Packaged E2E | W-1 final closure |
| P3-5 | Windows 10 runtime | Host | Full suite passes on Win10 | Platform CI | Availability |
| P3-6 | Ubuntu/Debian runtime | Host | Full suite passes; sandbox behaviour verified | Platform CI | Availability |

### Deferred

- Paid residential/commercial proxy providers (no budget/credentials).
- 25/50/100-session distributed browser workers (hardware/infrastructure).
- Dedicated Tor instance per session (RAM).
- Fingerprint spoofing / anti-detection (explicitly out of product scope).

---

## 9. Platform readiness

| Platform | Status | Evidence |
|---|---|---|
| Windows 11 x64 | **Primary, tested** | All runtime evidence in this engagement |
| Windows 10 x64 | **Untested** | No host |
| Ubuntu LTS / Debian Stable | **Untested** | No host; POSIX code paths unit-tested only |
| Kali Linux | **Compatibility only** | Documented, untested |
| Packaging / signing / updates | **Absent** | No packager dependency or script |

---

## 10. Final readiness assessment

| Question | Answer |
|---|---|
| Safe for controlled 2-session local testing? | **Yes**, with explicit proxies and awareness of the limitations |
| Ready for reliable daily use? | **No** — headless WebRTC, direct-connect default, external permission prompts, capacity unproven above 2, no backup |
| Ready for release/distribution? | **No** — no packaging, signing, auto-update, Win10/Linux verification, or packaged CSP test |
| Ready for anonymous / untraceable use? | **No, by design** — never claimed and not achievable with this approach |
| Strongest verified guarantees | Profile/storage isolation, per-session proxy binding, fail-closed navigation, headed/embedded WebRTC policy, credential-at-rest protection |

Recommended next step: resolve **P0-1 (headless WebRTC)** and **P0-2 (direct-connect
enforcement)** first; both are small, testable and directly affect the privacy promise.
Then invest in the **embedded E2E harness** and a **3/5-session benchmark**, because every
larger claim depends on those two capabilities being real.

---

## 11. Limitations of this audit

- Read-only: no heavy browser tests were run here; runtime facts are carried from this
  engagement's executed tests and probes.
- Windows 11 only; no Win10/Linux observation.
- Capacity is proven at 2 sessions only.
- The embedded engine has no automated E2E; its WebRTC policy was verified by a manual
  Electron probe.
- DOC-005 is corrupt and was not read or modified.
- Some older binary documents (`.docx`, `.xlsx`) were cross-checked through the register and
  tracker summaries rather than re-parsed row by row in this audit.
