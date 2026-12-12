# AK Internal — Application Completion & Automated Testing Roadmap

**Document ID:** DOC-030
**Version:** v1.0 (Draft — awaiting owner approval)
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, 122 pre-existing uncommitted/untracked entries preserved (this audit adds only this report and one archived register copy)
**Mode:** read-only master planning audit. No product source, test, schema or Git state was changed. This report and the tracking documents are the only updates.
**Supersedes (planning sequence only):** the P2/P3 ordering in `07 Pending Work & Roadmap`. Existing rows and history are retained.

---

## 1. Executive summary

AK Internal is a strong **session-isolation and network-policy foundation**, not yet a complete
application. The browser, storage, proxy and security core is substantially built. The product
features that make it a complete workspace — accounts, task definitions, automation, queue,
scheduler, monitoring, log viewer, backup and packaging — are absent or partial.

The strategy is changed to:

1. Complete the core application features.
2. Build a real automated test system.
3. Test gradually with 1, 2, 3 and 5 sessions.
4. Harden security and privacy progressively.
5. Prepare release.

Basic security stays active throughout. Advanced IP/proxy/VPN/Tor/privacy work does **not**
block core completion and is not part of the Phase 2 feature scope.

**Audit result (14 modules):**

| Classification | Count | Modules |
|---|---|---|
| Verified / strong foundation | 2 | Browser Session Manager, External Browser |
| Partial — implemented, incomplete or partially verified | 6 | Embedded Browser, Profile Management, Network & Proxy, Monitoring, Logs & Diagnostics, Settings |
| Not implemented | 6 | Account Manager, Task Manager, Automation Engine, Task Queue & Scheduler, Backup & Recovery, Packaging & Release |

**Planning totals (estimates, not commitments):**

| Track | Effort | Base completion |
|---|---|---|
| Phase 2 — core feature implementation (CF-01…CF-15) | 87 working days | 13-04-2027 |
| Phase 3 — automated test system (CF-16) | 10 working days | 27-04-2027 |
| Phase 4 — gradual session testing (CF-17) | 4 working days | 03-05-2027 |
| Phase 5 — security/privacy hardening (CF-18) | 12 working days | 19-05-2027 |
| Phase 6 — release preparation (CF-19) | 8 working days | 31-05-2027 |
| **Total** | **121 working days** | **31-05-2027 base** |

With a 20% contingency the same plan reaches approximately **25-06-2027**. The conservative
outer date remains **31-07-2027**, consistent with the prior project estimate. These depend on
one full-time developer with agent assistance, no major new requirements, and no hardware or
binary blockers.

**No implementation starts until the owner approves this roadmap.** The recommended first
slice is CF-01 + CF-02 (5 working days), followed by a gate review.

---

## 2. Method and evidence labels

### 2.1 Method

1. Read the complete `src/` tree, all six renderer pages, routes, hooks, preload bridge and IPC
   handlers.
2. Read `SessionManager`, both browser workers, `ProxyManager`, `PrivacyManager`, storage
   schema/repositories, logger, security modules, lifecycle modules and settings validation.
3. Searched the source and tests for account, automation, queue, scheduler, backup, monitoring,
   log-viewer and packaging code.
4. Read the current project-management workbook, Document Register, Research Tracker and the
   latest audit reports (master audit, independent review, P0 verification, Embedded E2E).
5. Reconciled the 14 requested modules against code and runtime evidence; separated core
   completion from advanced security/privacy work.
6. Built a dependency-ordered plan with measurable gates.

### 2.2 Evidence labels

- **Measured** — executed on this host and recorded in a report (tests, E2E, probes).
- **Code-verified** — read directly in the current source; no new runtime experiment.
- **Reported** — documented in an earlier report; not independently re-run here.
- **Assumed** — engineering judgement, explicitly not evidence.

No runtime tests were executed for this audit. The latest recorded gate is carried from
DOC-029: **35 test files / 142 tests passed, ESLint clean, Vite build successful, Electron
smoke `ok:true`, Node not exposed.**

---

## 3. Current baseline

| Item | State | Evidence |
|---|---|---|
| Repository | `master` at `5629e38`, 122 pre-existing uncommitted entries preserved | Git status |
| Runtime | Electron 45.6.2 / Chromium 156 / Node 24.23.0, Windows 11 x64 | README, reports |
| Storage | SQLite schema v3 (`sessions`, `proxy_allocations`, `privacy_profiles`, `settings`, `schema_migrations`) | `schema.js` |
| Renderer routes | Overview, New Session, All Sessions, Running Sessions, Network & Proxies, Settings | `routes.jsx` |
| IPC surface | App info, sessions, settings, embedded, proxy, privacy | `preload/index.cjs` |
| Automated tests | 35 files / 142 tests | DOC-028/029 |
| Real Electron E2E | 18 embedded scenarios: 16 PASS / 1 FAIL / 1 BLOCKED | DOC-029 |
| Capacity verified | 2 external sessions; 2 embedded sessions used in E2E | Reports |
| Packaging | None | `package.json` |
| Accounts/automation/queue/backup/monitoring UI/log viewer | Absent | Source search |

### 3.1 Known open limitations carried into the plan

1. Embedded HTTPS test blocked by certificate trust, not by a product defect.
2. Embedded geolocation callback stays pending while state is `denied`; no position is granted.
3. Crash is recorded as `stopped`, not `error` (F-17).
4. An empty profile directory can remain after a failed create (F-16).
5. Code default concurrency is 5; only 2 sessions are verified (F-09).
6. External Chromium OS sandbox is not enabled (F-10).
7. External permission denial is verified only for notification and geolocation (F-05).
8. GPC is a header only; the JavaScript property is not overridden (F-11).
9. DNS canary and live Tor verification remain blocked by infrastructure/binary.
10. Windows 10 and Linux runtime are unverified; no packaging exists.

---

## 4. Phase 1 — module audit (14 modules)

### 4.1 Table A — Existing, incomplete, missing and UI needs

| ID | Module | Existing functionality | Incomplete functionality | Missing functionality | UI requirement |
|---|---|---|---|---|---|
| M-01 | Browser Session Manager | Create/list/update/delete; external and embedded start/stop; SQLite persistence; profile locks with PID; concurrency guard; transition guard; direct-start confirmation; launch/close compensation; batch start/stop; crash notification | Crash maps to `stopped` (F-17); empty profile dir on failed create (F-16); default 5 vs verified 2 (F-09); exit handler not serialized (F-03 residual); embedded PID is `null` at start | No new core lifecycle feature is missing; capacity proof and profile lifecycle belong to CF-17/CF-05 | Running card must distinguish error from clean stop, show `lastError`, warn when the guard exceeds measured capacity |
| M-02 | Embedded Browser | `WebContentsView`; persistent `session.fromPath`; navigate/back/forward/reload; bounds/visibility; permission denial; WebRTC policy; 16/18 real Electron E2E | HTTPS E2E blocked; geolocation callback pending; no multi-tab; no find-in-page/download UX; no per-tab crash recovery; harness not in CI | Multi-tab embedded browsing; browser chrome (tab strip); richer error/loading state | Tab strip, tab close, per-tab loading/error; existing address/history controls |
| M-03 | External Browser | Playwright persistent context; per-session proxy; download restriction; prompt auto-deny; WebRTC policy; fail-closed routing; crash handling; 2 visible sessions | Permission matrix covers only notification/geolocation; OS sandbox off; no download manager; headless resource cost unmeasured | Full permission matrix; sandbox decision (security phase); optional download UX | Running card health and last error; no remote page control needed |
| M-04 | Profile Management | Separate external/embedded roots; lock + crash awareness; metadata-only delete; explicit guarded purge | No inspector (size/contents/lock); no import/export; no retention policy; no archive-before-purge | Profile inspector, storage usage, export/import, retention, archive option | Profiles page/panel: path, size, last used, lock state, export/import, purge |
| M-05 | Account Manager | None | None | Account records; grouping/search; link to sessions; optional credential vault; import/export without secrets | Accounts page: list/search, create/edit, link sessions, credential status (never value) |
| M-06 | Network & Proxy | Manual/Tor providers; per-session binding; policies; egress verification; leak tests; rotation; health monitor; fail-closed; Network UI | Proxy config is per-session, not a reusable library; no bulk assignment; no pre-save connection test; no groups/labels; tab-level proof absent | Proxy library, bulk assignment, connection test, clearer health history | Network page: library tab, bulk actions, test connection, per-session status |
| M-07 | Task Manager | None (only `batchRunner` for sequential UI actions) | None | Task definitions with ordered steps; validation; save/duplicate/delete; run history; UI | Automation page, Tasks tab: step editor, run now, history |
| M-08 | Automation Engine | None | None | Step executor for external and embedded; cancellation; timeouts; error capture; screenshots; variable substitution; guardrails | Run view: live status, current step, stop, logs, result |
| M-09 | Task Queue & Scheduler | None | None | Persistent queue; concurrency; retries/backoff; one-off/interval/cron schedules; pause/resume/cancel; missed-run policy | Queue/Schedules tabs: status, cancel, next run, history |
| M-10 | Monitoring & Resource | Session status; proxy health monitor; basic Overview counts | No per-session CPU/RAM/process telemetry; no history; no alerts | Sampler, rolling history, dashboard, thresholds, cleanup | Monitoring page: live per-session cards, history, thresholds |
| M-11 | Logs & Diagnostics | Redacted file logger; per-session errors; leak/audit JSON | No viewer, filters, export, retention/rotation, diagnostic bundle | Log UI and support bundle | Logs page: level/date filter, search, export, bundle, clear |
| M-12 | Settings & Configuration | 7 settings: concurrency, headless, start URL, egress URLs, Tor path/port | No automation defaults, monitoring thresholds, log retention, backup schedule, data-dir display, reset | Full settings surface and validation | Expanded Settings sections: browser, automation, monitoring, logs, backup, data locations |
| M-13 | Backup & Recovery | `backups/` reserved; SQLite supports `VACUUM INTO`; safeStorage secrets | No backup/restore, manifest, integrity check, secret portability decision, drill | Backup/restore service and UI | Backup page: create/list/restore/delete, warnings, integrity result |
| M-14 | Packaging & Release | Vite production build; Electron smoke | No packager, installer, Linux package, packaged CSP test, signing, update | Packaging and release pipeline | About/version; packaged app entry; release notes placeholder |

### 4.2 Table B — Technical requirements, dependencies, testing and effort

| ID | Main/backend requirement | Database requirement | Dependencies | Developer testing | Automated testing | Effort (days) |
|---|---|---|---|---|---|---|
| M-01 | Status mapping to `error`; cleanup of empty profile; optional exit serialization | `sessions.status` already supports `error`; no schema change | Storage, workers | Unit: transition, compensation, crash mapping. Integration: concurrent start/delete | Electron E2E: crash, failed create, concurrent start | 2 |
| M-02 | Multi-view manager per embedded session; tab lifecycle; crash recovery; HTTPS test decision | None | Electron, SessionManager | Unit: tab state; manual Electron probe | Real Electron E2E with 2 tabs; local HTTPS only if approved | 8 (3 + 5 multi-tab) |
| M-03 | Permission matrix; download policy; health reporting | None | `playwright-core` | Launch/permission matrix | Real Chromium integration | 2 |
| M-04 | Directory size (bounded), export/import, retention, archive option | No new table; manifest file | Storage, filesystem, SessionManager | Round-trip, lock conflict, corrupt import | Temp-dir integration | 5 |
| M-05 | Account service; optional safeStorage vault; link/unlink; audit | Schema v4: `accounts`; nullable `account_id` on `sessions`; optional groups | M-01, M-04, storage, secretStore | Repo, validation, redaction, link/unlink | Unit + IPC + UI E2E | 8 |
| M-06 | Reusable proxy repository; bulk assign; connection test | Schema v4: `proxy_profiles`; link to sessions | ProxyManager/repository | Repo, assignment conflicts, validation | Unit + integration | 4 |
| M-07 | Task service; step schema; validation; no arbitrary JS in v1 | Schema v5: `tasks`, `task_steps`, `task_runs` | M-05, M-02/M-03, M-01 | CRUD, validation, run creation | Unit + UI E2E | 8 |
| M-08 | Execution adapter for both workers; `BrowserWorker` automation extension; stop/timeout | Schema v5: run step/events | M-07, both browser engines | Executor with fakes; real browser integration | E2E on a local site for both engines | 12 |
| M-09 | Persistent queue; scheduler loop; restart recovery; retries | Schema v5: `task_queue`, `schedules`, `task_run_events` | M-08 | Queue state machine; restart; fake clock | Unit + integration | 8 |
| M-10 | Sampler for Electron (`app.getAppMetrics`) and external PID trees; retention | Schema v6: `resource_samples`, `session_events` | M-01, both engines; CF-17 | Synthetic metrics; overhead measurement | Unit + benchmark | 6 |
| M-11 | Log reader; retention; diagnostic bundle; path guards | None; settings keys | Logger, settings | Redaction, traversal, large files | Unit + UI E2E | 5 |
| M-12 | Expanded settings schema and validation; reset | Existing `settings` table; new keys | M-10, M-11, M-13 | Validation, defaults, migration | Unit + UI | 3 |
| M-13 | DB snapshot; secret export; manifest/hashes; restore staging; schema check | No new table (optional `backup_runs`) | M-04, M-12, storage, secretStore | Round-trip, corrupt/incompatible backup, active-DB guard | Unit/integration | 8 |
| M-14 | Packager config; asar/unpack for `node:sqlite`; packaged smoke/CSP | None | Core frozen, packaging decision | Clean install, upgrade, uninstall | Packaged smoke/E2E | 8 |

**Module implementation subtotal: 87 working days.**
Phase 3–6 add 34 working days: test system 10, gradual sessions 4, security 12, release 8.
**Total: 121 working days.**

### 4.3 Table C — Measurable completion criteria and independence

| ID | Module | Measurable completion criteria | Can it be built/tested independently? |
|---|---|---|---|
| M-01 | Session Manager | Crash yields `error` (never `stopped`); failed create leaves no profile dir/secret/row; concurrent operations produce one success + clear errors; capacity default matches measured capacity or warns; full suite + E2E green | Yes — existing code only; highest priority |
| M-02 | Embedded Browser | Existing 16 PASS remain; 2 tabs per session with independent history and no cross-session leakage; HTTPS either approved-tested or explicitly BLOCKED; geolocation state denied and no position; no product workaround | Partly — needs Electron runtime; independent of accounts |
| M-03 | External Browser | Permission matrix recorded per API and per engine; downloads blocked when restricted; no UI/audit overclaim; 2-session regression stays green | Yes — existing worker |
| M-04 | Profile Management | Inspector shows size/path/last used/lock; export produces manifest + data; import restores into a new session; retention only deletes old stopped profiles with confirmation; purge remains irreversible and guarded | Yes — existing profile dirs |
| M-05 | Account Manager | CRUD + link/unlink + search/group; secrets only via safeStorage; no secret in SQLite/logs/IPC; import/export excludes secrets by default; tests | Yes after schema v4; independent of automation |
| M-06 | Network & Proxy | Proxy library CRUD; assign to one/many sessions; pre-save connection test reports success/auth failure; fail-closed/egress regressions stay green | Yes — independent |
| M-07 | Task Manager | Ordered steps validated; save/duplicate/delete; run history with status/duration/error/screenshot; no arbitrary code execution in v1 | Depends on M-05 and browser automation surface |
| M-08 | Automation Engine | Runs steps on external and embedded; stop cancels within 2 s; timeout and error capture; honors proxy/privacy; E2E passes | Depends on M-07 and both engines |
| M-09 | Queue & Scheduler | Queue survives restart; FIFO/priority; max concurrency; retries/backoff; one-off/interval/cron; pause/resume/cancel; missed runs documented | Depends on M-08 |
| M-10 | Monitoring | Per-session CPU/RAM/process count sampled; history retained; dashboard and threshold warnings; overhead measured (<2% target) | Yes after M-01; benchmark uses it |
| M-11 | Logs & Diagnostics | Viewer with level/date/search; export bundle sanitized; retention and clear work; no secrets in export | Yes — existing logger |
| M-12 | Settings | All new settings validated and persisted; reset to defaults; data locations displayed read-only | Depends on M-10/M-11/M-13 keys |
| M-13 | Backup & Recovery | Backup creates DB + manifest + optional metadata; integrity check; restore into empty dir; incompatible schema refused; drill documented; secret portability decision recorded | Depends on M-04/M-12 and a decision |
| M-14 | Packaging | Installer + portable; packaged app starts, smoke passes, CSP enforced, `node:sqlite` works, Playwright browser resolves; uninstall data behavior defined | Yes after feature freeze; independent of security phase |

---

## 5. Separation of work streams

| Stream | Scope | Included in this roadmap | Not included |
|---|---|---|---|
| **A. Core application completion** | M-01…M-14, basic reliability and security invariants | CF-01…CF-15 | Advanced network/privacy features |
| **B. Automated testing** | Unit, integration, Electron E2E, UI, DB, regression | CF-16; per-feature tests inside every CF | Paid CI infrastructure |
| **C. Gradual capacity** | 1, 2, 3, 5 sessions; 10 only if the host allows | CF-17 | 25/50/100 distributed workers |
| **D. Security/privacy hardening** | External sandbox, full permission matrix, GPC property, Tor handshake, policy-swap guard, packaged CSP, tab-level egress | CF-18 | Fingerprint spoofing, anti-detection, anonymity claims |
| **E. Release preparation** | Packaging validation, signing, update decision, release docs, final regression | CF-19 (CF-15 builds the installer) | Unapproved certificate purchase or update service |

**Basic security invariant maintained in every phase:** sandbox, context isolation, Node
integration off, no preload in embedded views, allow-listed IPC with sender validation,
header CSP, safeStorage for credentials, profile-directory isolation, no plaintext secrets in
SQLite/logs/IPC. None of these may be weakened to deliver a feature.

**Advanced items deliberately deferred:** live Tor binary, DNS canary/packet capture, public
STUN/TURN matrix, VPN adapters, paid residential providers, 25/50/100 sessions, fingerprint
randomization, code-signing purchase, auto-update server, Windows 10/Linux runtime without
hosts.

---

## 6. Dependency-ordered implementation roadmap (v2)

All work packages are **Proposed** until the owner approves this document. Dates are
working-day estimates starting 14-12-2026; weekends are skipped and public holidays are not
deducted.

| CF ID | Module | Work package | Depends on | Effort | Start (est.) | Completion (est.) | Deliverable / gate |
|---|---|---|---|---|---|---|---|
| CF-01 | M-01 | Session lifecycle completion: crash→`error`, orphan cleanup, exit serialization, capacity honesty | None | 2 | 14-12-2026 | 15-12-2026 | Unit + E2E; no false stop |
| CF-02 | M-02 | Embedded browser completion: HTTPS decision, geolocation honesty, E2E in CI-ready form | CF-01 | 3 | 16-12-2026 | 18-12-2026 | 16+ E2E PASS; blocked items explicit |
| CF-03 | M-02 | Embedded multi-tab: tab strip, per-tab history, close/select, crash isolation | CF-02 | 5 | 19-12-2026 | 25-12-2026 | 2-tab E2E |
| CF-04 | M-03 | External browser completion: permission matrix, download policy, health/last-error | CF-01 | 2 | 26-12-2026 | 29-12-2026 | Matrix + regression |
| CF-05 | M-04 | Profile management: inspector, size, retention, export/import, archive-before-purge | CF-01 | 5 | 30-12-2026 | 05-01-2027 | Round-trip test |
| CF-06 | M-05 | Account Manager: schema v4, CRUD, session link, optional safeStorage vault, search, import/export | CF-05 | 8 | 06-01-2027 | 15-01-2027 | Repo + IPC + UI tests |
| CF-07 | M-06 | Network core: proxy library, bulk assignment, pre-save connection test, health clarity | None (parallel) | 4 | 18-01-2027 | 21-01-2027 | Library + regression |
| CF-12 | M-11 | Logs & Diagnostics: viewer, filters, export, retention, diagnostic bundle | None (parallel) | 5 | 22-01-2027 | 28-01-2027 | Sanitized bundle test |
| CF-08 | M-07 | Task Manager: task/step model, validation, history, UI | CF-06, CF-01 | 8 | 29-01-2027 | 09-02-2027 | Task CRUD + UI |
| CF-09 | M-08 | Automation Engine: step executor for external + embedded, stop/timeout/screenshot | CF-08, CF-02, CF-04 | 12 | 10-02-2027 | 25-02-2027 | Local-site E2E both engines |
| CF-10 | M-09 | Queue & Scheduler: persistent queue, retries, cron/interval, pause/resume/cancel | CF-09 | 8 | 26-02-2027 | 09-03-2027 | Restart + fake-clock tests |
| CF-11 | M-10 | Monitoring: CPU/RAM/process sampling, history, dashboard, thresholds | CF-01, CF-02, CF-04 | 6 | 10-03-2027 | 17-03-2027 | Overhead measured |
| CF-13 | M-12 | Settings completion: automation, monitoring, logs, backup keys; reset; data locations | CF-10, CF-11, CF-12 | 3 | 18-03-2027 | 22-03-2027 | Validation + UI |
| CF-14 | M-13 | Backup & Recovery: DB snapshot, manifest, integrity, restore, drill, secret decision | CF-05, CF-13 | 8 | 23-03-2027 | 01-04-2027 | Round-trip + corrupt-backup test |
| CF-15 | M-14 | Packaging: installer/portable, packaged smoke, CSP, asar/unpack, version | Core frozen | 8 | 02-04-2027 | 13-04-2027 | Clean-install test |
| CF-16 | Phase 3 | Automated test system: Electron UI E2E, DB, scheduler, error injection, regression gate, CI plan | CF-01…CF-15 | 10 | 14-04-2027 | 27-04-2027 | Documented test matrix |
| CF-17 | Phase 4 | Gradual sessions: 1/2/3/5 measurements; 10 only if host allows; capacity report | CF-11, CF-15 | 4 | 28-04-2027 | 03-05-2027 | Measured capacity, default aligned |
| CF-18 | Phase 5 | Security/privacy hardening: F-05, F-06, F-10, F-11, F-13, F-15, packaged CSP, sandbox matrix | Core stable | 12 | 04-05-2027 | 19-05-2027 | Findings closed or accepted |
| CF-19 | Phase 6 | Release prep: signing decision, update decision, release notes, operator guide, final regression, sign-off | CF-15, CF-18 | 8 | 20-05-2027 | 31-05-2027 | Release candidate checklist |

### 6.1 Milestones and approval gates

| Milestone | Dates (est.) | Contents | Gate evidence |
|---|---|---|---|
| M1 — Browser & profile completion | 14-12-2026 → 05-01-2027 | CF-01…CF-05 | Full suite green; E2E; profile round-trip; crash→error |
| M2 — Accounts, network, logs | 06-01 → 28-01-2027 | CF-06, CF-07, CF-12 | Account tests; proxy library; sanitized log export |
| M3 — Automation core | 29-01 → 25-02-2027 | CF-08, CF-09 | Task CRUD; both-engine step execution; stop within 2 s |
| M4 — Operations | 26-02 → 22-03-2027 | CF-10, CF-11, CF-13 | Queue restart; scheduler; monitoring overhead; settings |
| M5 — Data safety & packaging | 23-03 → 13-04-2027 | CF-14, CF-15 | Restore drill; clean-install packaged smoke |
| M6 — Test system & capacity | 14-04 → 03-05-2027 | CF-16, CF-17 | Test matrix; 1/2/3/5 measured |
| M7 — Security hardening | 04-05 → 19-05-2027 | CF-18 | Findings closed/accepted; no High severity |
| M8 — Release preparation | 20-05 → 31-05-2027 | CF-19 | Release candidate sign-off |

**Gate rule:** implementation does not continue past a failed gate. A gate is read-only
verification plus owner approval; it is not a date-based auto-approval.

### 6.2 Critical path

`CF-01 → CF-05 → CF-06 → CF-08 → CF-09 → CF-10 → CF-13 → CF-14 → CF-15 → CF-16 → CF-17 → CF-18 → CF-19`

CF-02/03/04, CF-07, CF-11, CF-12 and CF-13 are parallelizable around the critical path but are
still executed by the same developer in this single-stream estimate.

---

## 7. Effort, dates and confidence

| Item | Value |
|---|---|
| Module implementation (CF-01…CF-15) | 87 working days |
| Automated test system (CF-16) | 10 working days |
| Gradual session testing (CF-17) | 4 working days |
| Security hardening (CF-18) | 12 working days |
| Release preparation (CF-19) | 8 working days |
| **Base total** | **121 working days** |
| Base completion | **31-05-2027 (estimate)** |
| 20% contingency | ~**25-06-2027 (estimate)** |
| Conservative outer date | **31-07-2027 (estimate)** |
| Highest-uncertainty item | Automation Engine (M-08): ±50%; step-based v1 reduces risk |
| Second-highest | Packaging (M-14): native `node:sqlite` and Playwright bundling |
| Third-highest | Backup (M-13): secret portability and restore safety |

**Assumptions:** one full-time developer with agent assistance; JavaScript only; no TypeScript;
no major architectural rewrite; no new requirements mid-phase; hardware available for the
requested session counts; no certificate purchase or Tor binary unless separately approved;
estimates include tests, retesting and documentation.

**What would move the dates:** an automation engine that must support arbitrary scripts,
cross-platform packaging in the same phase, a required auto-update service, or capacity
testing beyond 5 sessions on this 8 GB host.

---

## 8. Phase 2 — implementation cycle and definition of done

Every feature follows the same cycle:

1. Inspect the existing implementation and write a short gap note.
2. Confirm the scope and any decision gate.
3. Implement the smallest coherent change.
4. Add developer tests (unit/integration as appropriate).
5. Run the focused tests, then the full gate.
6. Perform a real browser/Electron check where the feature touches a browser engine.
7. Update the workbook and the relevant document.
8. Report the result and wait at the milestone gate.

**Definition of done for a feature:**

- Code follows the existing JavaScript architecture and naming.
- No unrelated refactor; no unnecessary dependency.
- Basic security invariants are intact.
- Unit tests cover the new logic; integration/E2E covers engine behaviour where applicable.
- No secret appears in SQLite, IPC, logs or test output.
- Feature status and test status are recorded separately in the workbook.
- Documentation is updated, without rewriting past entries.
- Full gate is green, or the failure is documented as a blocker.

**Explicit non-goals in Phase 2:** fingerprint randomization, anti-detection, CAPTCHA
bypass, fake engagement, platform-restriction evasion, guaranteed unique IPs, anonymity
claims, 25/50/100-session infrastructure, paid provider integration.

---

## 9. Phase 3 — automated testing system

### 9.1 Test layers

| Layer | Tool | Scope | Real vs mocked |
|---|---|---|---|
| Unit | Vitest | Validation, repositories, state machines, policies, queue/scheduler logic | Mocked dependencies; no engine claims |
| Integration | Vitest + real Chromium / temp SQLite | External browser lifecycle, proxy routing, permissions, WebRTC, migrations | Real engine where stated |
| Electron E2E | Existing custom Electron harness (extended) | Embedded start/nav/tabs/crash, UI flows, IPC surface, packaged smoke | Real Electron runtime |
| UI interaction | Electron E2E first; evaluate Playwright Electron support | Pages, forms, confirmations, error states | Real renderer |
| Database | Vitest + temp SQLite | Schema v4–v6, migrations, corruption, backup/restore | Real SQLite |
| Session lifecycle | Vitest + Electron E2E | Start/stop/restart/crash/concurrency/locks | Real processes |
| Automation workflow | Integration + E2E | Task steps on a controlled local site, both engines | Real browser |
| Scheduling | Unit with fake clock + integration | Cron/interval/retry/restart | Deterministic |
| Error handling | Unit/integration with injection | Launch failure, close failure, proxy loss, corrupt backup | Controlled failure |
| Regression | Full gate | All of the above | Mixed, labelled |

### 9.2 Rules

- Every test file states whether it is mocked or uses a real engine.
- A mocked test never becomes evidence for an Electron or browser behaviour claim.
- E2E uses controlled local sites, local proxies and local STUN only.
- Headed browser tests require a desktop session; CI must not pretend they ran.
- The existing Electron harness remains the source of truth for embedded runtime checks.
- UI test tooling is a decision gate (CF-16): extend the custom harness first; add a UI-test
  dependency only if it demonstrably reduces flakiness and cost.

### 9.3 CI position

Unit, integration (where a display is available), lint and build can run in CI. Headed
Chromium and Electron E2E need a display or a self-hosted runner. Until that exists, E2E is a
documented manual gate. No CI claim is made in this roadmap.

---

## 10. Phase 4 — gradual browser testing

| Level | What is verified | Metrics | Stop condition |
|---|---|---|---|
| 1 session | Full functionality: start, navigate, login, storage, stop, reopen | startup, shutdown, RAM, CPU, cleanup | Any crash or storage failure |
| 2 sessions | Independent profiles, cookies, accounts, proxies, locks | same + isolation checks | Cross-session leakage or lock conflict |
| 3 sessions | Stability and resource use under load | RAM, CPU, startup, shutdown, crashes, cleanup | >80% host RAM or repeated crash |
| 5 sessions | Reliability and performance | same + task reliability | Cleanup failure or isolation failure |
| 10+ sessions | Capacity only if hardware allows | same + sustained load | Host saturation or instability |

**Rules:** measure on the packaged app after CF-15; use the Monitoring sampler (CF-11); record
working set, CPU, startup/shutdown, process count, crashes, isolation and cleanup; never
extrapolate from 2 to 5 or 100. The code default (5) and the UI guardrail must be aligned to the
measured capacity after CF-17.

---

## 11. Phase 5 — security and privacy hardening

### 11.1 Kept active from day one

Sandbox, context isolation, Node integration off, no preload in embedded views, allow-listed
preload, sender-validated IPC, header CSP, safeStorage, profile isolation, fail-closed routing,
redacted logs, no plaintext secrets in SQLite or IPC.

### 11.2 Hardening backlog (CF-18)

| Item | Finding | Work | Acceptance |
|---|---|---|---|
| External permission matrix | F-05 | Test camera, microphone, clipboard, notifications, geolocation, MIDI, etc. | Denied/granted/unknown recorded per engine; no overclaim |
| External OS sandbox | F-10 | Launch matrix with `chromiumSandbox: true` | Works on Win11 or documented unsupported |
| GPC property | F-11 | Override `navigator.globalPrivacyControl` only if a supported API exists | Header and property consistent, or limitation documented |
| Tor port trust | F-13 | SOCKS handshake check before using a listener | Wrong local service rejected |
| Policy swap guard | F-15 | Guard disposal during navigation | No request escapes during a policy change |
| Tab-level egress | F-06 | Capture the tab's observed IP, not only the Node verifier | Separation claim is tab-scoped or explicitly limited |
| Packaged CSP | W-1 residual | Run CSP verification on the packaged binary | Enforced in the installed app |
| Live Tor / DNS canary / public STUN | Blocked | Only if infrastructure/binary is approved | Measured, or remain blocked |

F-16 and F-17 are handled earlier in CF-01/CF-05 because they are correctness defects, not
advanced hardening.

**No anonymity, guaranteed-unique-IP or complete-fingerprint-protection claim is made.**

---

## 12. Phase 6 — release preparation

CF-15 builds the package; CF-19 prepares the release:

- Signed or explicitly unsigned Windows installer; decision recorded.
- Code-signing research and cost decision (no purchase without approval).
- Update-mechanism decision (manual update vs signed channel); no update server without
  approval.
- Release notes, operator guide, known-limitations document and rollback instructions.
- Final regression on the packaged app.
- Release acceptance checklist with evidence links.
- Windows 10 and Linux remain **Not Tested** unless a host/CI becomes available.

---

## 13. Risks and mitigations

| Risk | Probability | Impact | Mitigation |
|---|---|---|---|
| Scope creep across 14 modules | High | High | Fixed CF scope; milestone gates; advanced work deferred |
| Automation engine becomes an arbitrary-script platform | Medium | High | Step-based v1; no arbitrary JS; authorized accounts only; stop control; audit |
| Credential vault becomes a plaintext store | Low | High | safeStorage only; no secret in SQLite/IPC/logs; redaction tests |
| Backup restores secrets on another machine incorrectly | Medium | High | Same-machine default; passphrase export only after a decision; integrity checks |
| Backup/restore damages the active database | Low | High | Stage restore, refuse active DB, hash manifest, dry-run drill |
| Packaging fails on `node:sqlite` or Playwright paths | Medium | High | Packaging proof-of-concept early in CF-15; asar/unpack rules; packaged smoke |
| Monitoring overhead or noisy measurements | Medium | Medium | Sampling interval, overhead measurement, label estimates |
| UI test flakiness | Medium | Medium | Prefer deterministic local sites; retries only for infrastructure; manual gate |
| 8 GB host cannot reach 5 sessions | Medium | Medium | Measure 3/5; stop conditions; align default to evidence |
| Security regression while adding features | Low | High | Invariant checklist; security tests in the full gate |
| Documentation drift | Medium | Medium | Workbook + register update in every CF; no past rewrites |
| Dependency creep | Medium | Medium | Each new dependency needs approval and a written reason |

---

## 14. Independent vs dependent work

**Can start immediately and be tested independently:**

- CF-01 Session lifecycle (existing code).
- CF-02/CF-03 Embedded browser (existing worker, Electron runtime).
- CF-04 External browser matrix (existing worker).
- CF-05 Profile management (existing directories).
- CF-07 Proxy library (existing ProxyManager).
- CF-11 Monitoring sampler (existing PIDs and Electron metrics).
- CF-12 Logs & diagnostics (existing logger).
- CF-13 Settings expansion (existing settings table).
- CF-15 Packaging proof-of-concept (existing build).

**Dependency-bound:**

- CF-06 Accounts requires schema v4 and profile integration.
- CF-08 Task Manager requires accounts and a browser automation surface.
- CF-09 Automation requires the task model and both engines.
- CF-10 Queue/Scheduler requires the automation engine.
- CF-14 Backup requires profile management, settings and a secret-portability decision.
- CF-16 Test system consolidates after the features exist, but per-feature tests start now.
- CF-17 Capacity requires monitoring and the packaged build.
- CF-18 Security requires a stable core.
- CF-19 Release requires packaging and security sign-off.

---

## 15. Decisions required from the owner

| ID | Decision | Recommended | Status |
|---|---|---|---|
| D-27 | Development strategy: core features first, then testing, gradual sessions, hardening, release | Adopt | **Accepted by owner direction** |
| D-28 | Approve this roadmap and its milestone gates | Approve as planning baseline | **Pending** |
| D-29 | Automation v1 scope | Step-based tasks; no arbitrary script execution | Proposed |
| D-30 | Account credential model | Optional safeStorage vault; import/export excludes secrets by default | Proposed |
| D-31 | Backup secret portability | Same-machine restore by default; passphrase export only if approved | Decision needed |
| D-32 | Packaging tool | Compare electron-builder vs Forge in CF-15; no install before approval | Decision needed |
| D-33 | Monitoring sampling | Prefer Electron metrics + OS-native sampling; avoid a dependency unless justified | Decision in CF-11 |
| D-34 | UI test tooling | Extend the existing Electron harness first | Decision in CF-16 |

---

## 16. Documentation updates performed with this audit

- This report created as **DOC-030** and registered in `docs/Document_Register.xlsx`
  (register v2.3; v2.2 archived).
- `docs/AK_Internal_Complete_Project_Management.xlsx` updated: 11-12-2026 work record,
  Project Overview, Feature Tracker (F-23 Settings, F-24 Task Manager, track/roadmap columns),
  Pending Work & Roadmap (CF-01…CF-19, Proposed), Developer/Automation/Manual testing,
  Advantages & Risks, Security & Audit, Decisions, Release Readiness and Dashboard.
- `docs/Research_Tracker.xlsx` was reviewed and deliberately **left unchanged**. This audit
  changed planning, not research or benchmark status; no RA task was promoted, closed or added.
  The new unknowns (credential model, monitoring sampling, backup secret portability) are
  tracked as decision gates D-30/D-33/D-31 in the workbook until they become research tasks.
- No product source, test, schema or Git state was changed.

---

## 17. Limitations of this audit

- Read-only: no new runtime tests were executed. The latest recorded gate is carried from
  DOC-028/DOC-029.
- Windows 11 only; no Windows 10 or Linux observation.
- Capacity is proven at 2 sessions only.
- The embedded geolocation callback and HTTPS test remain limitations, not passes.
- Documentation drift is present: `README.md` states three embedded sessions are verified and
  that Phase 4 is implemented, while the workbook records two verified sessions and
  `OverviewPage` labels Privacy as "Planned · Phase 5". This audit does not rewrite the README;
  correcting the wording is part of CF-01/CF-02 documentation work.
- Effort estimates are engineering judgement, not measured productivity.
- The automation, account, backup and packaging designs are proposals; they require the
  decision gates above.
- DOC-005 remains corrupt and was not read or modified.

---

## 18. Recommended first slice after approval

1. **CF-01 — Session lifecycle completion (2 days).** Fix crash→`error`, remove the empty
   profile directory on failed create, align the capacity guardrail with evidence, and add
   regression tests.
2. **CF-02 — Embedded browser completion (3 days).** Re-run the E2E gate, decide the HTTPS test
   path without weakening verification, and document the geolocation callback limitation.
3. Gate review: full suite + Electron E2E + workbook update.
4. Only then start CF-03 (multi-tab) and CF-04 (external matrix).

This order delivers the highest reliability value first, keeps the security invariants intact,
and gives the owner a small, verifiable approval point before the larger account and automation
work begins.
