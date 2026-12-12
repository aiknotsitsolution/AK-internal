# AK Internal — Multi-Session Privacy Change Map (Stage 4)

**Document ID:** DOC-026
**Version:** v1.0
**Date:** 2026-12-10
**Baseline:** `master` (`5629e38`), working tree already contains uncommitted Phase 4 work
**Scope:** Exact mapping of Stage 5 changes to files, functions, DB, IPC, UI, tests and rollback
**Predecessor:** DOC-025 (roadmap)

---

## 1. Pre-implementation state

- Branch `master`, HEAD `5629e38`.
- 30+ modified tracked files and untracked audit/research documents are present and must be preserved.
- No git write operations will be performed in this cycle (no commit, push, reset, clean, checkout, branch switch).
- No file deletions.
- Baseline verification before changes: ESLint exit 0, Vitest 21 files / 77 tests, Vite build exit 0, Electron smoke `ok: true`.

---

## 2. Change inventory

| ID | Roadmap item | Primary files | DB | IPC | UI | Risk |
|---|---|---|---|---|---|---|
| C-1 | R-1 rotation integrity | `sessionManager.js`, `embeddedWebContentsWorker.js`, `proxyRotationManager.js` | none | none | existing rotation notice | Low–Medium |
| C-2 | R-2 direct decision | `privacyPolicy.js`, `privacyManager.js`, `sessionManager.js`, `NewSessionPage.jsx` | none (policy JSON) | payload passthrough only | new checkbox + copy | Low |
| C-3 | R-3 audit label | `privacyPolicy.js`, `privacyManager.js` | none (`status` is free TEXT) | none | audit text only | Low |
| C-4 | R-4 handler idempotency | `permissions.js` | none | none | none | Low |
| C-5 | R-5 orphan secret | `sessionManager.js` | none | none | none | Low |
| C-6 | R-6 endpoint normalization | `shared/validation/proxy.js`, `proxyManager.js` | none | none | none | Low |
| C-7 | R-7 Tor isolation creds | `torProvider.js` | none | none | none | Low |
| C-8 | R-8 honesty flags | `permissionAudit.js`, `networkExposureAudit.js`, `privacyDiagnostics.js`, `NetworkPage.jsx` copy | none | none | wording | Low |

---

## 3. Detailed mapping

### C-1 — Rotation integrity

**`src/core/proxy-manager/proxyRotationManager.js`**

- `rotateSession(binding, options)`: skip the internal egress verification when `options.skipVerification === true`, so the caller can verify *after* applying the route to the live browser.
- Default behaviour unchanged when the option is absent.

**`src/main/browser/embeddedWebContentsWorker.js`**

- `applyProxy(proxy, policy)`: remove the implicit `this._proxyBlockedReason = null`; the caller decides when to unblock.
- Add `async closeAllConnections()` delegating to `this._embSession?.closeAllConnections?.()`.
- Add `getCapabilities()` field `liveProxyRotation: true`.

**`src/core/browser-manager/localPlaywrightWorker.js`**

- `getCapabilities()` gains `liveProxyRotation: false`.
- No `applyProxy` method is added (Playwright cannot change a persistent context's proxy after launch). The absence is intentional and documented.

**`src/core/session-manager/sessionManager.js` — `rotateSessionProxy`**

1. Resolve `session`, `worker`, `binding`, and `isLive`.
2. If `isLive` and the worker cannot apply a live route (`!worker || worker.getCapabilities?.().liveProxyRotation !== true`), return `{ rotated: false, supported: false, reason: 'Stop the session before rotating its proxy.' }` **before** calling the proxy manager, so no binding is persisted.
3. Otherwise call `proxyManager.rotateSessionProxy(sessionId, { ...options, skipVerification: isLive })`.
4. If rotated and `isLive`:
   - for non-Tor providers, `await worker.applyProxy(runtimeProxy, binding.policy)`;
   - for Tor, skip `applyProxy` (bridge Basic auth is stable; SOCKS isolation creds change downstream);
   - always `await worker.closeAllConnections?.()`;
   - `await proxyManager.verifySessionEgress(sessionId)`;
   - clear `proxyBlocked` only when the verification status is `verified`, otherwise set it with a safe reason.
5. Persist sanitized metadata and notify as today.

**Invariants:** no credential logged; `applyProxy` receives credentials only in-process; Tor path unchanged in shape.

**Tests**

- `tests/unit/sessionRotation.test.js` (new): external refusal leaves binding unchanged; embedded order apply → close → verify; unblock only on verified; failure keeps blocked.
- Existing `torAndPrivacyIsolation.test.js` must still pass.

**Rollback:** revert the four functions; no data change.

### C-2 — Explicit direct-connectivity decision

**`src/core/privacy-manager/privacyPolicy.js`**

- `DEFAULT_PRIVACY_POLICY.directConnectivityAcknowledged = false`.
- `validatePrivacyPolicy` accepts the boolean, rejects non-booleans, and defaults to the base value.
- `randomizeFingerprint` remains forced to `false`.

**`src/core/privacy-manager/privacyManager.js`**

- `getLaunchOptions` returns the field.
- `runAudit` passes the policy through unchanged.

**`src/core/session-manager/sessionManager.js` — `createSession`**

- After the record is persisted and registered, if no proxy and acknowledged, call
  `this._privacyManager?.configurePrivacy(id, { directConnectivityAcknowledged: true })`.
- No start-time check: pre-existing sessions still start (backward compatibility).

**Implementation decision (documented deviation from AC-2.1).** Session creation is **not**
hard-rejected when no acknowledgement is supplied. A hard rejection would break the normal
"create a session, then configure its proxy in Network" flow and every programmatic create
path. Instead: the UI presents the explicit checkbox, the decision is persisted when given,
and the audit reports `directDecision: 'unacknowledged'` with a warning when absent. This keeps
the change backward-compatible while making the honest state visible.

**`src/renderer/pages/NewSessionPage.jsx`**

- New state `directConnectivityAcknowledged`.
- When `!hasProxyServer`, render a checkbox: “Run this session with direct connectivity (no proxy/Tor) — I understand it is not isolated at the network layer.”
- Include the flag in the create payload only when there is no proxy.
- Reset it after successful creation.

**`src/main/ipc/index.js`** — no change: payload is passed through as a validated object.

**DB:** no migration. `privacy_profiles.policy_json` stores the new key.

**Tests**

- `tests/unit/directConnectivityDecision.test.js` (new): create without proxy + no ack → throws; with ack → succeeds and policy persists; legacy session (no policy row) starts.
- `tests/unit/privacyPolicy.test.js` (extend): boolean validation and default.

**Rollback:** revert the four files. Old code ignores the unknown key because `validatePrivacyPolicy` only copies known fields.

### C-3 — Audit label honesty

**`src/core/privacy-manager/privacyPolicy.js`**

- Add `AUDITED_PASS_WITH_LIMITATIONS: 'audited_pass_with_limitations'`.

**`src/core/privacy-manager/privacyManager.js` — `runAudit`**

```
action_required / pass_with_warnings → AUDITED_WARN
pass_with_limitations               → AUDITED_PASS_WITH_LIMITATIONS
pass                                → AUDITED_PASS
```

**DB:** none. `privacy_profiles.status` has no CHECK constraint.

**Tests**

- `tests/unit/privacyAuditStatus.test.js` (new) or extend existing privacy test: all four mappings, and persistence of the new value.

**Rollback:** revert two files; unknown statuses are only stored, never validated on read.

### C-4 — Idempotent embedded security policies

**`src/main/security/sessionPolicyRegistry.js`** (new, Electron-free)

- Holds the idempotent session-scoped registration (`applySessionScopedPolicies`,
  `disposeSessionPolicies`) keyed by a per-`Session` `WeakMap` policy signature.
- Split out so the registration logic is unit-testable without importing Electron.

**`src/main/security/permissions.js`**

- Delegates the session-scoped block to `applySessionScopedPolicies`.
- Keep per-WebContents handlers (`setWindowOpenHandler`, `will-attach-webview`, `will-navigate`, `will-redirect`) attached on every new `WebContents`; they are not session-scoped.
- Do not remove the worker's fail-closed `will-navigate` handler. The two handlers have distinct responsibilities (origin allow-list vs proxy fail-closed) and both are intentional.

**Tests**

- `tests/unit/embeddedPolicyIdempotency.test.js` (new) with a fake session/contents: 5 applications → 1 download listener, 1 header registration; policy change disposes and re-registers; permission handlers deny/clear correctly.

**Rollback:** revert `permissions.js`; previous accumulate-per-launch behaviour returns.

### C-5 — Orphan secret compensation

**`src/core/session-manager/sessionManager.js` — `createSession`**

- Wrap everything after proxy validation in a `try/catch`, including the allocation/secret
  save, profile-directory creation, repository insert and in-memory registration.
- On failure: delete the in-memory record, `deleteSecret(id)`,
  `cleanupForDeletedSession(id)` and `sessionRepository.deleteById(id)`, then rethrow the
  original error. Each rollback step is best-effort and never masks the cause.
- On success: unchanged.

**Tests**

- Extend `tests/unit/sessionManager` tests or add `tests/unit/sessionCreateCompensation.test.js`: inject a failing repository and assert `deleteSecret` and cleanup are called.

**Rollback:** revert `sessionManager.js`.

### C-6 — Endpoint normalization

**`src/shared/validation/proxy.js`**

- Add `normalizeProxyEndpoint(server)`:
  - trim, add `http://` when no scheme,
  - lowercase scheme and host,
  - drop the port when it is the scheme default (`http:80`, `https:443`),
  - keep non-default ports,
  - return the original lowercased string on parse failure.
- Do not merge different schemes: `http://host:1080` and `socks5://host:1080` are distinct endpoints by design.

**`src/core/proxy-manager/proxyManager.js`**

- `_findConflictingByServer` compares `normalizeProxyEndpoint(binding.server)` against the candidate.
- Persisted/displayed `server` is unchanged.

**Tests**

- `tests/unit/proxyEndpointNormalization.test.js` (new): scheme/host case and default-port equivalence; distinct schemes stay distinct; distinct ports stay distinct.

**Rollback:** revert two files.

### C-7 — Tor isolation credential format

**`src/core/proxy-manager/providers/torProvider.js`**

- `allocateProxy`: `socksUsername = '<torS0X>0'`, `socksPassword = crypto.randomBytes(16).toString('hex')`.
- `rotateProxy`: same shape, new random isolation string.
- Remove the unused `safeSessionSlug`.
- Bridge Basic auth stays random and independent.

**Tests**

- Extend `tests/unit/torProvider.test.js`: username magic prefix, per-session uniqueness, rotation changes the isolation string, bridge creds are not the SOCKS creds.

**Rollback:** revert `torProvider.js`; legacy isolation returns.

### C-8 — Honesty flags and copy

**`src/core/privacy-manager/checks/permissionAudit.js`**

- Add `permissionDenialEnforced: runtimeMode !== 'external'` (embedded/unknown → true; external → false).
- Add `gpcHeaderOnly: true`.
- Notes explain external sessions restrict (clear) rather than deny, and that GPC is header-only.

**`src/core/privacy-manager/checks/networkExposureAudit.js`**

- Accept `policy`; when there is no binding, return `directDecision: policy?.directConnectivityAcknowledged ? 'acknowledged' : 'unacknowledged'`.
- When unacknowledged, keep `status: 'warn'` and a note that the session runs direct without an explicit decision.
- Keep existing proxy posture logic unchanged.

**`src/core/privacy-manager/privacyDiagnostics.js`**

- Pass `policy` into the network exposure audit.
- Update the GPC fingerprint-surface note to say “header only; `navigator.globalPrivacyControl` is not overridden”.

**`src/renderer/pages/NetworkPage.jsx`**

- Privacy copy: “permissions restricted” for external sessions, “GPC header sent” instead of implying the JS property.
- No new claims of blocking or anonymity.

**Tests**

- Extend privacy audit tests: flags present and correct for `external` vs `embedded`; direct unacknowledged yields warn.

**Rollback:** revert four files; flags and copy disappear.

---

## 4. Not changed (explicit)

| Area | Why untouched |
|---|---|
| `src/main/security/csp.js` | W-1 must stay byte-identical in behaviour |
| `src/main/security/originPolicy.js` | W-2 open items remain open |
| `src/preload/index.cjs`, `ipcChannels.json` | No new channel needed |
| `src/core/storage/schema.js`, `migrations.js` | No schema change |
| `src/core/platform/secretStore.js` | Credential path unchanged |
| `src/core/proxy-manager/verification/*` | Verification semantics unchanged; only caller order changes |
| `src/core/proxy-manager/providers/manualProxyProvider.js` | Still reports rotation unsupported |
| Phase 4 test fixtures | Only additive test files |

---

## 5. Test plan summary

| File | Type | Covers |
|---|---|---|
| `tests/unit/sessionRotation.test.js` | new | C-1 |
| `tests/unit/directConnectivityDecision.test.js` | new | C-2, C-5 |
| `tests/unit/privacyAuditHonesty.test.js` | new | C-3, C-8 |
| `tests/unit/embeddedPolicyIdempotency.test.js` | new | C-4 |
| `tests/unit/proxyEndpointNormalization.test.js` | new | C-6 |
| `tests/unit/torProvider.test.js` | extend | C-7 |

All tests are Vitest, Node environment, no Electron runtime required except where a fake session object is sufficient.

---

## 6. Rollback procedure

1. Revert the files listed per change (git is not used in this cycle; keep copies or use editor history).
2. Do not delete profile directories or the SQLite file.
3. Re-run lint, tests, build, smoke.
4. If C-2 is reverted, existing databases may still contain `directConnectivityAcknowledged` inside `policy_json`; old code ignores it (verified by test).
5. If C-3 is reverted, rows with `audited_pass_with_limitations` remain; the UI must tolerate unknown status strings (no renderer mapping exists today).

---

## 7. Verification checklist before editing

- [x] Baseline lint/test/build/smoke recorded.
- [x] No schema migration required.
- [x] No new IPC channel required.
- [x] No credential path change.
- [x] W-1/W-2 files untouched.
- [x] Tor and Manual providers keep their contracts.
- [x] All new tests are additive.

---

## 8. Traceability

| Change | Roadmap | Gap | Threat | Acceptance criteria |
|---|---|---|---|---|
| C-1 | R-1 | GAP-01/02, T-12 | T-11/T-12 | AC-1.1 … AC-1.5 |
| C-2 | R-2 | GAP-04 | T-08 | AC-2.1 … AC-2.5 |
| C-3 | R-3 | GAP-07 | T-33 | AC-3.1 … AC-3.3 |
| C-4 | R-4 | GAP-06/13 | T-22 | AC-4.1 … AC-4.4 |
| C-5 | R-5 | GAP-08 | T-30 | AC-5.1 … AC-5.3 |
| C-6 | R-6 | GAP-10 | T-09/T-10 | AC-6.1 … AC-6.4 |
| C-7 | R-7 | NEW | T-17 | AC-7.1 … AC-7.4 |
| C-8 | R-8 | GAP-05, GAP-07 | T-19/T-23 | AC-8.1 … AC-8.3 |
