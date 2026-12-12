# AK Internal — Multi-Session Privacy Final Report (Stages 1–7)

**Document ID:** DOC-027
**Version:** v1.0
**Date:** 2026-12-10
**Baseline:** `master` (`5629e38`), Windows 11 x64, Electron 45.6.2, Chromium 156,
Node 24.23.0
**Status:** Implementation complete for the approved Wave 1 scope; deferred and
resource-dependent items are listed explicitly.

---

## 1. Executive summary

This cycle audited, modelled, planned and implemented a bounded set of
privacy/isolation improvements for running several authorized accounts in
separate AK Internal browser sessions.

- **No high-severity defect was found or introduced.**
- **Eight changes were implemented** (rotation integrity, explicit direct-connectivity
  recording, honest audit status, idempotent embedded policy registration, create-failure
  compensation, endpoint-key normalization, current Tor isolation credentials, and audit
  honesty flags).
- **No schema migration, new IPC channel, dependency, or credential-path change** was made.
- **W-1 CSP, W-2 origin checks, sandbox/contextIsolation, IPC sender validation, safeStorage
  and profile isolation were not weakened.**
- Verification on this host: ESLint clean, **26 test files / 92 tests passing**, production
  build successful, Electron smoke `ok: true` with `nodeExposed: false` and
  `requireExposed: false`.
- Tested capacity remains **2 concurrent browser sessions on this host**. It is not evidence
  for 5, 10 or 100 sessions, and this report does not claim otherwise.

The product's honest position is unchanged and now stated more precisely: AK Internal
separates **profile state** structurally and **network routes** conditionally; it does not
prevent device-level or account-level correlation, and it makes no anonymity claim.

---

## 2. Scope and baseline

### 2.1 In scope

- Same site, two different authorized accounts in separate sessions.
- Different sites, same operator, multiple sessions.
- Manual proxy and Tor route selection per session.
- Embedded (`WebContentsView`) and external (Playwright) engines.
- Local credential handling and audit reporting.
- Operator error paths: rotation, direct connectivity, shared endpoints, deleted profiles.

### 2.2 Out of scope

- Fingerprint randomization or spoofing.
- Anti-detection, platform evasion, anti-abuse bypass.
- Fake identities or persona generation.
- Anonymity or untraceability guarantees.
- OS compromise, kernel malware, hostile administrator.
- Paid provider accounts and live `tor.exe` installation.

### 2.3 Baseline state

- Branch `master`, HEAD `5629e38`.
- The working tree already contained uncommitted Phase 4 work when this cycle began; every
  pre-existing modification and untracked document was preserved.
- No `git commit`, `push`, `reset`, `clean`, `checkout` or branch switch was performed.
- No file was deleted. Temporary benchmark profiles were created under the OS temp directory
  and left for the OS to clean.

---

## 3. Method and evidence quality

| Stage | Output | Evidence type |
|---|---|---|
| 1 | DOC-022 architecture audit | Direct code reading + independently re-run baseline checks |
| 2 | DOC-023 threat model, DOC-024 correlation research | Code + primary vendor/specification sources |
| 3 | DOC-025 roadmap | Synthesis of Stage 1/2, measurable acceptance criteria |
| 4 | DOC-026 change map | File/function/DB/IPC/UI/test/rollback mapping |
| 5 | Code changes | Additive implementation |
| 6 | Lint, tests, build, smoke, small-session measurement | Executed on this host |
| 7 | This report | Consolidated, with limitations |

Evidence-quality rule used throughout:

- **High** — primary specification or official vendor documentation read directly, or a
  test executed on this host.
- **Medium** — code reading without a runtime experiment, or reputable secondary source.
- **Low** — inference; never reported as measured fact.

---

## 4. Architecture audit results (Stage 1)

The Stage 1 audit (DOC-022) produced 30 findings and a gap register GAP-01…GAP-17.

| Severity | Count | Representative issues |
|---|---|---|
| High | 0 | — |
| Medium | 7 | Rotation drift, silent direct routing, verification scope, handler accumulation, audit-label collapse, external permissions, external sandbox |
| Low | 9 | Endpoint spelling, legacy Tor credentials, GPC property mismatch, orphan secret, listener duplication |

The audit's central conclusion: **storage isolation is structurally sound; route honesty and
label honesty were the weak points**, not profile separation.

---

## 5. Threat model summary (Stage 2)

DOC-023 models eight actors (site operator, third-party tracker, network observer, proxy
provider, Tor exit, local same-user process, another session, and the operator) and 36
threats T-01…T-36 across storage, network, browser surface, credentials/IPC and audit honesty.

The most under-modelled adversary is the operator: the realistic failure modes are not
sophisticated attacks but silent direct routing, shared endpoints, rotation drift and
over-trusting a "verified" label. The implemented changes target exactly those.

Explicit non-goals are stated in the document: no anonymity, no anti-detection, no synthetic
identity, no anti-abuse circumvention.

---

## 6. Cross-site correlation findings (Stage 2)

DOC-024 separates correlation into ten layers. The honest summary:

| Layer | Separated by AK Internal? |
|---|---|
| Profile storage, cookies, storage, cache | **Yes** (separate directories) |
| Egress IP | **Conditionally** (only when routes differ and stay correct) |
| DNS | **Conditionally** (proxy-dependent; direct uses OS resolver) |
| TLS/HTTP fingerprint | **No** (same Chromium build) |
| Device fingerprint | **No** (same host) |
| Behaviour and account data | **No** |

Chromium storage partitioning (Chrome 115+) helps against third-party trackers inside one
profile; it adds nothing to cross-profile isolation, which is already stronger. Tor circuit
isolation (`IsolateSOCKSAuth`) does not guarantee distinct exit IPs.

---

## 7. Gap matrix and dispositions (Stage 3)

| Disposition | Gaps / items |
|---|---|
| Implemented | GAP-01, GAP-02, GAP-03 (wording/model), GAP-04 (recording/audit), GAP-06, GAP-07, GAP-08, GAP-10, GAP-11, GAP-13; new Tor credential format and pooled-socket closure |
| Deferred with reason | GAP-05 (no Playwright deny API), GAP-09 (no benchmark), GAP-12 (perf only), GPC JS property, external OS sandbox, profile purge on delete |
| Rejected | GAP-14 (test-only smoke bypass) |
| Resource-dependent | GAP-15 (live Tor), GAP-16 (Linux/Win10), GAP-17 (5/10/100 sessions) |

Full acceptance criteria and rollback are in DOC-025 and DOC-026.

---

## 8. Implemented changes (Stage 5)

### 8.1 Rotation integrity (C-1)

- `SessionManager.rotateSessionProxy` now refuses to rotate a **running external** session
  (`{ rotated: false, supported: false, reason }`) and persists nothing, because Playwright
  cannot change a live persistent context's proxy.
- For a live embedded session it applies the new route, calls `closeAllConnections()`, then
  verifies egress. The fail-closed blocked flag is cleared only when verification succeeds.
- `ProxyRotationManager` accepts `skipVerification` so the caller can verify after the live
  browser is switched.
- `EmbeddedWebContentsWorker.applyProxy` no longer clears the blocked flag implicitly; it
  exposes `closeAllConnections()` and `liveProxyRotation: true`.
- `LocalPlaywrightWorker` advertises `liveProxyRotation: false`.
- External download suppression now also attaches to pages that already exist at launch
  (including the initial page).

### 8.2 Explicit direct-connectivity decision (C-2)

- `directConnectivityAcknowledged` added to the privacy policy, validated as a boolean and
  stored in the existing `policy_json` (no migration).
- The New Session page shows an explicit checkbox when no proxy is configured and sends the
  decision with the create payload.
- The decision is persisted through `PrivacyManager.configurePrivacy`.
- **Documented deviation:** creation is *not* hard-rejected without acknowledgement. Hard
  rejection would break the normal "create, then configure a proxy" flow and programmatic
  creation. Instead the audit reports `directDecision: 'unacknowledged'` with a warning.

### 8.3 Audit label honesty (C-3)

- Added `PRIVACY_STATUS.AUDITED_PASS_WITH_LIMITATIONS` (`audited_pass_with_limitations`).
- `pass_with_limitations` no longer collapses into `audited_pass`.
- `pass → audited_pass`, `pass_with_warnings → audited_warn`,
  `action_required → audited_warn`.

### 8.4 Idempotent embedded policy registration (C-4)

- New Electron-free module `src/main/security/sessionPolicyRegistry.js`.
- Handlers are registered once per policy signature on a cached `Session`; a signature change
  disposes the previous download/permission/header registrations before re-registering.
- Repeated launches no longer accumulate listeners.
- The worker's fail-closed `will-navigate` handler and the origin policy handler remain
  separate by design.

### 8.5 Create-failure compensation (C-5)

- `createSession` now wraps everything after proxy validation in a guarded block.
- On failure it removes the in-memory record, the secret, the proxy allocation and the
  repository row, then rethrows the original error. No orphan encrypted secret or allocation
  survives a failed create.

### 8.6 Endpoint-key normalization (C-6)

- Added `normalizeProxyEndpoint()` to `src/shared/validation/proxy.js`.
- Uniqueness comparison uses a normalized key (scheme/host case, default-port stripping).
  Different schemes remain distinct on purpose.
- The displayed/persisted `server` string is unchanged.

### 8.7 Tor isolation credential format (C-7)

- Allocation and rotation now use username `<torS0X>0` with a random 16-byte per-session
  isolation password, replacing the legacy `ak_<slug>_<hex>` username.
- Bridge Basic auth remains separate and random.
- Live Tor routing remains unverified because no `tor.exe` is installed.

### 8.8 Audit honesty flags and copy (C-8)

- Permission audit exposes `permissionDenialEnforced` (false for external) and
  `gpcHeaderOnly: true`.
- Network audit exposes `directDecision` (`acknowledged` / `unacknowledged` /
  `not_applicable`).
- Network page copy now says permissions are restricted (external can still prompt) and GPC
  is header-only.

### 8.9 Files touched

| File | Change |
|---|---|
| `src/core/session-manager/sessionManager.js` | Rotation gate/order, create compensation, direct decision persistence |
| `src/core/proxy-manager/proxyRotationManager.js` | `skipVerification` option |
| `src/core/proxy-manager/proxyManager.js` | Normalized endpoint conflict check |
| `src/core/proxy-manager/providers/torProvider.js` | Current Tor isolation credentials |
| `src/core/browser-manager/localPlaywrightWorker.js` | Capability flag, initial-page download coverage |
| `src/main/browser/embeddedWebContentsWorker.js` | `applyProxy` semantics, `closeAllConnections`, capability |
| `src/main/security/sessionPolicyRegistry.js` | **New** idempotent registration |
| `src/main/security/permissions.js` | Delegates to registry |
| `src/core/privacy-manager/privacyPolicy.js` | New status, new policy field |
| `src/core/privacy-manager/privacyManager.js` | Status mapping, launch option |
| `src/core/privacy-manager/privacyDiagnostics.js` | Pass policy, GPC note |
| `src/core/privacy-manager/checks/permissionAudit.js` | Honesty flags |
| `src/core/privacy-manager/checks/networkExposureAudit.js` | `directDecision` |
| `src/shared/validation/proxy.js` | `normalizeProxyEndpoint` |
| `src/renderer/pages/NewSessionPage.jsx` | Direct-connectivity checkbox |
| `src/renderer/pages/NetworkPage.jsx` | Honest permission/GPC copy |

### 8.10 Tests touched/added

| File | Covers |
|---|---|
| `tests/unit/sessionRotation.test.js` (new) | External refusal, embedded apply→close→verify order |
| `tests/unit/directConnectivityDecision.test.js` (new) | Decision persistence, secret/allocation rollback |
| `tests/unit/privacyAuditHonesty.test.js` (new) | Status mapping, engine honesty, direct decisions |
| `tests/unit/embeddedPolicyIdempotency.test.js` (new) | Single registration, policy change disposal |
| `tests/unit/proxyEndpointNormalization.test.js` (new) | Equivalent-spelling collisions |
| `tests/unit/torProvider.test.js` (updated) | `<torS0X>0` username, distinct isolation passwords |
| `tests/unit/privacyManager.test.js` (updated) | Limited pass persists distinctly |
| `tests/integration/torAndPrivacyIsolation.test.js` (updated) | Current Tor credential form |

---

## 9. Security invariants verification

| Invariant | Result | Evidence |
|---|---|---|
| W-1 production CSP unchanged | **Pass** | `csp.js` untouched; no CSP edits in this cycle |
| W-2 origin checks not weakened | **Pass** | `originPolicy.js`, `permissions.js` navigation/redirect checks unchanged in intent |
| Embedded `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` | **Pass** | No change to window/webPreferences construction |
| IPC sender validation (top-level frame + canonical app URL) | **Pass** | No IPC handler change; smoke bridge works |
| `safeStorage` only credential path | **Pass** | No credential moved to SQLite/IPC/logs |
| No credential in logs/UI/DB | **Pass** | Sanitized shapes preserved; tests assert no raw secrets |
| Profile isolation (`profileId = id`, separate roots, lock) | **Pass** | Unchanged; integration storage tests pass |
| Tor and Manual providers still functional | **Pass** | Provider contracts unchanged; tests pass |
| No fingerprint randomization | **Pass** | `randomizeFingerprint` still forced false |
| No schema migration | **Pass** | `CURRENT_SCHEMA_VERSION` unchanged at 3 |

Open by design: W-2 `file://` prefix items remain as previously documented and were not
weakened or "fixed" in this cycle.

---

## 10. Test and build verification (Stage 6)

Executed on this host on 2026-12-10 with Node `C:\Users\91626\AppData\Local\Programs\node-v24.23.0\node.exe`.

| Check | Command | Result |
|---|---|---|
| Lint | `eslint src tests` | exit 0, no output |
| Unit + integration | `vitest run` | **26 files passed, 92 tests passed**, ~31.9 s |
| Build | `vite build` | success, 51 modules, ~1.9 s |
| Electron smoke | `electron . --smoke-test` | exit 0, `ok: true`, `nodeExposed: false`, `requireExposed: false`, `readyState: complete` |

Baseline before this cycle was 21 files / 77 tests; 15 new tests were added and no existing
test was removed. Three existing assertions were updated because they encoded the old
behaviour that this cycle intentionally corrected (Tor username form, audit status, Tor
username uniqueness).

Smoke result file: `%TEMP%\ak-internal-smoke.json` (written by `smokeTest.js`).

### 10.1 Flake observed

One full run failed `browserLifecycle` with `Failed to close browser cleanly: Browser close
timed out` under heavy host load. The same suite passed when run alone, and the next full run
passed 92/92. This is a close-timeout under load, not a functional failure, and it is recorded
here rather than hidden. The 5 s close timeout in `LocalPlaywrightWorker` is the relevant knob
if it recurs.

---

## 11. Capacity evidence

Capacity is reported in four separate categories. No number is promoted without evidence.

### 11.1 Configured capacity

No hard session cap in code. Bound by disk, memory and OS handles. Each session costs one
profile directory, one lock file, one Chromium process tree (external) or one
`WebContentsView` (embedded), and optionally one proxy binding.

**Status:** unbounded by configuration.

### 11.2 Tested capacity

Two measurements were taken, both with **2 real browser sessions on this host**:

| Source | Setup | Observed |
|---|---|---|
| Integration harness (`browserLifecycle`) | 2 visible external sessions via `LocalPlaywrightWorker` | startup 1.83 s (first), PIDs 23332 / 12764, system free memory 692 → 469 → 292 MB |
| Dedicated measurement script | 2 Playwright sessions, headless, `about:blank` | startup 324 ms / 282 ms; 4 `chrome-headless-shell` processes; **195 MB total working set** (~98 MB/session); **0% idle CPU over 5 s**; system free memory 525 → 357 MB |

Caveats:

- The headless measurement is a lower bound; visible Chromium is heavier.
- Working set was summed for processes using `remote-debugging-pipe` and matched by executable
  name, so it excludes unrelated browsers.
- System free memory is host-wide, not per-session RSS, and fluctuates.
- CPU was sampled only while idle on `about:blank`, not under page load.

**Status:** 2 external sessions verified on this host only.

### 11.3 Recommended capacity

Engineering judgement, not measurement:

- 2 concurrent sessions on an 8 GB Windows host with the current Chromium build.
- 3 only with active monitoring and no other heavy applications.
- Do not recommend 5+ without a benchmark.

**Status:** recommendation, not a guarantee.

### 11.4 Resource-dependent capacity

| Blocker | Needed |
|---|---|
| 5 / 10 / 100 sessions | Benchmark on target hardware with CPU/RAM sampling |
| Embedded + external concurrency | Runtime matrix and measurement |
| Linux / Windows 10 | Host access |
| Live Tor routing | `tor.exe` install with explicit approval |
| Residential proxies | Paid provider account |

---

## 12. Limitations and unverified claims

1. **No live Tor binary.** Tor behaviour is verified against a mock SOCKS5 server, not a real
   daemon. Credential format now matches the current spec, but real routing is unverified.
2. **No Linux or Windows 10 runtime.** All runtime evidence is Windows 11.
3. **No 5/10/100-session benchmark.** Do not extrapolate from 2.
4. **External permissions are not denied.** Playwright exposes grant/clear only. The audit
   now says so; the engine can still prompt.
5. **GPC is header-only.** `navigator.globalPrivacyControl` is not overridden.
6. **External Chromium OS sandbox** is the Playwright default and was not changed.
7. **Profile data is not purged on delete.** Deleting a session removes metadata, not the
   browser directory. This is documented, not silently "fixed".
8. **Verification measures the proxy route**, not per-tab packet captures. Post-rotation
   ordering was fixed, but the audit label still describes route posture, not a tab-level
   proof.
9. **Device and account correlation remain possible** and are out of scope by design.
10. **DNS posture is heuristic.** No OS-level DNS capture was performed.

---

## 13. Rollback and operational guidance

Every change is additive and file-scoped; see DOC-026 §6. Summary:

- Revert the listed files per change; no database downgrade is needed.
- Do not delete profile directories or the SQLite file.
- If C-2 is reverted, existing `policy_json` may still contain
  `directConnectivityAcknowledged`; old code ignores unknown keys.
- If C-3 is reverted, `audited_pass_with_limitations` rows remain readable.
- Re-run lint, tests, build and smoke after any rollback.

Operational guidance:

- Stop a session before rotating its proxy (external sessions now enforce this).
- Treat direct connectivity as an explicit choice, not a default.
- Do not treat a "verified" label as proof that a specific tab cannot be fingerprinted.
- Treat delete as metadata deletion unless a purge policy is approved.

---

## 14. Documentation and traceability

| ID | Document | Status |
|---|---|---|
| DOC-022 | Multi-Session Privacy Architecture Audit | v1.0 |
| DOC-023 | Multi-Session Privacy Threat Model | v1.0 |
| DOC-024 | Cross-Site Correlation Research | v1.0 |
| DOC-025 | Multi-Session Privacy Roadmap | v1.0 |
| DOC-026 | Multi-Session Privacy Change Map | v1.0 |
| DOC-027 | This final report | v1.0 |

Registration convention:

- The register already used DOC-020 (residential proxy research) and DOC-021 (Phase 4
  architecture audit). The new documents therefore start at **DOC-022**; earlier planning
  notes that called the Stage 1 audit "DOC-020" were corrected.
- Prior register/tracker versions are archived in `docs/archive/`.
- DOC-005 remains corrupt/unreadable and was not modified; recovery still requires owner
  approval.

Traceability of requirement → threat → change → test is in DOC-026 §8.

---

## 15. Risks, open items and recommendation

### 15.1 Residual risks accepted

- Tor exit IP reuse is possible and disclosed.
- A same-user local process can read profile data; the OS user boundary is the limit.
- Windows directory modes are advisory.
- External engine permissions can still be granted by the operator.
- Device-level correlation is not addressed.

### 15.2 Open items requiring a decision or resources

| Item | Owner action |
|---|---|
| Profile purge on delete | Product decision + backup story |
| Live Tor verification | Approve `tor.exe` install |
| External Chromium sandbox | Validate a `chromiumSandbox: true` launch matrix |
| GPC JS property | Wait for a supported Electron API |
| 5/10/100-session benchmark | Provide hardware/time |
| W-2 `file://` residual | Decide whether to tighten further |

### 15.3 Recommendation

Accept this cycle as a **privacy-honesty and route-integrity improvement**, not as a claim of
anonymity or unlinkability. The product now refuses to report a rotation it did not apply,
records an explicit direct-connectivity decision, no longer collapses limited audits into a
clean pass, stops accumulating session handlers, stops leaking orphan secrets on failed
creation, normalizes endpoint identity correctly, and uses the current Tor isolation
credential form.

Next work should be driven by evidence, not optimism: first a 5-session benchmark on the
target host, then a live Tor routing run with approval, then a Linux runtime check. Until
those exist, capacity claims stay at 2 sessions and the limitations in §12 stay in the
product documentation.
