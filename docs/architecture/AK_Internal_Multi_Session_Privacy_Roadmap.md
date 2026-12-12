# AK Internal — Multi-Session Privacy Roadmap (Stage 3)

**Document ID:** DOC-025
**Version:** v1.0
**Date:** 2026-12-10
**Baseline:** `master` (`5629e38`)
**Inputs:** DOC-022 (architecture audit), DOC-023 (threat model), DOC-024 (correlation research)
**Status:** Approved plan for Stage 5 implementation, subject to the constraints in §2

---

## 1. Purpose

Convert the Stage 1 gaps and Stage 2 threats into a **bounded, testable** change set that:

- makes the product's existing claims true,
- does not expand them,
- does not touch W-1/W-2 enforcement,
- does not rewrite the Network Manager,
- and can be rolled back file-by-file.

Everything not listed in §4 is out of scope for this cycle.

---

## 2. Constraints (non-negotiable)

1. W-1 CSP stays as-is (`script-src 'self'`, `connect-src 'self'` in production).
2. W-2 origin checks are not weakened; open `file://` items remain open.
3. Embedded `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` stay.
4. IPC sender validation (top-level frame + canonical app URL) stays on every handler.
5. `safeStorage` remains the only credential path.
6. No credentials in IPC, SQLite, logs, audits, or UI.
7. Profile isolation (`profileId = id`, separate roots, lock file) is not relaxed.
8. No fingerprint randomization, anti-detection, evasion, or anonymity claims.
9. No schema migration unless genuinely required; preference is to reuse `policy_json`.
10. Tor and Manual Proxy keep working; no provider rewrite.
11. All changes additive/backward-compatible; existing sessions must still start.

---

## 3. Gap disposition

| Gap | Threat | Disposition | Wave | Risk | Why |
|---|---|---|---|---|---|
| GAP-01 rotation not applied to external worker | T-11 | **Implement** | 1 | Low | Reject rotation while running with a clear, actionable error (Playwright cannot change proxy post-launch) |
| GAP-02 rotation unblocks embedded before verification | T-11/T-13 | **Implement** | 1 | Low | Verify, then unblock; also `closeAllConnections` |
| GAP-03 verification is proxy-scoped, not tab-scoped | T-13/T-34 | **Implement (wording + model)** | 1 | Low | Rename semantics in audit/UI; keep transport verification |
| GAP-04 zero-binding sessions run direct silently | T-08 | **Implement** | 1 | Low | Explicit direct decision + audit status; no schema change |
| GAP-05 external permissions not denied | T-19 | **Defer** | — | Medium | Playwright exposes grant/clear only; no deny API. Document + audit field; do not fake a denial |
| GAP-06 embedded handlers accumulate | T-22 | **Implement** | 1 | Low–Medium | Idempotent registration keyed by policy signature, with disposal |
| GAP-07 `pass_with_limitations` → `AUDITED_PASS` | T-33 | **Implement** | 1 | Low | Add distinct status; no migration (`status` is free TEXT) |
| GAP-08 orphan secret on failed create | T-30 | **Implement** | 1 | Low | Compensating delete on create failure |
| GAP-09 no capacity signal | T-36 | **Defer (partially)** | 2 | Low | Add documented constant + audit field; no admission control |
| GAP-10 endpoint key not normalized | T-10 | **Implement** | 1 | Low | Normalize `protocol://host:port` before uniqueness check |
| GAP-11 external initial page not covered by download listener | T-20 | **Implement** | 1 | Low | Attach to `context.pages()` at launch |
| GAP-12 always-on route interception | T-25 | **Defer** | — | Low | Changing to conditional routing is a perf optimisation with regression risk; keep, document |
| GAP-13 duplicate `will-navigate` handlers | T-22 | **Implement (with GAP-06)** | 1 | Low | Single ownership |
| GAP-14 smoke bypasses shutdown coordinator | — | **Reject (test-only)** | — | Low | Documented; not a product path |
| GAP-15 Tor live routing unverified | T-17 | **Resource-dependent** | — | Medium | Needs external binary approval |
| GAP-16 Linux / Win10 unverified | — | **Resource-dependent** | — | Medium | Needs other hosts |
| GAP-17 5/10/100 sessions unverified | T-36 | **Resource-dependent** | — | Medium | Needs benchmark time/hardware |
| NEW: legacy Tor isolation creds | T-17 | **Implement** | 1 | Low | Use `<torS0X>0` + isolation string |
| NEW: GPC header/property mismatch | T-23 | **Defer (document)** | 2 | Low | No reliable Electron preference API; state header-only |
| NEW: external Chromium not OS-sandboxed | T-18 | **Defer (document)** | — | Medium | Enabling `chromiumSandbox` may break launches on Windows; requires separate validation |
| NEW: pooled sockets after proxy change | T-12 | **Implement** | 1 | Low | `closeAllConnections()` after `setProxy` |
| NEW: delete does not purge profile | T-05 | **Defer** | — | Medium | Destructive; needs owner decision and UI wording |

### 3.1 Rejected outright

- Fingerprint spoofing or randomization of any kind.
- "Unique identity per session" claims.
- Disabling CSP or origin checks to simplify rotation.
- Storing credentials in SQLite to make rotation easier.
- Rewriting `ProxyManager` around a new abstraction.

---

## 4. Stage 5 approved change set (Wave 1)

Six changes, each independently revertible. No schema migration.

### R-1 — Rotation integrity

**Problem.** `SessionManager.rotateSessionProxy` persists a new binding, reports `rotated: true`, and only then conditionally calls `worker.applyProxy`. External workers have no such method. Tor rotations skip the worker update entirely. `applyProxy` clears the blocked flag before any verification. `setProxy` does not close pooled sockets.

**Change.**

1. `LocalPlaywrightWorker` gains an explicit `applyProxy` that throws a typed error (`PROXY_ROTATION_UNSUPPORTED`) while running, because Playwright cannot change the proxy of a live persistent context.
2. `SessionManager.rotateSessionProxy`:
   - if the session is running and the worker cannot apply the route, reject with an actionable message telling the operator to stop the session first; do **not** persist a rotated binding that the browser is not using.
   - if the worker can apply it (embedded), call `applyProxy`, then `closeAllConnections()`, then run verification, and only clear the blocked flag on success.
3. Tor rotation: update the bridge credentials, then re-resolve the runtime proxy and re-verify; do not leave stale worker state silently.

**Acceptance criteria.**

- AC-1.1: Rotating a running external session returns `{ rotated: false, supported: false, reason }` and leaves the persisted binding unchanged. Test asserts binding equality before/after.
- AC-1.2: Rotating a running embedded session invokes `applyProxy`, then `closeAllConnections`, then verification, in that order. Test asserts call order with spies.
- AC-1.3: The blocked flag is cleared only when verification returns `verified`. Test covers failure → flag stays set.
- AC-1.4: `npm test` rotation tests pass, and no existing rotation test regresses.
- AC-1.5: No credential appears in the rejection reason or logs (redaction test).

### R-2 — Explicit direct-connectivity decision

**Problem.** A session with no proxy binding runs direct with no explicit operator decision. This is the most likely accidental de-anonymization path.

**Change.**

1. Extend the privacy policy JSON with `directConnectivityAcknowledged: boolean` (default `false`). No schema migration: `privacy_profiles.policy_json` already stores arbitrary validated policy.
2. `validatePrivacyPolicy` accepts and validates the new boolean.
3. `ProxyManager.prepareForLaunch` returns `directDecision: 'acknowledged' | 'unacknowledged' | 'not_applicable'`.
4. Session creation UI offers an explicit choice: configure a proxy/Tor **or** tick "run this session with direct connectivity".
5. The decision is recorded in the policy and surfaced in the audit. Creation is **not** hard-blocked, to preserve the "create then configure proxy" flow and programmatic creation (see §3.1 implementation note).
6. `runNetworkExposureAudit` returns `directDecision: 'acknowledged' | 'unacknowledged' | 'not_applicable'`.

**Acceptance criteria.**

- AC-2.1: ~~New session creation without proxy and without acknowledgement is rejected.~~
  **Superseded during implementation.** The create path stays open and the choice is recorded
  and audited instead of blocking creation (backward compatibility). See §3.1.
- AC-2.2: New session creation with acknowledgement succeeds and persists `directConnectivityAcknowledged: true`.
- AC-2.3: A pre-existing session with no policy record still starts and its audit reports a direct `unacknowledged` warning.
- AC-2.4: No credential or proxy value is added to the policy JSON.
- AC-2.5: `DEFAULT_PRIVACY_POLICY` remains fingerprint-neutral (`randomizeFingerprint: false`).

### R-3 — Audit label honesty

**Problem.** `pass_with_limitations` is stored and displayed as `AUDITED_PASS`.

**Change.**

1. Add `PRIVACY_STATUS.AUDITED_PASS_WITH_LIMITATIONS = 'audited_pass_with_limitations'`.
2. Map `pass_with_limitations` to it; keep `pass` → `AUDITED_PASS`, `pass_with_warnings` → `AUDITED_WARN`, `action_required` → `AUDITED_WARN`.
3. UI renders the new status distinctly ("Audited — limitations") with the limitation text from the audit.

**Acceptance criteria.**

- AC-3.1: Unit test asserts the exact mapping for all four overall statuses.
- AC-3.2: A DNS-canary-limited audit is persisted as `audited_pass_with_limitations`, not `audited_pass`.
- AC-3.3: Existing `audited_pass` rows remain readable (no migration, no crash).

### R-4 — Idempotent embedded security policies

**Problem.** `applyEmbeddedSecurityPolicies` registers `will-download` and `onBeforeSendHeaders` on every launch; `session.fromPath` returns the same cached `Session`.

**Change.**

1. Track applied policy state per `Session` in a module-level `WeakMap`, keyed by a signature of `{blockPermissions, restrictDownloads, sendGlobalPrivacyControl}`.
2. On a signature change (or first application), dispose the previous registrations (`removeListener`, `webRequest.onBeforeSendHeaders(null)`, `setPermissionRequestHandler(null)`, `setPermissionCheckHandler(null)`) and register fresh handlers.
3. Make the per-`WebContents` navigation handlers single-owner (remove the duplicate `will-navigate` in the worker, or keep the worker's fail-closed handler and the policy handler with distinct responsibilities and document it).
4. Never remove handlers while the session is running with an active navigation.

**Acceptance criteria.**

- AC-4.1: Applying policies five times to the same fake session leaves exactly one `will-download` listener and one `onBeforeSendHeaders` registration. Test asserts counts.
- AC-4.2: Changing `sendGlobalPrivacyControl` from `true` to `false` removes the header handler; no stale GPC injection. Test covers header calls.
- AC-4.3: Permission handlers still deny when `blockPermissions` is true, and are cleared when it is false. Test covers both.
- AC-4.4: Navigation/redirect restrictions behave identically before and after (existing tests pass).

### R-5 — Orphan secret compensation

**Problem.** `createSession` saves the allocation/secret before later steps that can throw.

**Change.**

Wrap the create path in a try/catch; on failure after `saveSecret`/`syncManualAllocationOnCreate`, call `deleteSecret(sessionId)` and `cleanupForDeletedSession(sessionId)` before rethrowing.

**Acceptance criteria.**

- AC-5.1: Simulated failure after secret save leaves no secret (`deleteSecret` called, or memory map has no key). Test asserts.
- AC-5.2: Simulated failure after allocation save leaves no `proxy_allocations` row. Test asserts.
- AC-5.3: Successful creation still persists both.

### R-6 — Endpoint key normalization

**Problem.** Uniqueness uses raw string equality.

**Change.**

Add `normalizeProxyEndpoint(server)` in `shared/validation/proxy.js`: parse with `URL`, lowercase host, strip default ports for `http`/`https`, preserve explicit non-default ports, normalize `socks4`/`socks5` scheme spelling. Use it in `_findConflictingByServer`. Persist the original `server` string for display; store the normalized key only for comparison (no schema change).

**Acceptance criteria.**

- AC-6.1: `host:3128`, `http://host:3128`, and `HTTP://HOST:3128` collide. Test asserts rejection without `sharedAllowed`.
- AC-6.2: `socks5://host:1080` and `host:1080` collide per documented rule (or are explicitly documented as distinct if scheme matters). Test asserts the chosen rule.
- AC-6.3: Distinct hosts/ports still do not collide.
- AC-6.4: Persisted/displayed `server` is unchanged (sanitization test).

### R-7 — Tor isolation credential format

**Problem.** Isolation credentials use legacy username/password form.

**Change.**

Use the current Tor format: username `<torS0X>0`, password = a per-session random isolation string. Rotation generates a new isolation string. Keep the bridge's own Basic auth unchanged and random.

**Acceptance criteria.**

- AC-7.1: Allocated Tor credentials have `username === '<torS0X>0'` and a non-empty password. Test asserts.
- AC-7.2: Two sessions get different isolation strings. Test asserts.
- AC-7.3: Rotation changes the isolation string. Test asserts.
- AC-7.4: Bridge auth still uses its own random credentials, never the Tor ones. Test asserts.

### R-8 — GPC honesty and external-permission honesty (documentation + audit fields)

**Change (non-behavioural).**

1. Add `gpcPropertyEnforced: false` and `externalPermissionDenialEnforced: false` to the relevant audit output, so the audit cannot imply more than the runtime does.
2. Update the Network page privacy copy to say "GPC header sent" and "permissions restricted" rather than "blocked", for external sessions.
3. Document the limitations in the Stage 7 report.

**Acceptance criteria.**

- AC-8.1: Audit output contains both flags with correct values.
- AC-8.2: No UI string claims "blocked" for external permissions.
- AC-8.3: Existing tests pass; no new claim of denial.

---

## 5. Deferred items and why

| Item | Reason | Revisit condition |
|---|---|---|
| External permission denial | Playwright offers `grantPermissions`/`clearPermissions` only; no deny. Faking it would be dishonest | A supported Chromium/Playwright deny mechanism appears |
| GPC JS property | Electron exposes no documented preference; setting it via CDP is fragile | Electron adds an API |
| External Chromium sandbox | `chromiumSandbox: true` may break launches on Windows and is untested here | A validated launch matrix exists |
| Conditional route interception | Perf only; regression risk on fail-closed | A perf budget requires it |
| Profile purge on delete | Destructive; needs product decision and backup story | Owner approves a purge policy |
| Capacity admission control | Needs real benchmarks first | 5/10-session data exists |
| Live Tor routing | Requires external binary approval | Approval granted |

---

## 6. Capacity model

Capacity must be reported in four distinct categories. No number may migrate between categories without evidence.

### 6.1 Configured capacity

- No hard cap in code. Session count is bounded by disk, memory, and OS handles.
- Each session costs one profile directory, one lock file, one Chromium process tree (external) or one `WebContentsView` (embedded), and optionally one proxy binding.

**Status:** unbounded by configuration.

### 6.2 Tested capacity

| Scenario | Count | Evidence | Date |
|---|---|---|---|
| External sessions, independent proxies | 2 | `tests/integration/browserLifecycle.test.js` + `proxyNetworkIsolation.test.js`, re-run this audit | 2026-12-10 |
| Embedded + external concurrently | 0 | not run | — |
| Embedded sessions concurrently | 0 | not run | — |
| Tor sessions concurrently | 0 | live Tor not available | — |

**Status:** 2 external sessions verified on this host only.

### 6.3 Recommended capacity

Engineering judgement, explicitly **not** measurement:

- 2 concurrent sessions on an 8 GB Windows host with the current Chromium build.
- 3 only with active monitoring and no other heavy applications.
- Do not recommend 5+ without a benchmark.

**Status:** recommendation, not a guarantee.

### 6.4 Resource-dependent capacity

| Blocker | What is needed | Owner action |
|---|---|---|
| 5 / 10 / 100 sessions | Benchmark run on target hardware with CPU/RAM sampling | Time + hardware |
| Linux | Runtime verification on a Linux host | Host access |
| Windows 10 | Runtime verification | Host access |
| Live Tor | `tor.exe` install + approval | Explicit approval |
| Residential proxy | Paid provider account | Purchase approval |

---

## 7. Stage 6 verification plan

### 7.1 Automated

```
node node_modules/eslint/bin/eslint.js .
node node_modules/vitest/vitest.mjs run --reporter=dot
node node_modules/vite/bin/vite.js build
electron.exe . --smoke-test   (sandboxed APPDATA)
```

Pass criteria: lint 0/0; all tests pass (baseline 77 + new ones); build exit 0; smoke `ok: true`, `nodeExposed: false`.

### 7.2 Targeted new tests

- Rotation ordering and refusal (R-1).
- Direct acknowledgement create/start matrix (R-2).
- Audit status mapping (R-3).
- Handler idempotency with a fake session (R-4).
- Create-failure compensation (R-5).
- Endpoint normalization collisions (R-6).
- Tor credential format and rotation (R-7).
- Audit honesty flags (R-8).

### 7.3 Manual/observed

- Launch 2 external sessions, confirm distinct profile dirs and PIDs.
- Confirm embedded session starts, navigates, and stops; confirm no listener growth across 3 restarts (log `listenerCount`).
- Confirm rotation on a running external session produces the actionable refusal, not a false success.

### 7.4 Metrics to record

- Session count, wall-clock startup, system free memory before/after, observed PIDs.
- Explicit statement that free memory is not per-session RSS.

---

## 8. Rollback plan

Every change is additive and file-scoped:

| Change | Files | Rollback |
|---|---|---|
| R-1 | `localPlaywrightWorker.js`, `sessionManager.js`, `proxyManager.js` | Revert the three files; no data migration |
| R-2 | `privacyPolicy.js`, `privacyManager.js`, `proxyManager.js`, `sessionManager.js`, UI | Revert; policy JSON field is ignored by old code |
| R-3 | `privacyPolicy.js`, `privacyManager.js`, UI | Revert; unknown status strings are tolerated |
| R-4 | `permissions.js` | Revert; handlers re-register per launch as before |
| R-5 | `sessionManager.js` | Revert; orphan behaviour returns |
| R-6 | `shared/validation/proxy.js`, `proxyManager.js` | Revert; raw-string matching returns |
| R-7 | `torProvider.js` | Revert; legacy creds return |
| R-8 | audit modules, Network page copy | Revert; flags disappear |

No database downgrade is required because no schema version changes.

**Data safety:** reverting R-2 leaves `directConnectivityAcknowledged` in existing policy JSON. Old code ignores unknown keys if validation re-runs? It does not — `validatePrivacyPolicy` copies only known keys. To keep rollback safe, the new field must be optional and unknown keys must not cause rejection. Verify in the R-2 test.

---

## 9. Traceability

| Requirement | Threat | Gap | Change | Test |
|---|---|---|---|---|
| Isolated sessions | T-01–T-04 | — | unchanged | existing |
| Fail-closed network | T-07 | — | unchanged | existing |
| Honest route state | T-11–T-13, T-34 | GAP-01/02/03 | R-1, R-3 | new |
| Explicit direct choice | T-08 | GAP-04 | R-2 | new |
| No handler growth | T-22 | GAP-06/13 | R-4 | new |
| No orphan secrets | T-30 | GAP-08 | R-5 | new |
| Endpoint uniqueness | T-09/T-10 | GAP-10 | R-6 | new |
| Tor forward-compat | T-17 | NEW | R-7 | new |
| No over-claiming | T-19/T-23/T-33 | GAP-05/07 | R-3, R-8 | new |

---

## 10. Definition of done

Stage 5 is done when:

1. All Wave 1 acceptance criteria have a passing automated test or a documented manual observation.
2. Lint, full test suite, build and smoke pass on this host.
3. No W-1/W-2/credential/profile-isolation invariant is weakened (reviewer checklist in §2).
4. The final report states tested capacity as 2 external sessions, and marks everything else unverified.
5. Documentation is registered and versioned; previous versions archived.
