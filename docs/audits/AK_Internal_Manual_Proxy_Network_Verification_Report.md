# AK Internal — Manual Proxy Real-World Network Verification Report

**Document ID:** not registered in this pass (register untouched; next free register ID is DOC-028)
**Version:** v1.0
**Date:** 2026-12-10
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`, uncommitted work preserved
**Reference:** `docs/audits/AK_Internal_Two_Session_Real_World_Test_Report.md`
**Source changes:** none. This report is the only file added to the repository.

---

## 1. Summary

Two real Chromium sessions were run through the production `SessionManager`,
`LocalPlaywrightWorker` and `ProxyManager` stack, each bound to its own controlled local
HTTP proxy, against a controlled local site plus the trusted IP-echo endpoint
`https://api.ipify.org?format=json`.

**Final tally: 9 PASS, 1 FAIL, 1 BLOCKED.**

- **PASS:** start with two verified proxy bindings, browser-observed IP equals verifier IP
  and the direct host baseline, no false "separation verified" claim when both sessions share
  one public IP, the same result after restart, proxy-side DNS observation, fail-closed on
  proxy disconnect, recovery after restore, and resource recording.
- **FAIL:** the external engine's WebRTC policy
  (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`) did **not** prevent UDP STUN:
  both the restricted session and the unrestricted control obtained a `srflx` candidate that
  exposes the LAN interface address (`10.10.10.1`). The policy flag was confirmed present on
  the restricted session's Chromium process.
- **BLOCKED:** controlled DNS canary infrastructure (canary domain plus DNS capture) is not
  available here.

**Important scope limit:** no external authorized proxy with a distinct egress IP was
available. Both controlled proxies run on this host, so both sessions necessarily share the
host's public IP (`122.181.101.157`). Distinct-egress proxy verification is therefore
**BLOCKED**; what was verified is routing through two independent proxies and the app's
honesty about the shared IP.

---

## 2. Test environment

| Item | Value |
|---|---|
| OS | Windows 11 x64 |
| App runtime under test | Production `SessionManager`, `LocalPlaywrightWorker`, `ProxyManager`, `PrivacyManager`, `ProfileLockManager` (Electron-independent core; no GUI) |
| Electron / Chromium / Node versions | Electron 45.6.2, Chromium 156, Node 24.23.0 |
| Harness runtime | Node 24.23.0 |
| Engine | `playwright-core` 1.65.2 Chromium, **headed**, Playwright default `chromiumSandbox: false` |
| Sessions | 2 external: `sess_mxhgqrrf_44e60e`, `sess_mxhgqrrx_cc9c32` |
| Browser PIDs | `17016`, `17024` (this run) |
| Storage | SQLite schema v3 in a temp directory |
| Secrets | Shared in-memory secret store (harness is not Electron; no `safeStorage`) |
| IP echo | `https://api.ipify.org?format=json` (trusted external IP-check endpoint) |
| Controlled site | Local HTTP server on `127.0.0.1` |
| Controlled STUN | Minimal local UDP STUN server bound to `0.0.0.0`, queried at the LAN address |
| Harness | `C:\Users\91626\AppData\Local\Temp\opencode\ak-two-session\network-run.mjs` (outside the repo) |
| Raw evidence | `C:\Users\91626\AppData\Local\Temp\ak-netverify-gOV1ex\results.json` (ephemeral temp path) |

The GUI, IPC layer and `safeStorage` were not exercised. The external browser engine and the
production session/proxy managers were.

---

## 3. Proxy configuration (redacted)

- Type: **manual HTTP proxy** (forward proxy with CONNECT tunnelling), provided by the app's
  `ManualProxyProvider`.
- Endpoints: two loopback servers, `http://127.0.0.1:<port>` (distinct ephemeral ports;
  this run `51261` and `51262`).
- Authentication: **none**. No proxy credentials were used or stored, so credential handling
  (including `safeStorage`) is not part of this verification.
- Authorization: both proxies were created by the test harness on loopback; they are
  authorized for testing by construction. **No external proxy endpoint was provided or
  used.**
- Policy: `proxyRequired: true`, `allowDirectFallback: false`,
  `verifyEgressOnStart: true`, `verifyEgressAfterRotation: true`.
- Egress check URL: the application default `https://api.ipify.org?format=json`.

Because the proxies are local, the expected public IP is the host's own egress IP. The
proxies are independently configured and owned by each session, but they do not provide
distinct internet egress.

---

## 4. Egress IP results

| ID | Test | Expected | Actual | Status |
|---|---|---|---|---|
| N01 | Two sessions with independent proxies | Both running, both bindings verified through their own proxy | running/running; servers `:51261` / `:51262`; binding status `verified` / `verified`; verified IP `122.181.101.157` for both; PIDs `17016` / `17024` | **PASS** |
| N02 | Browser-observed IP vs verifier | Tab IP = verifier IP = direct baseline | direct baseline `122.181.101.157`; tab A `122.181.101.157`; tab B `122.181.101.157`; verifier A/B `122.181.101.157`; both proxies logged CONNECT to `api.ipify.org` | **PASS** |
| N03 | No false separation when IPs match | One shared group with both sessions; `separationVerified: false` | shared group `122.181.101.157` with both session IDs; `separationVerified: false`; `uniqueVerifiedIps: 1` | **PASS** |
| N04 | Repeat after browser restart | Same shared result, no false separation | tab A/B `122.181.101.157`; same shared group; `separationVerified: false` | **PASS** |

Interpretation:

- Each session's browser traffic went through its own proxy: proxy A and proxy B each logged
  the CONNECT to `api.ipify.org`.
- Both sessions share the host's public IP because both proxies are on this host. The
  application correctly reported a shared egress group and did **not** claim verified
  separation.
- Because the IP value is identical for proxy and direct paths in this setup, the IP alone
  cannot prove proxy use; the proxy request logs are the routing evidence.
- **Distinct-egress verification is BLOCKED:** it needs two authorized external proxies with
  different public IPs.

---

## 5. DNS observations

| ID | Test | Expected | Actual | Status |
|---|---|---|---|---|
| N05a | Proxy-side DNS observation | Browser hands hostnames to the proxy; the proxy resolves | Proxy logs: `connect api.ipify.org` resolved to `172.67.74.152`; the local site appears as the literal `127.0.0.1` (expected, it is addressed by IP); the external target was always a hostname, never an IP literal | **PASS (limited)** |
| N05b | Controlled DNS canary | A canary domain observes browser DNS queries | No canary domain or DNS capture infrastructure is available | **BLOCKED** |

What this shows and does not show:

- For proxied requests, Chromium sent the **hostname** to the HTTP proxy (`CONNECT
  api.ipify.org:443`), and the proxy performed resolution. That is **proxy-side / remote
  DNS** for those requests.
- It does **not** prove there were no local OS resolver queries, DoH/DoT lookups, or
  background DNS traffic. Without a canary or packet capture, **local DNS vs remote DNS
  cannot be fully distinguished**, and no OS-level DNS isolation is claimed.
- A direct (unproxied) session would use the OS resolver, but no direct session was part of
  this run.

---

## 6. WebRTC observations

Method: a controlled page created an `RTCPeerConnection` with a local STUN server, gathered
ICE candidates for 3.5 s and returned candidate type, protocol, address and raw candidate.
Session A used the product default `disable_non_proxied_udp`; session B used the engine
default as a positive control. The STUN server was queried at the host LAN address
(`10.10.10.1`) so that a server-reflexive candidate would reveal the interface address.

| ID | Test | Expected | Actual | Status |
|---|---|---|---|---|
| N06 | WebRTC with `disable_non_proxied_udp` (A) | No candidate exposes a real non-loopback address | Types `host, host, srflx`; **`srflx` exposed `10.10.10.1`**; host addresses were mDNS `.local` pseudonyms; **policy flag present on the Chromium process: `true`** | **FAIL** |
| N07 | Positive control, engine default (B) | STUN succeeds and shows the unrestricted exposure | Types `srflx, host, host`; `srflx` `10.10.10.1`; mDNS host addresses; policy flag absent | **PASS** |

Interpretation:

- The two sessions produced **the same candidate pattern**. The `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`
  switch was confirmed in session A's browser command line, yet the page still performed UDP
  STUN and learned the LAN interface address.
- Host candidates are **mDNS pseudonyms**, not raw local addresses, and are not themselves a
  leak.
- The `srflx` candidate is a real exposure: page JavaScript can read the LAN interface
  address. A remote peer cannot route to `10.10.10.1`, but the address itself is disclosed.
- This is a **policy-effectiveness failure in the external engine**, not a test artifact.
  The embedded engine uses `webContents.setWebRTCIPHandlingPolicy()` instead and was **not
  tested** in this run.
- No relay candidates were observed because no TURN server was configured; that is a
  limitation, not a result.

---

## 7. Fail-closed results

| ID | Test | Expected | Actual | Status |
|---|---|---|---|---|
| N08 | Disconnect the mandatory proxy | Blocked state set; navigation fails; no successful request after the kill | Health monitor (100 ms interval, 1 failure) set `blockedReason: "Could not reach proxy 127.0.0.1:51261 (ECONNREFUSED)."`; external navigation failed with `net::ERR_CONNECTION_FAILED`; proxy requests after the kill: `0`; policy `proxyRequired: true`, `allowDirectFallback: false` | **PASS** |

Interpretation:

- After the proxy was destroyed, the app marked the session blocked and the browser could
  not load the external IP endpoint.
- The proxy log recorded no request after the kill, consistent with no fallback to direct
  internet access through the configured route.
- This is **behavioural evidence**, not packet-level proof: no packet capture was performed,
  so other direct traffic from the browser cannot be excluded with certainty.

---

## 8. Recovery results

| ID | Test | Expected | Actual | Status |
|---|---|---|---|---|
| N09 | Restore the proxy | Verification verified, block cleared, navigation works | proxy restarted on the same port; `verifySessionEgress` returned `verified`; navigation to the controlled site loaded; `blockedReason` cleared | **PASS** |

---

## 9. Resource measurements

| ID | Metric | Value |
|---|---|---|
| N10 | Chromium processes (two sessions) | 18 |
| N10 | Working set, summed over matching `chrome.exe` processes | **735 MB** (~368 MB per session on average) |
| N10 | CPU over a settled 5 s window | **0.6%** total |
| N10 | Host free memory at sample time | 801 MB (8 GB host under pressure) |

The working set is a real per-process sum filtered by the test profile root. It is not
system free memory. The CPU sample was taken after a 5 s settle period; earlier samples taken
right after startup ranged from 4.2% to 54.2%, so the settled value is the reliable one.
Two sessions on this 8 GB host are comfortable but the host is already memory-tight.

---

## 10. PASS / FAIL / BLOCKED

| ID | Result | Kind of verification |
|---|---|---|
| N01 | PASS | Controlled local (real processes, local proxies) |
| N02 | PASS | **Real external network** (IP echo through the browser) |
| N03 | PASS | Application logic on real observed IPs |
| N04 | PASS | **Real external network**, after restart |
| N05a | PASS (limited) | Controlled local observation of proxy-side DNS |
| N05b | BLOCKED | No canary infrastructure |
| N06 | FAIL | Controlled local (real browser, real STUN) |
| N07 | PASS | Controlled local control |
| N08 | PASS | Controlled local (real dead proxy, real browser) |
| N09 | PASS | Controlled local recovery |
| N10 | PASS | Real process measurement |

No result in this report is simulated or mocked. The IP echo, the browser, the proxies, the
STUN server and the storage are all real software; the "external proxies with distinct IPs"
requirement could not be met and is marked BLOCKED rather than approximated.

---

## 11. Evidence quality and limitations

- **High:** browser process PIDs, proxy request logs, tab-observed IP, verifier IP, shared-IP
  grouping, lock/binding presence, fail-closed error, recovery, working set.
- **Medium:** CPU percentage (short sample, host under load), WebRTC interpretation (local
  STUN, no TURN, no public STUN).
- **Low / unverified:** OS-level DNS behaviour, absence of other direct traffic, child-process
  termination, real Tor, embedded engine, external proxies with distinct IPs.

Limitations to carry forward:

1. Both proxies share this host's egress IP, so distinct-proxy-IP routing is unverified.
2. The IP-check endpoint is a third-party service; it returned the host's real public IPv4.
3. WebRTC was tested only in the external engine, with a local STUN server and no TURN.
4. DNS canary and packet capture were unavailable.
5. Fail-closed was verified by navigation failure and proxy logs, not packet capture.
6. Two sessions only; capacity is unchanged at 2 verified sessions.
7. No proxy authentication was used; credential paths were not exercised.
8. The harness uses the production core modules, not the Electron GUI or IPC.

---

## 12. Remaining risks and recommendations

1. **WebRTC (N06) is the one real defect found.** Until it is fixed or explained, do not
   claim that external sessions have WebRTC IP exposure mitigated. Options: investigate a
   Chromium preference/policy that actually applies (not just the command-line switch), or
   accept and document the LAN-address exposure. Do not add fingerprint spoofing.
2. **External proxy verification** needs two authorized external proxies before claiming
   per-session public IP separation. Until then the honest statement is "independent proxy
   endpoints, shared host egress".
3. **DNS:** add a controlled canary domain and, with approval, packet capture before making
   any DNS-isolation claim.
4. **Fail-closed:** repeat with packet capture to prove no direct traffic during a disconnect.
5. **Tor:** still blocked until a Tor binary is approved.
6. **Capacity:** keep 2 sessions; measure 3 and 5 separately before changing the default.

No source code was modified during this verification. If the WebRTC finding is accepted for
remediation, that should be a separate approved change.

---

## 13. Git status

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38` with all pre-existing uncommitted work preserved;
this report is the only new file from this task.
