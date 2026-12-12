# AK Internal — Multi-Session Privacy, Isolation & Security Architecture Audit (Stage 1)

**Document ID:** DOC-022
**Version:** v1.0
**Date:** 2026-12-10
**Branch / Baseline:** `master` (`5629e38cbd92e9b4b661cf88cd05c3b9811aef9d`)
**Audit type:** Read-only pre-implementation architecture audit (no product code changed)
**Verified platform:** Windows 11 x64, 8 GB RAM, Electron 45.6.2, Node 24.23.0
**Language:** JavaScript only

---

## 1. Purpose

This audit establishes the factual starting point for the multi-session privacy workstream. It answers one question only:

> When several AK Internal sessions run at the same time, against the same site or different sites, with different authorized accounts, what actually isolates them today — and what only *appears* to isolate them?

It deliberately separates:

- **Implemented and structurally enforced** (code path exists and cannot be bypassed through the normal UI/IPC surface).
- **Partial** (mechanism exists but has a known reachability gap).
- **Missing** (no mechanism).
- **Mock-only / test-only** (asserted by a stub, not by the real runtime).
- **Real-process verified** (observed in an actual Chromium/Electron process during this audit).
- **Unverified** (plausible, but no evidence on this host).

No recommendation is implemented in this document. Stage 5 changes are constrained by the invariants in §10.

---

## 2. Method and evidence base

### 2.1 Method

1. Read-only inspection of every module on the launch, isolation, proxy, storage, IPC and privacy-audit paths.
2. Trace of the real call graph: `SessionManager` → worker → Electron `Session`/Playwright `BrowserContext`.
3. Cross-check of claims in the Phase 4 reports against code, not against report prose.
4. Re-execution of the repository's own verification commands on this host (ESLint, Vitest, Vite build, Electron smoke test).
5. Classification of every finding with an explicit evidence path and line reference.

### 2.2 Commands re-executed during this audit

| Check | Command | Result |
|---|---|---|
| Lint | `node node_modules/eslint/bin/eslint.js .` | exit `0`, 0 errors / 0 warnings |
| Unit + integration | `node node_modules/vitest/vitest.mjs run --reporter=dot` | `21/21` files, `77/77` tests, 30.01 s, 0 skipped |
| Renderer build | `node node_modules/vite/bin/vite.js build` | exit `0`, 51 modules, 292.78 kB JS / 87.64 kB gzip |
| Electron smoke | `electron.exe . --smoke-test` (sandboxed `APPDATA`/`LOCALAPPDATA`) | `ok: true`, `hasApi: true`, `nodeExposed: false`, `requireExposed: false` |

This independently confirms the Phase 4 claim of `21/21` / `77/77` and lint/build cleanliness **on this host**. It does **not** confirm the Phase 4 live Tor, residential-proxy, Linux or Windows 10 claims, which remain unverified (§9).

### 2.3 Smoke-test observation (lifecycle)

The first smoke invocation returned without a captured exit code because the process detached from the shell; three `electron.exe` processes were still alive ~1 s later. A second check found `%TEMP%\ak-internal-smoke.json` with `"ok": true` and the renderer at `readyState: complete`.

**Classification:** `ok: true` is real-process evidence that preload + IPC + production renderer load correctly. The transient process overlap is a **Low** lifecycle observation: the smoke path exits via `app.exit()` inside `writeResult()` (`src/main/lifecycle/smokeTest.js:21-37`) without going through the shutdown coordinator. It does not affect normal session shutdown, but it means "no orphaned Electron processes after a test run" is not currently asserted anywhere.

### 2.4 Evidence limitations

- All runtime measurements are from a single Windows 11 host with ~8 GB RAM.
- No Linux or Windows 10 runtime evidence exists.
- No live `tor.exe` execution was performed in this audit.
- No commercial residential proxy endpoint was contacted.
- Phase 4 report claims about those environments are treated as **reported only**.

---

## 3. Executive summary

The isolation model is stronger than a typical Electron multi-tab app, because isolation is anchored in **four independent layers**, not one:

| Layer | Mechanism | Strength |
|---|---|---|
| Identity | `profileId = session id`, generated server-side | Strong |
| Filesystem | separate `profiles/<id>` and `embedded-profiles/<id>` trees | Strong |
| Concurrency | `O_EXCL` lock file + stale-PID recovery per profile dir | Strong |
| Network | per-session proxy binding, unique-endpoint rule, optional Tor stream isolation | Strong for configured sessions, **weak for unconfigured ones** |

The dominant residual risks are not "two sessions share a cookie jar". They are:

1. **Rotation drift** — a rotated proxy binding can be persisted while the live browser keeps the old route, because only the embedded worker implements `applyProxy` and Tor rotation is silently skipped in the worker-update branch.
2. **Verification scope** — egress verification tests the *configured proxy through Node's transport*, not the *browser's actual route*. A verified IP is evidence about the proxy, not proof about the tab.
3. **Zero-binding direct sessions** — when a session has no proxy binding, `prepareForLaunch` returns a direct policy and enforces nothing. Direct connectivity is legitimate, but it is indistinguishable in posture from "proxy failed and was silently dropped" unless the operator reads the audit text.
4. **External-worker permission posture** — Playwright permission "blocking" is `clearPermissions()` only. That clears prior grants; it is not a denial handler, and a page can re-prompt.
5. **Browser-surface asymmetry** — Embedded Chromium has a true permission denial handler, download `preventDefault`, GPC header injection and WebRTC policy; External Playwright has weaker equivalents (no permission deny handler, initial-page download gap, always-on route interception).

None of these is a credential leak. All of them are **posture/consistency** defects that matter exactly when the product promise is "different accounts, different routes, auditable".

### 3.1 Finding tally

| Classification | Count |
|---|---|
| Implemented / structurally enforced | 14 |
| Implemented but partial | 9 |
| Missing | 6 |
| Mock-only / test-only | 1 |
| Real-process verified in this audit | 5 |
| Unverified on this host | 5 |

### 3.2 Severity tally

| Severity | Count | Examples |
|---|---|---|
| High | 0 | — |
| Medium | 7 | rotation drift, verification scope, zero-binding policy, external permissions, listener accumulation, audit-label semantics, orphan secret |
| Low | 9 | initial-page download gap, route interception overhead, duplicate handlers, smoke exit path |

No finding in this audit justifies a claim of anonymity, untraceability, or anti-detection. The product must not make those claims (§10.6).

---

## 4. Architecture map (as implemented)

```
Renderer (React)
  └─ services/api.js ── window.api (preload, allow-listed only)
        └─ IPC handlers (src/main/ipc, src/main/proxy)
              └─ SessionManager (src/core/session-manager)
                    ├─ ProfileLockManager        (O_EXCL lock per profile dir)
                    ├─ ProxyManager              (binding, policy, verification, monitoring)
                    │    ├─ ManualProxyProvider  (user-supplied endpoint; no rotation)
                    │    └─ TorProvider          (Shared Tor + IsolateSOCKSAuth)
                    │         └─ TorService      (loopback SOCKS5, ControlPort 0)
                    │         └─ TorSocksBridge  (per-session HTTP→SOCKS5h, RFC 1929 creds)
                    ├─ PrivacyManager            (per-session policy + audit)
                    └─ Worker (one of)
                         ├─ EmbeddedWebContentsWorker  (Electron WebContentsView)
                         └─ LocalPlaywrightWorker      (Playwright launchPersistentContext)
```

Cross-cutting:

- `src/main/security/csp.js` — header CSP (W-1), enforced on `file://`.
- `src/main/security/permissions.js` — permission denial, navigation/redirect origin checks, GPC, download policy.
- `src/main/security/originPolicy.js` — canonical app URL + embedded URL allow-list (W-2, still open by design).
- `src/main/platform/secretStore.js` — `safeStorage` wrapper, per-session key, memory fallback.
- `src/core/storage/*` — SQLite schema v3, migrations, repositories.
- `src/core/logging/*` — mandatory redaction before any log write.

### 4.1 Isolation anchor: profile identity

`SessionManager.createSession` generates the id and sets `profileId = id` (`src/core/session-manager/sessionManager.js:305`). Profile resolution is `path.join(profilesDir, path.basename(profileId))` (`:1066-1074`), and embedded profiles resolve to a **separate root** (`embeddedProfilesDir`, default `<parent>/embedded-profiles`, `:58-59`). Because `path.basename` is applied, a hostile `profileId` cannot escape the root.

Consequence: two sessions can never share a profile directory through the public creation path, and an embedded session and an external session with the same logical id still get different on-disk trees.

**Classification: Implemented, structurally enforced.**

### 4.2 Concurrency anchor: profile lock

`ProfileLockManager.acquire` creates `profileDir/<lock>` with `fs.openSync(..., 'wx', 0o600)` (`src/core/session-manager/profileLock.js:51`), writes `{sessionId, pid, acquiredAt}`, and on `EEXIST` checks whether the recorded PID is alive (`:66-72`). A live owner → hard error; a dead owner → unlink once and retry (`:74-82`). Two attempts, then a hard error.

`SessionManager` additionally rejects a second launch when another **active** session has the same `profileId` (`src/core/session-manager/sessionManager.js:646-651`), before the disk lock is even attempted.

**Classification: Implemented, structurally enforced.** Residual: PID reuse after a crash could make a stale lock look live. Impact is a false "already in use" error, never a shared profile.

### 4.3 Network anchor: binding uniqueness

`ProxyManager.configureSessionProxy` rejects an endpoint already bound to another session unless **both** the new request and every conflicting binding carry `sharedAllowed` (`src/core/proxy-manager/proxyManager.js:237-243`). The same rule is applied synchronously at create time (`:291-296`).

**Classification: Implemented, structurally enforced.** This is the "different accounts, same site, different egress" guarantee at the *configuration* level.

**Limit:** uniqueness is keyed on `allocation.server` string equality. Two textual spellings of the same endpoint (`host:port` vs `socks5://host:port`, case differences in host) are not normalized into one key. This is **Low** for manual entry but should be normalized in Stage 5 if cheap.

---

## 5. Detailed findings

### A. Session and profile isolation

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| A-1 | `profileId = session id`; cannot be supplied or shared by the renderer | Implemented | — | `sessionManager.js:305`, `:1066-1074` |
| A-2 | External and embedded engines use separate profile roots | Implemented | — | `sessionManager.js:58-59`, `:544`, `:1071-1074` |
| A-3 | Same-profile parallel launch blocked twice (active-map check + disk lock) | Implemented | — | `sessionManager.js:646-651`, `profileLock.js:49-85` |
| A-4 | Stale lock recovered only when recorded PID is dead | Implemented | Low (PID reuse = false positive, fail-safe) | `profileLock.js:66-82` |
| A-5 | Profile directories created with `0o700` | Implemented | — | `profileLock.js:41`, `embeddedWebContentsWorker.js:195` |
| A-6 | Lock release on stop is best-effort and idempotent | Implemented | — | `sessionManager.js:1056-1060` |

**A-note (Windows):** POSIX mode bits are advisory on Win32. `0o700` does not produce an ACL. On a single-user Windows profile this is acceptable, but it should not be described as "OS-enforced per-session filesystem ACLs". Correct description: *directory separation plus a lock file*.

### B. Proxy and network isolation

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| B-1 | Unique-endpoint rule with explicit opt-in sharing | Implemented | — | `proxyManager.js:237-243`, `:291-296` |
| B-2 | Pre-launch fail-closed when binding exists and `proxyRequired && !allowDirectFallback` | Implemented | — | `proxyManager.js:380-464` |
| B-3 | Auth-missing binding fails before launch (no silent direct) | Implemented | — | `proxyManager.js:392-405` |
| B-4 | Runtime unavailability flips worker into blocked state and blocks navigation | Implemented | — | `sessionManager.js:894-914`, `:1008-1015` |
| B-5 | Egress verification and monitoring run in Node transport, not through the browser | Partial | Medium | `proxyManager.js:470-600`, `verification/egressVerifier.js` |
| B-6 | **No enforced policy for a session with zero binding** — returns direct policy | Partial (by design, but ambiguous) | Medium | `proxyManager.js:381-389` |
| B-7 | Rotation can persist a new binding without updating the live worker | Partial (defect) | Medium | `sessionManager.js:929-965` |
| B-8 | Endpoint uniqueness is raw string equality, not normalized | Partial | Low | `proxyManager.js:170-177` |
| B-9 | Leak-test DNS posture is a heuristic, not OS-level capture | Partial (documented) | Medium | `leakTestRunner.js:118,131` |

**B-5 detail.** `verifySessionEgress` opens its own connection through `proxyTransport` using the resolved runtime proxy. It answers "does this proxy work and what IP does it present". It does **not** answer "is this tab's traffic going through that proxy". Those coincide when the worker is correctly configured, and diverge precisely in the B-7 rotation case. This is the single most important semantic gap in the network layer, because the UI presents the result as `Verified`.

**B-6 detail.** `prepareForLaunch` returns `{binding: null, proxy: null, policy: DEFAULT_DIRECT_POLICY}`. Nothing requires the operator to have chosen direct. So a session can run with full direct connectivity while the Network page shows no binding. In an account-separation workflow this is the most likely accidental de-anonymization path: not a bug, but an unmade decision.

**B-7 detail.** `rotateSessionProxy` updates metadata and calls `worker.applyProxy` only when:
- the worker exists **and**
- `typeof worker.applyProxy === 'function'` **and**
- a binding exists **and**
- `binding.providerId !== 'tor'`.

`LocalPlaywrightWorker` has **no** `applyProxy` method at all. Tor rotations are skipped on purpose (the bridge credentials change server-side), which is correct for the bridge but means the worker's in-memory `_currentProxy` still holds the old bridge credentials. For the embedded worker, `applyProxy` also clears `_proxyBlockedReason` (`embeddedWebContentsWorker.js:104-110`), so a rotation can silently un-block a session that was fail-closed, before a fresh verification succeeds.

That last point is a genuine ordering defect: **rotation → unblock → verify**, instead of **rotation → verify → unblock**.

### C. Tor isolation

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| C-1 | Shared Tor daemon, loopback SOCKS5 only, `ControlPort 0` | Implemented | — | `torService.js:202-205` |
| C-2 | `IsolateSOCKSAuth` with unique per-session RFC 1929 credentials | Implemented | — | `torService.js:204`, `torProvider.js:77`, `:199-200` |
| C-3 | Per-session loopback HTTP→SOCKS5h bridge with its own random Basic creds | Implemented | — | `torSocksBridge.js:31-75`, `:156-206` |
| C-4 | Bridge binds `127.0.0.1:0` (ephemeral port), auth required on both plain and CONNECT paths | Implemented | — | `torSocksBridge.js:86-91`, `:160-166`, `:213-219` |
| C-5 | Distinct circuits do **not** guarantee distinct exit IPs — stated in product copy | Implemented (honest) | — | `torProvider.js:40`, `torService.js:142` |
| C-6 | Live `tor.exe` routing not exercised in this audit | Unverified | Medium | — |
| C-7 | Tor rotation updates bridge creds but not worker `_currentProxy` | Partial | Medium | `sessionManager.js:947-961`, `torSocksBridge.js:77-79` |

**C-note.** `IsolateSOCKSAuth` isolates *circuits by SOCKS username/password*, not by exit node. Two sessions can legitimately exit through the same Tor relay. Any UI text implying "different Tor identity per session" would be false; current copy does not, and that must be preserved.

Bridge auth comparison is plain `===` on a short-lived secret over loopback (`torSocksBridge.js:31-44`). Timing attack surface is theoretical on loopback with per-session random secrets; **Low**. Not worth changing in Stage 5.

### D. Embedded Chromium surface (`WebContentsView`)

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| D-1 | `session.fromPath(profileDir)` gives persistent per-session storage | Implemented | — | `embeddedWebContentsWorker.js:196` |
| D-2 | `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true` | Implemented | — | `:206-214` |
| D-3 | Permission request denial + check denial on the embedded session | Implemented | — | `permissions.js:35-41` |
| D-4 | Downloads blocked via `will-download` → `preventDefault` | Implemented | — | `permissions.js:43-47` |
| D-5 | `Sec-GPC: 1` injected on every request of the embedded session | Implemented | — | `permissions.js:49-58` |
| D-6 | WebRTC policy applied and read back for audit | Implemented | — | `embeddedWebContentsWorker.js:218-227` |
| D-7 | Proxy applied **before** any navigation | Implemented | — | `:202-204` |
| D-8 | Proxy auth handled in `login` without exposing creds; bounded retries | Implemented | — | `:245-271` |
| D-9 | Fail-closed `will-navigate` when blocked and mandatory | Implemented | — | `:273-282` |
| D-10 | Window-open denied, webview attach denied, origin-restricted navigation/redirect | Implemented | — | `permissions.js:62-80` |
| D-11 | **Session-level handlers accumulate across repeated launches** of the same profile | Partial (leak) | Medium | `permissions.js:43-58` + `session.fromPath` caching |
| D-12 | Duplicate `will-navigate` handlers (permissions + worker) | Partial (redundant, benign) | Low | `permissions.js:70-74`, worker `:274-282` |
| D-13 | `applyProxy` clears the blocked flag without re-verification | Partial (ordering defect) | Medium | worker `:104-110` |

**D-11 detail.** `session.fromPath(profileDir)` returns the **same** `Session` object for the same path within one app run. `applyEmbeddedSecurityPolicies` therefore calls `embSession.on('will-download', …)` and `embSession.webRequest.onBeforeSendHeaders(…)` on **every** launch for that profile. Electron does not deduplicate these registrations. Over N start/stop cycles the session accumulates N download handlers and N header-injection listeners, producing `MaxListenersExceededWarning` and N× header rewrites. It is not a security regression (each handler denies/GPCs identically), but it is a measurable resource and noise defect and it undermines "audit the handler once" reasoning.

### E. External Chromium surface (Playwright)

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| E-1 | `launchPersistentContext(profileDir)` per session | Implemented | — | `localPlaywrightWorker.js:130` |
| E-2 | Proxy passed as Playwright `proxy` option at launch | Implemented | — | `:123-126` |
| E-3 | `Sec-GPC: 1` via `extraHTTPHeaders` | Implemented | — | `:115-117` |
| E-4 | WebRTC policy via Chromium arg | Implemented | — | `:104-106` |
| E-5 | Downloads disabled via `acceptDownloads: false` + page-level `download` cancel | Partial | Low | `:111`, `:146-152` |
| E-6 | **No explicit permission deny handler**; only `clearPermissions()` | Partial | Medium | `:142-144` |
| E-7 | Route interception installed for the whole context on every launch, continuing every request | Partial (perf/added surface) | Low | `:155-164` |
| E-8 | **No `applyProxy`** → rotation cannot update a live external browser | Missing | Medium | no method in class |
| E-9 | Context-close listener distinguishes intentional vs unexpected exit | Implemented | — | `:166-182` |
| E-10 | Initial-navigation failure closes the session rather than leaving a half-open browser | Implemented | — | `:184-200` |

**E-5 detail.** `context.on('page', …)` only attaches the download-cancel listener to pages created *after* registration. The initial page (created by `launchPersistentContext`, or the one used for `startUrl`) is not covered by that listener. `acceptDownloads: false` is the primary control and does hold; the page listener is defense-in-depth that is incomplete. **Low**, because the primary control is present.

**E-6 detail.** `clearPermissions()` resets prior grants to "prompt". It does not deny. A site can re-request geolocation/notifications/notifications and the user can accept in the browser window. For a product whose privacy policy says "permissions blocked", this is a false statement for external sessions. This is the clearest **honesty** gap in the external surface.

**E-7 detail.** `context.route('**/*')` intercepts 100% of requests so that a *possible* abort can happen. When no block is active, every request pays a routing round-trip through Node. On an 8 GB host with several sessions this is measurable overhead and an extra failure surface (a route handler exception can break page loads). A better pattern is to register the route only while blocked, or to use `context.setOffline(true)`-style gating. **Stage 5 candidate**, low risk.

### F. Storage, secrets and audit trail

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| F-1 | SQLite schema v3 with `sessions`, `proxy_allocations`, `privacy_profiles`, all parameterized | Implemented | — | `src/core/storage/schema.js`, `migrations.js` |
| F-2 | `proxy_allocations.session_id` and `privacy_profiles.session_id` unique | Implemented | — | schema v3 |
| F-3 | Proxy credentials stored only in `safeStorage`, keyed by session id | Implemented | — | `secretStore.js`, `proxyManager.js:179-203` |
| F-4 | Session views/IPC/sanitized records never carry credentials | Implemented | — | `shared/validation/proxy.js` `sanitizeProxyConfig` |
| F-5 | Logs pass through mandatory redaction (keys + inline `user:pass@`) | Implemented | — | `logging/redact.js`, `logger.js:19-24` |
| F-6 | OS encryption unavailable → in-memory fallback, never plaintext on disk | Implemented | — | `secretStore.js` |
| F-7 | Orphan secret possible if session creation fails after `saveSecret` | Partial | Medium | `sessionManager.js:305-325` |
| F-8 | WAL mode, transactions for migrations | Implemented | — | `storage/database.js`, `migrations.js` |
| F-9 | Embedded and external engines keep separate cookie/IndexedDB/cache trees | Implemented | — | profile roots (§4.1) |

**F-7 detail.** Create-time flow saves the manual allocation and the secret, then continues with session construction. If a later step throws (validation, persistence), `saveSecret(sessionId, …)` has already written an encrypted blob with no owning session row. There is no compensating delete. The blob is encrypted and keyed to a non-existent session, so it is not a disclosure, but it is unbounded growth and it violates "delete means delete". **Stage 5 candidate**: wrap create in try/catch and delete the secret + allocation on failure.

### G. IPC, preload and renderer

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| G-1 | Preload exposes an explicit allow-list, no raw `ipcRenderer` | Implemented | — | `src/preload/index.cjs` |
| G-2 | Sender validation requires top-level frame + canonical app URL | Implemented | — | `src/main/ipc/index.js` |
| G-3 | Channel names centralized in `ipcChannels.json` | Implemented | — | `shared/constants/ipcChannels.json` |
| G-4 | Renderer touches `window.api` only through `services/api.js` | Implemented | — | `renderer/services/api.js:1-10` |
| G-5 | `assertSessionId` applied to session-scoped proxy handlers | Implemented | — | `proxyIpcHandlers.js:79` |
| G-6 | W-2 `file://` prefix checks still open by design | Partial (accepted) | — | `permissions.js`, `ipc/index.js` |

**G-note.** No IPC channel returns `username`/`password` for a proxy. `PROXY_LIST_BINDINGS` returns sanitized bindings with `hasAuth: true/false`. The Network page accepts credentials in local component state (`NetworkPage.jsx:89-92`) and sends them once; they are not persisted in React state beyond that form. **Implemented.**

### H. Privacy manager and audit semantics

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| H-1 | Privacy defaults applied at launch even with no persisted profile | Implemented | — | `privacyManager.js:104-114` |
| H-2 | Policy changes rejected while running/starting/stopping | Implemented | — | `sessionManager.js:975-981` |
| H-3 | `randomizeFingerprint` hard-coded `false` | Implemented (correct) | — | `privacyManager.js:112` |
| H-4 | Storage isolation audit compares profile roots + duplicate owners | Implemented | — | `checks/storageIsolationAudit.js:6-21` |
| H-5 | Network exposure audit distinguishes direct vs fail-closed vs shared egress | Implemented | — | `checks/networkExposureAudit.js:6-30` |
| H-6 | `pass_with_limitations` is collapsed into `AUDITED_PASS` | Partial (misleading) | Medium | `privacyManager.js:141-144` |

**H-6 detail.** `leakTestRunner` can return `pass_with_limitations` (`:131`) and `networkExposureAudit` starts from that status (`:30`). `runAudit` maps everything except `action_required` and `pass_with_warnings` to `AUDITED_PASS`. So a session whose DNS posture is `low_unverified_canary` can be stored and displayed as "audited pass". This is the audit equivalent of B-5: the label outruns the evidence. **Stage 5 candidate**: add a distinct `audited_pass_with_limitations` status, or widen the warn mapping.

### I. Concurrency and capacity

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| I-1 | 2 concurrent external sessions launch, navigate, persist profiles and clean up | Real-process verified | — | `tests/integration/browserLifecycle.test.js` output |
| I-2 | Per-session free memory after launch was ~509 MB on an 8 GB host | Real-process measured | — | test stdout |
| I-3 | 5 / 10 / 100 concurrent sessions | Unverified | Medium | no benchmark |
| I-4 | Integration suite runs serially (`fileParallelism: false`) to avoid overlap on 8 GB | Implemented (honest) | — | `vitest.config.js:11` |
| I-5 | No per-session CPU/RAM budget or admission control | Missing | Medium | — |

Observed run (this host):

```
[integration-metrics] {
  s1StartupMs: 1951,
  s1Pid: 10376,
  s2Pid: 2568,
  freeBeforeMB: 733,
  freeAfter1MB: 470,
  freeAfter2MB: 509
}
```

Interpretation, stated carefully: startup for the first session was ~1.95 s; two Chromium processes were observed with distinct PIDs; free system memory dropped from 733 MB to a 470–509 MB band. "Free MB" is a system-wide snapshot, not per-session RSS, and it is noisy. **Do not** derive a sessions-per-GB figure from it. The honest statement is: *2 external sessions are verified on this host; per-session footprint was not measured; 5+ is untested.*

### J. Lifecycle and shutdown

| ID | Finding | Classification | Severity | Evidence |
|---|---|---|---|---|
| J-1 | Shutdown coordinator closes sessions before window/view teardown, once | Implemented | — | `lifecycle/shutdown.js:12-59` |
| J-2 | SQLite closed exactly once on quit | Implemented | — | `shutdown.js` |
| J-3 | Unexpected external-browser close is surfaced as an event | Implemented | — | `localPlaywrightWorker.js:166-182` |
| J-4 | Smoke test bypasses shutdown coordinator (`app.exit`) | Partial (test-only) | Low | `smokeTest.js:21-37` |
| J-5 | Embedded session handlers are never removed on close | Partial | Medium | `permissions.js:43-58`, no `removeListener` |

---

## 6. Implemented vs verified matrix

| Capability | Code exists | Unit/integration test | Real process observed | Independent of report |
|---|---|---|---|---|
| Per-session profile separation | Yes | Yes | Yes (2 sessions) | Yes |
| Profile lock exclusivity | Yes | Yes | Implicit (launch test) | Yes |
| Unique proxy endpoint rule | Yes | Yes | Yes (2 proxies) | Yes |
| Fail-closed on dead proxy | Yes | Yes | Yes (blocked launch) | Yes |
| Fail-closed mid-session | Yes | Yes | Not observed | Partial |
| Tor shared service + bridge | Yes | Yes (stubbed spawn) | **No** | No |
| Live Tor exit routing | Yes | No | No | No |
| Egress IP verification | Yes | Yes (controlled proxy) | Yes (controlled proxy) | Yes |
| Egress verification *of the tab's route* | No | No | No | — |
| Embedded permission denial | Yes | Yes | Smoke only | Partial |
| External permission denial | **No** (clear only) | No | No | — |
| Download blocking (embedded) | Yes | Yes | No | Partial |
| Download blocking (external) | Yes | Partial | No | Partial |
| GPC header (embedded) | Yes | Yes | No | Partial |
| GPC header (external) | Yes | No | No | No |
| WebRTC policy | Yes | Yes (recorded) | No | Partial |
| Rotation applied to live browser | Partial | Yes (Tor only) | No | Partial |
| Storage isolation audit | Yes | Yes | Yes (dirs) | Yes |
| Credential secrecy in IPC/DB/logs | Yes | Yes | Yes (smoke) | Yes |
| W-1 CSP | Yes | Yes | Smoke (prod build) | Yes |
| W-2 origin checks | Yes (open item) | Yes | No | Partial |
| 5/10/100 sessions | — | No | No | No |
| Linux / Win10 | — | No | No | No |
| Residential proxy | Interface only | No | No | No |

---

## 7. Gap register (input to Stage 3)

| Gap ID | Description | Severity | Type | Candidate action |
|---|---|---|---|---|
| GAP-01 | Rotation can persist without updating live worker (external) | Medium | Correctness | Add `applyProxy` to external worker or block rotation while running |
| GAP-02 | Rotation clears embedded blocked flag before verification | Medium | Ordering | Verify first, then unblock |
| GAP-03 | Verification measures proxy, not tab | Medium | Semantics | Relabel + add optional in-page probe |
| GAP-04 | Zero-binding sessions run direct with no explicit decision | Medium | Policy | Require explicit "direct" acknowledgement or default deny |
| GAP-05 | External permissions not denied, only cleared | Medium | Privacy | Use `context.grantPermissions([])` + document, or deny via CDP |
| GAP-06 | Session-level embedded handlers accumulate per launch | Medium | Resource | Register once per `Session`, or remove on close |
| GAP-07 | `pass_with_limitations` → `AUDITED_PASS` | Medium | Honesty | New status / mapping fix |
| GAP-08 | Orphan safeStorage secret on failed create | Medium | Hygiene | Compensating delete |
| GAP-09 | No admission control / capacity signal | Medium | Capacity | Preflight estimate + warning banner |
| GAP-10 | Endpoint key not normalized | Low | Correctness | Normalize `protocol://host:port` |
| GAP-11 | External initial page not covered by download listener | Low | Defense-in-depth | Attach to existing pages |
| GAP-12 | Always-on route interception overhead | Low | Performance | Route only while blocked |
| GAP-13 | Duplicate `will-navigate` handlers | Low | Hygiene | Single owner |
| GAP-14 | Smoke test bypasses shutdown coordinator | Low | Test-only | Route through coordinator |
| GAP-15 | Tor live routing unverified | Medium | Evidence | Requires external binary approval |
| GAP-16 | No Linux / Win10 evidence | Medium | Evidence | Requires other hosts |
| GAP-17 | No 5/10/100-session benchmark | Medium | Evidence | Requires time/hardware |

GAP-15/16/17 are **resource-dependent**: they cannot be closed by code changes alone and must be reported as limitations, not silently claimed as done.

---

## 8. Things that look like isolation but are not

This section exists to prevent future over-claiming.

1. **`safeStorage` is not a session boundary.** It protects secrets at rest. Two sessions' secrets are separate because of the *key* (session id), not because `safeStorage` is per-profile.
2. **A verified egress IP is not a per-tab guarantee.** See B-5.
3. **`IsolateSOCKSAuth` is circuit isolation, not identity isolation.** Two sessions can share an exit relay.
4. **`clearPermissions()` is not denial.** It resets to prompt.
5. **`sharedAllowed` is not "safe sharing".** It is an explicit operator override; it removes the endpoint-uniqueness guarantee by design.
6. **`file://` CSP enforcement is not origin isolation.** W-2 prefix checks remain open by design.
7. **`sandbox: true` on the embedded view is not process-per-session.** Chromium may share a renderer process across sites; site isolation is Chromium's job, profile storage is ours.
8. **Profile directory permissions are advisory on Windows.** No ACL is created.

---

## 9. Verification status of Phase 4 claims

| Claim | Status after this audit |
|---|---|
| ESLint 0/0 | **Verified** (re-run) |
| 21/21 files, 77/77 tests | **Verified** (re-run) |
| Production renderer build | **Verified** (re-run) |
| Electron smoke, no Node in renderer | **Verified** (re-run, sandboxed APPDATA) |
| 2-session external lifecycle | **Verified** (test observed) |
| Embedded fail-closed E2E | **Not re-run** in this audit |
| 3B security E2E | **Not re-run** in this audit |
| Master E2E | **Not re-run** in this audit |
| Live Tor executable routing | **Not verified** |
| Residential proxy integration | **Not implemented** (interface only) |
| Linux runtime | **Not verified** |
| Windows 10 runtime | **Not verified** |
| 5/10-session scale | **Not verified** |

---

## 10. Invariants that Stage 5 must preserve

1. **W-1 CSP** stays enforced with `script-src 'self'` and `connect-src 'self'` in production.
2. **W-2 origin checks** are not weakened; the `file://` prefix items stay open, not "fixed" by loosening.
3. **Sandbox / `contextIsolation` / `nodeIntegration: false`** remain on the embedded view.
4. **IPC sender validation** (top-level frame + canonical app URL) remains on every handler.
5. **`safeStorage`** remains the only credential path; memory fallback only when OS encryption is unavailable.
6. **Credentials never** appear in IPC responses, SQLite, logs, audit output, or UI state beyond the input form.
7. **Profile isolation** (`profileId = id`, separate roots, lock file) is not relaxed.
8. **No fingerprint randomization, anti-detection, platform evasion, anti-abuse bypass, fake identity generation, or anonymity/untraceability claims.**
9. **Phase 4 Network Manager architecture** is not rewritten; changes are additive and backward-compatible.
10. **Tor and Manual Proxy** keep working; no schema migration unless genuinely required.

---

## 11. Handoff to Stage 2

Stage 2 must answer, with sources and dates:

1. What does Chromium actually guarantee about storage partitioning per profile, and where does it *not* isolate (e.g. shared GPU cache, DNS cache, OCSP, CRL, certificate stores)?
2. What is the real correlation surface for "same site, different account, same host" when only the proxy differs?
3. What does `IsolateSOCKSAuth` prove and not prove about exit-node uniqueness?
4. What are the documented limits of `clearPermissions()` vs a denial handler in Playwright?
5. Which of GAP-01..GAP-14 can be closed without touching W-1/W-2/Phase 4 architecture?

Deliverables: `docs/research/AK_Internal_Multi_Session_Privacy_Threat_Model.md` and `docs/research/AK_Internal_Cross_Site_Correlation_Research.md`.

---

## 12. Appendix A — Files inspected

**Core session/browser**
`src/core/session-manager/sessionManager.js`, `sessionStore.js`, `profileLock.js`
`src/core/browser-manager/localPlaywrightWorker.js`
`src/main/browser/embeddedWebContentsWorker.js`, `src/main/browser/*` view helpers

**Proxy/network**
`src/core/proxy-manager/proxyManager.js`, `proxyRotationManager.js`, `proxyHealthMonitor.js`
`providers/manualProxyProvider.js`, `providers/torProvider.js`, `providers/torService.js`, `providers/torSocksBridge.js`, `providers/proxyProvider.js`
`verification/egressVerifier.js`, `verification/leakTestRunner.js`, `verification/proxyTransport.js`

**Privacy**
`src/core/privacy-manager/privacyManager.js`, `privacyDiagnostics.js`, `privacyPolicy.js`
`checks/storageIsolationAudit.js`, `checks/networkExposureAudit.js`, other `checks/*`

**Storage/secrets/logging**
`src/core/storage/schema.js`, `migrations.js`, `database.js`, `index.js`, `repositories/*.js`
`src/main/platform/secretStore.js`
`src/core/logging/redact.js`, `logger.js`

**Security/IPC/UI**
`src/main/security/csp.js`, `permissions.js`, `originPolicy.js`
`src/main/ipc/index.js`, `src/main/proxy/proxyIpcHandlers.js`
`src/preload/index.cjs`, `src/shared/constants/ipcChannels.json`
`src/shared/validation/proxy.js`, `session.js`, `embedded.js`
`src/renderer/services/api.js`, `hooks/useProxyNetwork.js`, `hooks/useEmbeddedBrowser.js`
`src/renderer/pages/NetworkPage.jsx`, `components/EmbeddedBrowserPanel.jsx`

**Lifecycle/tests**
`src/main/lifecycle/shutdown.js`, `smokeTest.js`, `vitest.config.js`
`tests/integration/browserLifecycle.test.js`, `proxyNetworkIsolation.test.js`, `torAndPrivacyIsolation.test.js`

## Appendix B — Evidence log (this audit session)

| # | Action | Result |
|---|---|---|
| 1 | ESLint full repo | exit 0 |
| 2 | Vitest full suite | 21 files / 77 tests pass, 30.01 s |
| 3 | Vite production build | exit 0, 51 modules |
| 4 | Electron smoke (sandboxed APPDATA) | `ok: true`, `nodeExposed: false` |
| 5 | Electron process sweep | 3 transient processes during smoke teardown |
| 6 | `git status` / `git diff --stat` | branch `master`, HEAD `5629e38`, uncommitted work preserved; no git writes performed |
| 7 | Document register read | DOC-001…DOC-021 registered; DOC-005 corrupt |
| 8 | Storage migration review | schema v3, idempotent JSON import, parameterized SQL |

## Appendix C — Capacity statement (measured vs claimed)

| Claim | Evidence | Status |
|---|---|---|
| 1 session, external, persistent profile | integration test | Verified |
| 2 sessions, external, independent proxies | integration test + observed PIDs | Verified |
| 2 sessions, embedded + external concurrently | not run in this audit | Unverified |
| 5 concurrent sessions | not run | Unverified |
| 10 concurrent sessions | not run | Unverified |
| 100 concurrent sessions | not run; no admission control | Unsupported |
| CPU per session | not measured | Unknown |
| RAM per session | not measured (only system free memory band) | Unknown |

**Rule going forward:** configured capacity, tested capacity, recommended capacity and resource-dependent capacity must be reported separately. No capacity number may appear in product copy or documentation unless it has a matching measured row here.
