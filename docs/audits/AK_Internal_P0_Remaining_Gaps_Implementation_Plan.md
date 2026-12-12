# AK Internal — P0 Remaining Gaps Implementation Plan

**Document ID:** not registered in this pass (register untouched; next free register ID is DOC-028)
**Version:** v1.0
**Date:** 2026-12-11
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, all uncommitted work preserved
**Source changes:** none. This plan is the only file created.
**Reference:** `docs/audits/AK_Internal_Master_Remaining_Work_Audit.md` §8 (P0 list)

---

## 1. Summary and evidence standard

All five P0 items are real and still open. One of them (headless WebRTC) now has a measured
answer: the headless **shell** ignores `--webrtc-ip-handling-policy`, while the **new headless
mode of the full Chromium build** (`channel: 'chromium'`) honours it (0 STUN requests,
0 candidates in a controlled local probe).

Labels used below:

- **Runtime-verified** — executed on this host.
- **Code-verified** — read in the current source, no runtime experiment.
- **Binary-verified** — a string/behaviour confirmed in the bundled Chromium 156 binary.
- **Unverified** — no evidence; must not be treated as working.

No source code, document, spreadsheet, register or tracker was modified. The only execution
performed for this audit was a local WebRTC probe (no external network, no browser data).

---

## 2. Current status of the 5 P0 items

| # | Item | Current status | Evidence |
|---|---|---|---|
| 1 | Headless WebRTC | **Root cause found, fix not implemented** | Headless shell ignores the switch; new headless honours it (runtime-verified) |
| 2 | Direct connection warning | **Advisory only** | UI hint + audit field; start is not blocked or confirmed (code-verified) |
| 3 | External permissions | **Engine limitation, honestly reported** | `clearPermissions()` only; audit flag false (code-verified); `deny-permission-prompts` string exists in the binary (binary-verified), effect unverified |
| 4 | Profile retention | **Metadata-only deletion, disclosed** | `deleteSession()` keeps profile dirs; UI says "Profile stays on disk." (code-verified) |
| 5 | Egress verification | **Partially incorrect** | `verifiedCount` counts stale IPs; memory fallback keeps old IP on failure (code-verified) |

---

## 3. Item 1 — Headless WebRTC

### 3.1 Exact files and functions

- `src/core/browser-manager/localPlaywrightWorker.js` → `launch()`: builds `args`, sets
  `launchOptions.headless`, and `launchOptions` is passed to
  `chromium.launchPersistentContext()`.
- `src/core/session-manager/sessionManager.js` → `startSession()` (headless option),
  constructor `_defaultHeadless`.
- `src/renderer/pages/SettingsPage.jsx` → "Launch sessions headless by default".
- `src/shared/validation/settings.js` → `defaultHeadless`.
- `tests/integration/webrtcPolicy.test.js` → currently headed only.

### 3.2 Root cause

Playwright uses the separate **chromium headless shell** when `headless: true` and no
`channel` is specified. The shell does not implement the `--webrtc-ip-handling-policy`
switch. Measured in the controlled probe:

| Mode | Policy | STUN requests | Candidates |
|---|---|---|---|
| Headed | `disable_non_proxied_udp` | 0 | 0 |
| Headless shell | `disable_non_proxied_udp` | 1 | mDNS host + **srflx 10.10.10.1** |
| Headless shell | control | 1 | mDNS host + srflx |
| New headless (`channel: 'chromium'`) | `disable_non_proxied_udp` | **0** | **0** |
| New headless (`channel: 'chromium'`) | control | 1 | mDNS host + srflx |

The switch is present in `chrome.dll` (`webrtc-ip-handling-policy`, 1 occurrence), so the
difference is the headless binary, not the argument.

### 3.3 Is full Chromium headless reliable?

- Playwright documents `channel: 'chromium'` as the official opt-in to the new headless mode
  of the real browser ("more authentic, reliable, and offers more features").
- The probe shows the policy is honoured there, with a working control.
- Trade-offs: new headless is heavier than the shell (closer to headed), and the full
  Chromium binary must be installed/packaged. It already is on this host (`chromium-1255`).
- `channel` and `executablePath` are alternative binary selectors; the fix must not set
  `channel` when an explicit `executablePath` is supplied.

### 3.4 Minimal recommended fix

In `LocalPlaywrightWorker.launch()`:

```js
if (headless && this._webRtcPolicy !== 'default' && !executablePath) {
  launchOptions.channel = 'chromium'; // full-browser new headless honours the WebRTC switch
}
```

Keep the existing `--webrtc-ip-handling-policy` argument. No change for headed mode, no
change for the default policy.

### 3.5 Required tests and acceptance criteria

- **Integration (runtime)**: headless restricted session against local STUN → 0 STUN
  requests, 0 candidates; headless control → >0 requests and candidates.
- **Unit**: when `headless` is true and policy is restricted, `channel === 'chromium'` is
  passed; when `executablePath` is set, no channel is passed; headed mode is unchanged.
- **Acceptance**: the existing headed test still passes, and the headless restricted probe
  matches the headed result.
- **Manual**: verify a real headless session still navigates and gathers pages normally.

### 3.6 Risks

- New headless behaviour differs from the shell (rendering, resource use, timing). Needs a
  regression run of the two-session lifecycle test.
- The full Chromium binary must be present in packaged builds (Playwright install with
  `--no-shell` or both binaries).
- If `channel: 'chromium'` is unsupported by a future Playwright, launch fails; a fallback to
  the shell must not silently drop the policy. Prefer a clear error or a documented warning.

---

## 4. Item 2 — Direct connection warning

### 4.1 Exact files and functions

- `src/core/session-manager/sessionManager.js` → `_prepareLaunch()` (no proxy branch),
  `startSession()`, `startEmbeddedSession()`, `createSession()`.
- `src/main/ipc/index.js` → `SESSIONS_START`, `EMBEDDED_OPEN` handlers.
- `src/preload/index.cjs` → `startSession`, `openEmbedded`.
- `src/renderer/hooks/useSessions.js`, `useEmbeddedBrowser.js`.
- `src/renderer/pages/SessionsPage.jsx`, `NewSessionPage.jsx`, `NetworkPage.jsx`.
- `src/core/privacy-manager/checks/networkExposureAudit.js` → `directDecision`.
- `src/core/privacy-manager/privacyManager.js` → `configurePrivacy`, `getProfile`.

### 4.2 Current behaviour

- A session with no proxy/Tor binding launches **direct** with no confirmation. The only
  signals are a hint on the New Session form and `directDecision: 'unacknowledged'` if the
  operator manually runs an audit.
- `createSession()` persists `directConnectivityAcknowledged` only when the checkbox was
  ticked; it never blocks creation (an earlier documented deviation from the original AC).
- `NetworkPage` shows a "Direct permitted" tag for bindings that permit direct traffic, but
  nothing on the start action itself.

### 4.3 Minimal recommended fix (needs approval)

1. In `startSession()` / `startEmbeddedSession()`, when there is no proxy binding and no
   `session.proxy`, read the privacy policy. If `directConnectivityAcknowledged !== true`,
   require an explicit `confirmDirect: true` argument; otherwise throw an actionable error.
2. On confirmation, persist the acknowledgement (`privacyManager.configurePrivacy`) so the
   decision is durable and auditable, then launch.
3. IPC: accept an options object/boolean on `sessions:start` and `embedded:open`, validated as
   a boolean. No new channel.
4. UI: a confirmation dialog on the start action when the session has no route; the New
   Session checkbox can pre-set it.

Alternative if the owner rejects blocking: a persistent red banner on every running direct
session and a warning in the Running Sessions card. It is cheaper but easier to ignore.

### 4.4 Required tests and acceptance criteria

- Start direct without acknowledgement/confirmation → rejected with a message naming the
  choice.
- Start direct with `confirmDirect` → runs and persists the acknowledgement.
- Start proxied → unaffected; no acknowledgement required.
- Embedded direct start follows the same rule.
- Legacy direct sessions require one confirmation, not a migration.
- Audit still reports `acknowledged` / `unacknowledged` correctly.

### 4.5 Risks

- Automation or batch start could break if it does not pass the confirmation. Batch UI must
  surface the same dialog once per batch.
- Persistent acknowledgement means a later direct start is silent again. Decide whether the
  acknowledgement is per start or durable (recommended: durable, with a visible banner).

---

## 5. Item 3 — External browser permissions

### 5.1 Exact files and functions

- `src/core/browser-manager/localPlaywrightWorker.js` → `launch()`:
  `context.clearPermissions()`.
- `src/main/security/permissions.js` → `applyEmbeddedSecurityPolicies()` (embedded deny).
- `src/core/privacy-manager/checks/permissionAudit.js` → `permissionDenialEnforced`.
- `src/renderer/pages/NetworkPage.jsx` → permission checkbox copy.
- `src/main/security/sessionPolicyRegistry.js` → embedded session handlers.

### 5.2 What can and cannot be denied

- **Embedded engine:** full denial via `setPermissionRequestHandler(callback(false))` and
  `setPermissionCheckHandler(() => false)`. Runtime path exists and is code-verified; the
  real Electron path has no automated E2E.
- **External Playwright engine:** Playwright 1.65 exposes `grantPermissions()` and
  `clearPermissions()`; there is no documented deny API. `clearPermissions()` only removes
  overrides; it does not block a site from prompting.
- **Chromium switch candidate:** the bundled `chrome.dll` contains the string
  `deny-permission-prompts` (1 occurrence). This is a real candidate but its effect in this
  Chromium build is **unverified**. It must be runtime-tested (e.g. a page calling
  `Notification.requestPermission()` / `getUserMedia`) before any claim.
- Other switches (`disable-notifications`, `use-fake-ui-for-media-stream`) exist but either
  only affect specific APIs or fake the UI; they are not a general denial mechanism.

### 5.3 Minimal recommended fix

- Keep the honest audit/UI wording (already done): never say "blocked" for the external engine.
- Optionally add an engine-specific note to the session card, sourced from
  `permissionDenialEnforced`.
- Do **not** claim denial from `--deny-permission-prompts` until a runtime test proves it.
  If the test passes, add the switch to the external launch args behind the existing
  `blockPermissions` policy; if it fails, document the limitation and stop.
- Do not fake permission results in the audit.

### 5.4 Required tests and acceptance criteria

- Unit: audit flag is false for external, true for embedded, and the UI text contains no
  "blocked" claim for external.
- Runtime (if the switch candidate is pursued): a controlled local page requests a
  permission; with the switch the browser auto-denies, without it the prompt/allow path is
  observable. Record actual results.
- Acceptance: no audit or UI statement exceeds what was measured.

### 5.5 Risks

- Over-broad denial may break legitimate sites (notifications, clipboard, camera) in external
  sessions.
- The switch may behave differently in headless vs headed.
- Chromium may remove it.

---

## 6. Item 4 — Profile retention

### 6.1 Exact files and functions

- `src/core/session-manager/sessionManager.js` → `deleteSession()`,
  `_resolveProfileDir()`, `_resolveEmbeddedProfileDir()`.
- `src/core/session-manager/profileLock.js` → `acquire()`, `release()`.
- `src/main/app/paths.js` → `profilesDir()`, `embeddedProfilesDir()`, `backupsDir()`.
- `src/preload/index.cjs` → `deleteSession` comment.
- `src/renderer/pages/SessionsPage.jsx` → delete confirmation ("Profile stays on disk.")
  and success message.
- `tests/unit/sessionManager.test.js`, `tests/integration/storageLifecycle.test.js`.

### 6.2 Current behaviour

- `deleteSession()` removes the SQLite row, the secret, the proxy allocation and the privacy
  profile, but **never** the browser profile directory. It returns `profilePreserved: true`.
- The UI already discloses this before and after deletion.
- The profile directory contains cookies, storage and cache for the account, so retaining it
  is both a privacy exposure and a recovery asset.

### 6.3 Metadata-only vs permanent deletion

| Aspect | Metadata-only (current) | Permanent profile deletion |
|---|---|---|
| Account data removed | No (browser data stays) | Yes (directory removed) |
| Recovery after accidental delete | Yes (profile can be re-attached?) — no UI exists | No unless archived |
| Accidental data loss risk | None | High if unconfirmed |
| Privacy risk on shared/end-of-life machine | High | Low |
| Complexity | None | Confirmation, archive/backup, path safety, running-process guard |

**Important:** filesystem deletion on SSDs is not cryptographic erasure; the only honest
claim is "the directory was removed", not "the data is unrecoverable".

### 6.4 Minimal recommended fix (needs owner decision)

1. Keep metadata-only as the default delete.
2. Add an explicit separate action "Delete browser data" (or a second checkbox in the delete
   dialog) that:
   - requires the session to be stopped and the lock released;
   - resolves only the exact `profiles/<basename>` and `embedded-profiles/<basename>` paths;
   - optionally copies to `backups/` first (recommended default) or requires a typed
     confirmation when skipping the backup;
   - removes the directory recursively and reports what was removed;
   - never touches unrelated directories.
3. Do not purge automatically on metadata delete.
4. Update the success message to reflect what actually happened.

### 6.5 Required tests and acceptance criteria

- Deleting metadata alone leaves both profile directories intact.
- Purging removes only the target session's directories and leaves other sessions intact.
- Purge is refused while the session is active or the lock exists.
- Path traversal inputs (`../x`, absolute paths) cannot escape the profiles roots.
- Archive-first mode produces a backup before removal.
- Acceptance: UI text matches the action exactly.

### 6.6 Risks and rollback

- Destructive: a bug could delete another session's profile. Mitigate with exact-path
  resolution, a per-session lock check and tests.
- Rollback: remove the purge IPC/UI; retained metadata delete is unchanged. Data deleted by
  the purge cannot be rolled back unless archived first.

---

## 7. Item 5 — Egress verification

### 7.1 Exact files and functions

- `src/core/proxy-manager/proxyManager.js` → `compareSessionEgress()` (lines 100-146),
  `_updateVerificationState()` (686-701).
- `src/core/storage/repositories/proxyRepository.js` → `updateVerification()`.
- `src/core/proxy-manager/verification/egressVerifier.js` → `verify()`.
- `src/core/privacy-manager/checks/networkExposureAudit.js` → uses `binding.status` and
  `binding.lastVerifiedIp`.
- `src/main/proxy/proxyIpcHandlers.js` → `proxy:compareEgress`.
- `tests/unit/proxyManager.test.js`, `tests/integration/proxyNetworkIsolation.test.js`.

### 7.2 Root cause

1. `compareSessionEgress()` builds IP groups only for `status === verified` (correct), but
   `verifiedCount` is computed as `sessions.filter((s) => s.observedIp).length`, where
   `observedIp` is copied from `lastVerifiedIp` regardless of status. A stale or unavailable
   binding therefore inflates the count.
2. `separationVerified = verifiedCount >= 2 && sharedIpGroups.length === 0`. With one real
   verified session and one stale session, this can report `true`.
3. `_updateVerificationState()` in memory-fallback mode writes
   `lastVerifiedIp = snapshot.observedIp ?? b.lastVerifiedIp`, so a failed verification keeps
   the previous IP in memory. The SQLite path (`updateVerification`) writes
   `last_verified_ip = snapshot.observedIp || null`, i.e. clears it. The two storage modes
   disagree.

### 7.3 Minimal recommended fix

1. In `compareSessionEgress()`:
   - `verifiedCount = sessions.filter((s) => s.status === PROXY_STATUS.VERIFIED && s.observedIp).length`.
   - Add `staleObservedIp` / `unverifiedWithObservedIp` per session and in the summary.
   - Keep `isUniqueObservedIp` requiring verified.
2. In `_updateVerificationState()` memory path: set `b.lastVerifiedIp = snapshot.observedIp || null`
   (match SQLite), and update `lastVerifiedAt` only when an IP was actually observed.
3. Optionally expose `separationVerified` only when every binding is verified:
   `bindings.length >= 2 && sessions.every((s) => s.status === VERIFIED) && sharedIpGroups.length === 0`.
   This is stricter and avoids a mixed-state "verified" claim; decide whether mixed states
   should be "unverified" instead of "separated".

### 7.4 Required tests and acceptance criteria

- Two bindings, one `verified` with IP X and one `proxy_unavailable` with stale IP X →
  `sharedIpGroups` excludes the stale one, `separationVerified` is false, `verifiedCount` is 1.
- Two verified bindings with distinct IPs → `separationVerified` true.
- Two verified bindings with the same IP → shared group, false.
- Failed verification in memory mode clears `lastVerifiedIp`; SQLite mode already does.
- Acceptance: a stale IP can never make `separationVerified` true.

### 7.5 Risks

- Clearing `lastVerifiedIp` on failure loses the last-known value for display. If the UI needs
  history, keep a separate `lastObservedIpHistory` field rather than reusing the verified
  field.
- Stricter `separationVerified` may show "unverified" more often (intended).

---

## 8. Implementation order and dependencies

| Order | Item | Depends on | Why this order |
|---|---|---|---|
| 1 | Egress verification (§7) | none | Smallest, pure logic, no UI/engine risk |
| 2 | Headless WebRTC (§3) | none | Measured fix; needs a regression run |
| 3 | Direct connection warning (§4) | UI/IPC decision | Touches start flow and batch UI |
| 4 | External permissions (§5) | Runtime switch test | Must not claim before measuring |
| 5 | Profile retention (§6) | Owner decision | Destructive; needs confirmation/backup design |

Each item is independently revertible. None of the five items requires a schema migration:
the direct decision reuses `privacy_profiles.policy_json`, and profile purge is
filesystem/IPC only (the session row is already gone).

---

## 9. Risks and rollback approach

| Item | Risk | Rollback |
|---|---|---|
| Egress | Stricter reporting changes UI counts | Revert `proxyManager.js`; no data change |
| Headless | New headless behaviour/performance | Revert the `channel` line; shell returns |
| Direct | Blocks previously silent starts | Revert IPC/UI; persisted key is ignored by old code |
| Permissions | Over-denial breaks sites | Revert the switch; audit wording stays honest |
| Profile retention | Data loss | Revert purge IPC/UI; archives remain |

General rollback: no Git operations are used; revert the listed files from editor history or a
copy, re-run lint/tests/build/smoke. No database downgrade is needed.

---

## 10. Items requiring explicit decision or approval

1. **Headless:** approve `channel: 'chromium'` for headless + non-default WebRTC policy
   (accepting the new-headless behaviour change), or choose to document headless as
   unprotected.
2. **Direct connection:** block until confirmed vs persistent warning only; per-start vs
   durable acknowledgement.
3. **Permissions:** whether to invest in a runtime test of `--deny-permission-prompts` and,
   if it works, enable it when `blockPermissions` is on.
4. **Profile retention:** whether to add a purge action at all, and whether archive-before-
   purge is mandatory.
5. **Egress:** whether `separationVerified` should require every binding to be verified
   (stricter) or only two.
6. Any capacity default change is **out of scope** here (it belongs to the P1 benchmark item).

---

## 11. Readiness

The five items are fixable with small, file-scoped changes and no architectural rewrite.
Items 1 and 5 can be implemented and tested immediately. Items 2 and 4 need product
decisions. Item 3 needs one runtime experiment before any claim.

No implementation will begin until approval.
