# AK Internal — WebRTC Privacy Fix Implementation Report

**Document ID:** not registered in this pass (register untouched; next free register ID is DOC-028)
**Version:** v1.0
**Date:** 2026-12-10
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, uncommitted work preserved
**Approval:** minimal remediation in `docs/audits/AK_Internal_WebRTC_Failure_Investigation.md`
**Source changes:** 4 source files, 3 new test files, 2 existing test files updated.

---

## 1. Summary

The approved WebRTC remediation is implemented and verified:

1. The external engine now passes the real Chromium switch
   `--webrtc-ip-handling-policy=<policy>` instead of the non-existent
   `--force-webrtc-ip-handling-policy`.
2. The embedded engine keeps `webContents.setWebRTCIPHandlingPolicy()`.
3. The WebRTC audit no longer treats "browser is running" as mitigation proof, and the
   external engine is never reported as verified without ICE/STUN evidence.
4. Regression tests cover the launch argument, a real STUN control/restricted probe, and the
   embedded policy wiring.

One additional limitation was discovered while verifying: **Playwright's headless shell
ignores the switch**. Headed sessions are protected; headless external sessions are not.
This is documented in §7 and was not silently fixed, because changing the headless engine
(`channel: 'chromium'`) is a separate behavioural decision.

---

## 2. Root cause addressed

`LocalPlaywrightWorker.launch()` passed
`--force-webrtc-ip-handling-policy=<policy>`. The bundled Chromium 156 binary contains
`webrtc-ip-handling-policy` but not `force-webrtc-ip-handling-policy`, so Chromium silently
ignored the policy. The restricted session and the unrestricted control produced identical
UDP `srflx` candidates.

---

## 3. Exact files changed

| File | Change |
|---|---|
| `src/core/browser-manager/localPlaywrightWorker.js` | `launch()` pushes `--webrtc-ip-handling-policy=${this._webRtcPolicy}`; comment records why the force variant was removed. Condition `!== 'default'` preserved. |
| `src/core/privacy-manager/checks/webrtcAudit.js` | Honest audit model: `policyReadBack`, `mitigationStatus` (`verified` / `unverified` / `failed`), `verificationBasis`, `iceTested: false`, `externalMitigationVerified: false`, `runtimeRunning`. External restricted policy is `unverified`; embedded read-back is `verified` (policy, not ICE); unrestricted is `failed`. |
| `src/core/privacy-manager/privacyDiagnostics.js` | WebRTC fingerprint surface changed from `mitigated_by_policy` to `policy_configured_not_ice_tested` with an explicit note. |
| `src/core/proxy-manager/verification/leakTestRunner.js` | `webrtcCheck` now includes `iceTested: false` and status `policy_requested_not_ice_tested`; wording no longer claims candidate suppression. |
| `tests/unit/webrtcPolicy.test.js` | **New** (5 tests): launch argument correctness, partial-policy mapping, no switch for default, external audit unverified, embedded read-back verified, failed/mismatch cases. |
| `tests/unit/embeddedWebRtcPolicy.test.js` | **New** (2 tests): mocked Electron verifies the embedded worker calls `setWebRTCIPHandlingPolicy` and reports the read-back for restricted and default. |
| `tests/integration/webrtcPolicy.test.js` | **New** (1 test): real bundled Chromium, local STUN; restricted policy → 0 STUN requests / 0 candidates, control → >0 of each. |
| `tests/unit/proxyManager.test.js` | Updated the leak-test assertion to the honest WebRTC status. |
| `tests/integration/torAndPrivacyIsolation.test.js` | Updated two expectations: an external session's privacy audit is now `pass_with_warnings`, not `pass_with_limitations`. |
| `docs/audits/AK_Internal_WebRTC_Fix_Implementation_Report.md` | This report. |

No change to proxy routing, DNS, Tor, session isolation, CSP, IPC, lifecycle, profile locking,
schema or dependencies.

---

## 4. Tests and results

| Suite | Command | Result |
|---|---|---|
| Focused unit | `vitest run tests/unit/webrtcPolicy.test.js tests/unit/embeddedWebRtcPolicy.test.js tests/unit/privacyManager.test.js tests/unit/proxyManager.test.js tests/unit/privacyAuditHonesty.test.js` | pass (20 tests) |
| Focused integration | `vitest run tests/integration/webrtcPolicy.test.js` | pass (1 test, real Chromium) |
| Full suite | `vitest run` | **32 files / 124 tests passed** (was 29 / 116; +3 files, +8 tests) |
| ESLint | `eslint .` | exit 0, no findings |
| Build | `vite build` | success, 51 modules, exit 0 |
| Smoke | `electron . --smoke-test` | exit 0, `ok: true`, `nodeExposed: false`, `requireExposed: false` |

---

## 5. External engine verification (actual bundled Chromium 156)

Local page + local STUN server; each variant used a fresh profile with a local HTTP proxy
configured where noted. STUN requests counted at the server.

| Variant | STUN requests | Candidates |
|---|---|---|
| Control, no policy | 1 | mDNS host, **srflx 10.10.10.1**, mDNS host |
| Old `--force-webrtc-ip-handling-policy=...` | 1 | mDNS host, **srflx 10.10.10.1**, mDNS host |
| `--webrtc-ip-handling-policy=disable_non_proxied_udp` (headed) | **0** | **none** |
| Same, no proxy (headed) | **0** | **none** |
| Same (headless shell) | 1 | mDNS host, **srflx 10.10.10.1**, mDNS host |
| Control (headless shell) | 1 | mDNS host, **srflx 10.10.10.1**, mDNS host |

The policy was actually applied in headed mode: the switch is present in the binary and the
observable behaviour changes from 1 STUN request to 0. It is **not** applied by the headless
shell, which produces the same result as the control.

---

## 6. Embedded engine verification (Electron 45.6.2, Chromium 156)

Real Electron app probe; local page loaded first, then the WebContents API applied, then a
peer connection created against a local STUN server.

| Policy | API present | STUN requests | Candidates |
|---|---|---|---|
| `disable_non_proxied_udp` | yes | **0** | **none** |
| `default` (control) | yes | 1 | host UDP + TCP for all IPv4 and IPv6 interface addresses |

The embedded engine independently confirms the API is effective. The automated regression
test for this path uses a mocked Electron module (wiring only); the engine-level result above
is a manual probe, not part of `vitest`.

---

## 7. Remaining limitations

1. **Headless external sessions are still unprotected.** Playwright's headless shell ignores
   `--webrtc-ip-handling-policy`. The app supports a headless setting. Options: force the full
   Chromium new-headless mode (`channel: 'chromium'`), document headless as unprotected, or
   disable headless when the WebRTC policy is enforced. **This needs a separate decision and
   was not changed.**
2. **No public STUN or TURN test.** The observed `srflx` address is a LAN/loopback address;
   relay candidates were not tested. With a public STUN server a page would see the host's
   public IP, but that was not measured.
3. **Embedded regression is mocked.** The real embedded verification is a manual Electron
   probe; this project has no automated Electron E2E harness.
4. Only `disable_non_proxied_udp` was probed; `default_public_interface_only` is untested
   beyond the argument mapping.
5. The policy **blocks non-proxied UDP**; it does not route WebRTC through the proxy. WebRTC
   sites may stop working, which is the intended trade-off and can be changed per session.
6. Chromium may change switch behaviour in a future upgrade; the headed integration test is
   the guard.
7. The audit still cannot prove candidate suppression because it runs no ICE probe; it now
   says so instead of over-claiming.

---

## 8. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository is still on `master` at `5629e38`, and all pre-existing uncommitted work is
preserved. `git status` lists only the additive changes above plus the pre-existing tree.

---

## 9. Stop point

Implementation and verification are complete. Per the approval, no next milestone is started
and no further change is made without explicit approval.
