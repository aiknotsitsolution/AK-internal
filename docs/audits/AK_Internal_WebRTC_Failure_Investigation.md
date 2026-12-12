# AK Internal — WebRTC Privacy Failure Investigation

**Document ID:** not registered in this pass (register untouched; next free register ID is DOC-028)
**Version:** v1.0
**Date:** 2026-12-10
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, uncommitted work preserved
**Reference:** `docs/audits/AK_Internal_Manual_Proxy_Network_Verification_Report.md` (N06)
**Status:** Investigation and proposal only. **No source code was modified. Implementation waits for explicit approval.**

---

## 1. Summary

The N06 failure is explained by a **wrong command-line switch name**, not by a Chromium bug
or a limitation of the policy:

- AK Internal passes `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`
  (`src/core/browser-manager/localPlaywrightWorker.js`, `launch()`).
- **`force-webrtc-ip-handling-policy` is not a Chromium switch.** The bundled Chromium binary
  contains `webrtc-ip-handling-policy` but zero occurrences of
  `force-webrtc-ip-handling-policy`. Chromium silently ignores unknown switches.
- Passing the real switch `--webrtc-ip-handling-policy=disable_non_proxied_udp` produced
  **zero STUN requests and zero ICE candidates**, while the current flag and the no-flag
  control both produced a UDP `srflx` candidate carrying the LAN address.
- The **embedded engine is not affected**: `webContents.setWebRTCIPHandlingPolicy()`
  (`src/main/browser/embeddedWebContentsWorker.js`) suppressed all candidates and all STUN
  traffic in a real Electron 45.6.2 / Chromium 156 probe.

The minimal fix is a one-line argument change in the external worker plus honest audit
wording. No fingerprint spoofing or anti-detection behaviour is involved.

---

## 2. Root cause

`LocalPlaywrightWorker.launch()` builds:

```js
const args = ['--no-first-run', '--no-default-browser-check'];
if (this._webRtcPolicy !== 'default') {
  args.push(`--force-webrtc-ip-handling-policy=${this._webRtcPolicy}`);
}
```

The intended Chromium switch is `--webrtc-ip-handling-policy=<value>`. The
`force-` variant does not exist in Chromium, and unknown switches are accepted silently.
Therefore the policy was **never applied** in the external engine, which explains why the
restricted session and the control produced identical candidates.

This also explains why `webrtcAudit.js` could not catch it: for the external engine
`activePolicy` is the requested policy string (there is no read-back), and
`runtimeVerified` is `Boolean(runtimeHealth?.running)` — it means "the browser is running",
not "the policy was enforced".

---

## 3. Evidence

### 3.1 Code inspected

| File | Relevant code |
|---|---|
| `src/core/browser-manager/localPlaywrightWorker.js` | `launch()` lines ~104-107: the `--force-webrtc-ip-handling-policy` argument |
| `src/main/browser/embeddedWebContentsWorker.js` | `launch()` lines ~230-239: `setWebRTCIPHandlingPolicy`, read back via `getWebRTCIPHandlingPolicy` |
| `src/core/privacy-manager/checks/webrtcAudit.js` | `activePolicy` from runtime health, `runtimeVerified: Boolean(runtimeHealth?.running)` |
| `src/core/privacy-manager/privacyDiagnostics.js` | Fingerprint surface says WebRTC is `mitigated_by_policy` |
| `src/core/proxy-manager/verification/leakTestRunner.js` | `webrtcCheck` is policy-string based; no ICE probe |
| `src/core/privacy-manager/privacyPolicy.js` | Allowed policies: `disable_non_proxied_udp`, `default_public_interface_only`, `default` |

Existing WebRTC tests: none exercise ICE. `tests/unit/privacyManager.test.js` only asserts the
audit status for the configured policy string.

### 3.2 Binary string scan (bundled Chromium 156, Playwright build 1255)

Scanned `chrome.dll` in
`C:\Users\91626\AppData\Local\ms-playwright\chromium-1255\chrome-win64`:

| Needle | Occurrences |
|---|---|
| `webrtc-ip-handling-policy` | **1** |
| `force-webrtc-ip-handling-policy` | **0** |
| `ip_handling_policy` | **1** |
| `disable_non_proxied_udp` | **3** |

A switch that is not in the binary cannot be honoured. This is the direct proof that the
current flag is a no-op.

### 3.2 External engine probe (Playwright Chromium, headed, local page + local STUN)

STUN server bound to the LAN interface. Each variant used a fresh profile with a local HTTP
proxy configured (`bypass: 127.0.0.1` so the local page loads).

| Variant | Launch args | STUN requests | ICE candidates |
|---|---|---|---|
| control | none | 1 | host (.local), **srflx 10.10.10.1**, host (.local) |
| current flag | `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` | 1 | host (.local), **srflx 10.10.10.1**, host (.local) |
| **real switch** | `--webrtc-ip-handling-policy=disable_non_proxied_udp` | **0** | **none** |
| real switch, no proxy | `--webrtc-ip-handling-policy=disable_non_proxied_udp` | **0** | **none** |

The control and the current flag are indistinguishable. The real switch changes the
behaviour completely.

### 3.3 Embedded engine probe (Electron 45.6.2, Chromium 156)

A minimal temporary Electron app loaded a local page, applied a dead loopback proxy, then
called `webContents.setWebRTCIPHandlingPolicy(policy)` before creating the peer connection.

| Policy | API present | STUN requests | ICE candidates |
|---|---|---|---|
| `disable_non_proxied_udp` | yes | **0** | **none** |
| `default` (control) | yes | 1 | host UDP + TCP for `10.10.10.1`, `10.10.20.1`, `10.10.30.1`, `10.10.40.1`, `192.168.1.23`, two IPv6 addresses |

The embedded mechanism works. The control also shows what an unrestricted embedded session
exposes: every interface address, including IPv6 (and without mDNS obfuscation in this
Electron build).

### 3.4 Reproducibility

- The failure was observed twice independently: the manual-proxy network verification run
  (N06) and this probe's control/current-flag variants.
- The real-switch result is one run with a positive control in the same run (control sent
  STUN and produced srflx; real switch sent nothing).
- The embedded result is one run with a positive control in the same run.
- The probe harnesses are deterministic local scripts (temp directory), no external network
  dependency.

---

## 4. Answers to the Stage 1 questions

| # | Question | Answer | Basis |
|---|---|---|---|
| 1 | Is the flag supported by the bundled Chromium? | **No.** `force-webrtc-ip-handling-policy` is absent from the binary. The real switch is present. | Binary scan |
| 2 | Is the flag applied before startup? | **Yes**, it is in the process command line, but it is not a recognized switch. | Process command line (previous run) + binary scan |
| 3 | Does another configuration override it? | **No override found.** The behaviour changes when the real switch is added, so nothing suppresses that switch. | Probe comparison |
| 4 | Is the observed candidate genuine evidence of non-proxied UDP? | **Yes.** `srflx` requires a STUN round trip; the STUN server received the UDP request from the LAN address. | STUN request counter + candidate |
| 5 | Does the harness classify candidates correctly? | **Yes.** It reads the engine's own `candidate.type`; `.local` host names are treated as mDNS pseudonyms, not addresses. No relay candidate exists without TURN. | Probe code |
| 6 | Do STUN, topology or proxy affect the result? | The proxy does not stop WebRTC UDP (that is the failure). Topology decides what the `srflx` reveals: a LAN STUN returns the LAN address, a public STUN would return the public IP. The real switch works with and without a proxy. | Probe variants |
| 7 | Does the same behaviour occur in Embedded? | **No.** The Electron API suppressed all candidates and STUN traffic. | Embedded probe |

---

## 5. Supported configuration options

| Option | Engine | Supported here? | Notes |
|---|---|---|---|
| `--webrtc-ip-handling-policy=<policy>` | External Chromium | **Yes, measured** | The correct command-line switch |
| `webContents.setWebRTCIPHandlingPolicy(policy)` | Embedded Electron | **Yes, measured** | Already used by the embedded worker |
| Profile preference `webrtc.ip_handling_policy` | External Chromium | **Untested here** | Reported elsewhere as a workaround if the switch is removed; not needed while the switch works |
| Enterprise policy `WebRtcIPHandling` | Chromium | Supported by Chromium | **Rejected**: requires registry/system policy changes, which are forbidden |
| OS firewall UDP block | Any | Technically possible | **Rejected**: system-level change, and it would affect other applications |
| `--force-webrtc-ip-handling-policy` | External Chromium | **No** | Not a Chromium switch; silently ignored |

---

## 6. Recommended minimal fix (not implemented)

1. **External engine** (`src/core/browser-manager/localPlaywrightWorker.js`, `launch()`):
   replace
   ```js
   args.push(`--force-webrtc-ip-handling-policy=${this._webRtcPolicy}`);
   ```
   with
   ```js
   args.push(`--webrtc-ip-handling-policy=${this._webRtcPolicy}`);
   ```
   Keep the `!== 'default'` condition. This preserves the user's policy choice
   (`disable_non_proxied_udp`, `default_public_interface_only`).
2. **Embedded engine**: no change. `setWebRTCIPHandlingPolicy` is verified effective.
3. **Honest reporting** (`webrtcAudit.js`, `privacyDiagnostics.js`, `leakTestRunner.js`):
   - Do not label WebRTC `mitigated_by_policy` for the external engine without ICE evidence.
   - Replace `runtimeVerified: Boolean(runtimeHealth?.running)` with something that states
     what was verified (`policyRequested`, `policyReadBack` for embedded, `iceTested: false`).
   - Note that the policy blocks non-proxied UDP rather than routing WebRTC through the proxy.
4. **Optional**: only send the switch when a proxy is configured, as some practitioners
   recommend. This is a product decision; it changes behaviour for direct sessions.

No fingerprint spoofing, no anti-detection, no synthetic identity work is proposed.

---

## 7. Regression risks

- Sites that depend on WebRTC (calls, screen sharing, peer-to-peer) will lose connectivity in
  sessions using `disable_non_proxied_udp`. That is the intended privacy trade-off and the
  operator can choose a less restrictive policy.
- `default_public_interface_only` has not been probed; its switch mapping must be tested if
  the fix is implemented.
- A future Chromium upgrade could remove the switch (secondary sources report removals in
  some builds). An automated probe or a binary-string check should guard against silent
  regression.
- Existing tests may assert launch arguments; they must be updated with the new flag.
- The audit wording change may surface previously hidden warnings in the UI (intended).

---

## 8. Required tests before closing the fix

1. **Unit**: external launch args contain `--webrtc-ip-handling-policy=disable_non_proxied_udp`
   and do **not** contain `--force-webrtc-ip-handling-policy`.
2. **Unit**: `default` policy adds no WebRTC switch; `default_public_interface_only` maps to
   the same switch value.
3. **Integration (external)**: local STUN probe with `disable_non_proxied_udp` → 0 STUN
   requests and 0 candidates; control (default) → at least one STUN request. This is the
   regression test that would have caught N06.
4. **Embedded**: keep the `setWebRTCIPHandlingPolicy` call and add a runtime check if an
   Electron E2E harness becomes available.
5. **Audit honesty**: external audit never reports WebRTC as mitigated without an ICE probe.
6. **Regression**: full Vitest suite, build and smoke.

---

## 9. Remaining limitations

- No public STUN or TURN server was used, so a real public-IP `srflx` and relay candidates
  were not observed. The LAN STUN is sufficient to prove non-proxied UDP.
- The embedded probe used a `BrowserWindow` WebContents, not a `WebContentsView`. Both expose
  the same `webContents.setWebRTCIPHandlingPolicy` API, but the exact view path is not
  separately tested.
- Only `disable_non_proxied_udp` was probed on both engines.
- The policy stops non-proxied UDP; it does not route WebRTC through the proxy, and it does
  not make the browser anonymous.
- mDNS host candidates are privacy-preserving pseudonyms in the external engine; the
  embedded control showed raw interface addresses when the policy is `default`.
- Chromium's switch behaviour can change across versions; a runtime probe is the only durable
  guard.

---

## 10. Confirmed findings versus hypotheses

**Confirmed by direct evidence:**

- The current `--force-webrtc-ip-handling-policy` is not a Chromium switch and has no effect
  (binary scan, probe).
- The real switch `--webrtc-ip-handling-policy=disable_non_proxied_udp` suppresses STUN and
  ICE candidates in the bundled external Chromium 156 (probe).
- The embedded `setWebRTCIPHandlingPolicy` API exists and suppresses all candidates and STUN
  traffic in Electron 45.6.2 (probe).
- The observed `srflx` candidate came from a real UDP STUN round trip and exposed the LAN
  address (STUN request counter, candidate).
- The audit currently overstates WebRTC verification for the external engine (code reading).

**Hypotheses, not measured here:**

- With a public STUN server, a page in a proxied external session would observe the host's
  real public IP rather than the proxy's IP via WebRTC. This follows from the confirmed
  non-proxied UDP path but was not measured (no external STUN was used).
- The profile preference `webrtc.ip_handling_policy` may work as a fallback if the switch is
  ever removed. Not tested.
- `default_public_interface_only` will behave as Chromium documents once the correct switch
  is passed. Not tested.

---

## 11. Decision requested

Approve or reject the minimal fix in §6 (one argument change plus audit wording and tests).
No source change will be made until approval.
