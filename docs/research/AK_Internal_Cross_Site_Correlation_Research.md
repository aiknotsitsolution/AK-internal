# AK Internal — Cross-Site and Cross-Session Correlation Research (Stage 2)

**Document ID:** DOC-024
**Version:** v1.0
**Date:** 2026-12-10
**Status:** Research — informs Stage 3 roadmap; contains no product change
**Companion documents:** DOC-022 (Stage 1 audit), DOC-023 (threat model)

---

## 1. The question

If AK Internal runs two sessions with different authorized accounts, what can still link them?

The honest answer has three parts:

1. **Storage-level linkage is prevented** by per-session Chromium profiles.
2. **Network-level linkage is partially prevented**, and only when routes differ and remain correct.
3. **Device- and behaviour-level linkage is not prevented at all**, and cannot be without fingerprint spoofing, which this project explicitly refuses to do.

This document separates those three so the product never conflates them.

---

## 2. Correlation layers

| Layer | Signal examples | Separated by AK Internal? | Why |
|---|---|---|---|
| L1 Profile storage | cookies, localStorage, IndexedDB, Cache API, service workers, OPFS | **Yes** | Separate profile directory per session |
| L2 Browser state | HSTS, HTTP auth cache, permission grants, autofill, visited-link state | **Yes** | Stored in the profile |
| L3 Process | renderer process, GPU process sharing | **No** | Chromium may share processes; not a privacy boundary |
| L4 Egress IP | public source IP | **Conditionally** | Only if bindings differ and the live route matches the binding |
| L5 DNS | resolver, query timing | **Conditionally** | SOCKS5h/proxy hostname handling; direct sessions use OS resolver |
| L6 TLS / HTTP stack | JA3/JA4, ALPN, HTTP/2 settings, QUIC support | **No** | Same Chromium build in every session |
| L7 Device fingerprint | UA, client hints, screen, fonts, canvas, WebGL, audio, timezone, locale | **No** | Identical engine and host configuration |
| L8 Behaviour | typing cadence, mouse path, navigation order, working hours | **No** | Human operator |
| L9 Account data | email, phone, payout method, recovery, listing content | **No** | Operator-provided |
| L10 Timing | simultaneous requests, correlated activity bursts | **Partially** | Separate profiles don't de-correlate time |

A site does not need all ten. L7 + L9 is usually enough to link two accounts on the same platform. L4 alone is enough to link two sessions on *different* platforms if the IP is shared.

---

## 3. What per-profile isolation actually separates

Chromium's persistent profile (`userDataDir`) contains, per profile:

- Cookies and cookie metadata
- Local Storage, Session Storage (per-tab), IndexedDB
- Cache Storage, service worker registrations
- HTTP cache
- Origin Private File System
- HSTS state and certificate decisions
- HTTP authentication cache
- Permission grants and content settings
- Autofill and saved credentials (if the user saves them)
- Visited link state
- Media device IDs and origin-keyed salts

AK Internal gives each session its own directory:

- External: `profiles/<sessionId>` via `launchPersistentContext`
- Embedded: `embedded-profiles/<sessionId>` via `session.fromPath`

Because the directories differ, none of the above is shared between sessions. This is the strongest guarantee in the product, and it is structural rather than policy-based.

### 3.1 What is still shared at the OS level

| Shared resource | Effect | Mitigation available? |
|---|---|---|
| OS DNS cache | A direct session's lookups can be observed by the OS resolver; cache timing may correlate | Use proxy/Tor for all sessions; no OS-level fix in-app |
| OS TCP/IP stack | TCP timestamps, window sizes, initial TTL | Not addressable without OS changes |
| GPU / driver | WebGL renderer strings, GPU timing | Not addressable without spoofing |
| Fonts | Installed font enumeration | Not addressable without spoofing |
| Timezone / locale | `Intl` output, `Date` offsets | Not addressable without spoofing (and spoofing is out of scope) |
| Screen metrics | `screen.width/height`, `devicePixelRatio` | Not addressable without spoofing |
| Hardware | `hardwareConcurrency`, `deviceMemory` | Not addressable without spoofing |
| Audio stack | AudioContext fingerprint | Not addressable without spoofing |

This table is the reason the product must never claim cross-account unlinkability.

---

## 4. Chromium storage partitioning: what it does and does not help with

Chrome 115+ partitions storage and communication APIs in **third-party contexts**: an iframe from `example.com` embedded on `a.com` and on `b.com` gets two separate storage partitions, keyed by top-level site (plus an ancestor bit for chained frames). Affected APIs include Local Storage, IndexedDB, Cache Storage, service workers, BroadcastChannel, SharedWorker, Web Locks, and (since Chrome 137) Blob URLs.

Why this matters for AK Internal:

- It reduces **within-profile** cross-site tracking by third parties.
- It does **not** provide **cross-profile** isolation — that is already stronger because the profile directories differ.
- It does **not** partition first-party storage: a top-level site still sees its own cookies and storage per profile.
- It is a Chromium behaviour, not an AK Internal control. It can change with Chromium versions.

Practical consequence: for the "same site, two accounts" case, partitioning gives nothing extra — account separation comes entirely from the profile split. For the "different sites, same profile" case (not the main AK Internal use case), partitioning helps against third-party trackers but not against the sites themselves.

---

## 5. Network-level correlation

### 5.1 IP address

The IP is the single most reused correlation signal. In AK Internal:

- Two sessions on the **same** manual endpoint share an IP (blocked unless `sharedAllowed`).
- Two sessions on **different** endpoints have different IPs, as long as rotation and route configuration are correct.
- Two sessions on Tor may share an exit relay even with different circuits.

`IsolateSOCKSAuth` isolates **circuits by SOCKS credentials**, not exit nodes. The Tor specification defines stream isolation by comparing SOCKS auth values; streams with different credentials are not required to share a circuit, but nothing guarantees they use different exits. The product already discloses this.

Residential proxy pools introduce a second subtlety: a "sticky session" identifier is what keeps one IP stable across requests. If the provider rotates mid-session, the IP changes without the operator acting, and any server-side session binding may break or re-link. AK Internal treats sticky sessions as a provider concern and does not model IP stability over time.

### 5.2 DNS

Three distinct paths exist:

| Path | Resolution location | Leak risk |
|---|---|---|
| SOCKS5h (Tor bridge, `socks5h` semantics) | Proxy/exit resolves hostname | Low, if hostname is sent not IP |
| HTTP CONNECT proxy | Proxy resolves after CONNECT | Low for the request; Chromium may still pre-resolve in some paths |
| Direct | OS resolver | Full local DNS visibility |

AK Internal's bridge forwards domain names (`ATYP 0x03`) into SOCKS5, and the leak test classifies DNS posture as `low_unverified_canary` for SOCKS/Tor rather than claiming a verified no-leak state. That label is honest: there is no OS-level DNS capture in the test.

The important gap is behavioural, not technical: a session with **no binding** uses the direct path and therefore the OS resolver. Nothing in the product forces the operator to notice.

### 5.3 TLS and HTTP fingerprint

Every session uses the same Chromium build, so JA3/JA4, ALPN order, HTTP/2 settings, and QUIC behaviour are identical. A site that fingerprints the TLS/HTTP stack sees one client across all sessions. Changing this is anti-detection work and is out of scope.

### 5.4 WebRTC

`disable_non_proxied_udp` prevents non-proxied UDP, which is the main local-IP and public-IP leak vector. AK Internal applies the policy and reads it back for audit, but does not run a STUN probe to prove behaviour. Treat the audit field as "policy configured", not "leak tested".

### 5.5 GPC consistency

The W3C GPC specification requires:

- a `Sec-GPC: 1` header on HTTP requests, and
- `navigator.globalPrivacyControl === true` reflecting the value cached at top-level navigation.

AK Internal injects the header in both engines. It does not set the browser preference, so the JS property remains `false`. A site that checks the property sees "no GPC" while the header says "GPC". This is a consistency bug with a small surface: fixable by setting the underlying Chromium preference where Electron exposes it, or by documenting the header-only behaviour.

---

## 6. Device and behaviour correlation (not solvable here)

A first-party site with JavaScript can compute a device fingerprint from:

- User-Agent and Client Hints (`Sec-CH-UA*`)
- `navigator.language`, `languages`, timezone offset
- screen dimensions, color depth, `devicePixelRatio`
- `hardwareConcurrency`, `deviceMemory`
- WebGL vendor/renderer, shader precision, extension list
- Canvas 2D rendering differences
- AudioContext processing differences
- installed fonts (via metrics)
- codec support (`canPlayType`), PDF viewer
- touch support, pointer/hover media queries
- timing of layout and JS execution

None of these is modified by profile separation. Two sessions on the same machine will look like the same device unless the operator uses different hardware, a VM, or a spoofing layer — the last of which is explicitly excluded.

Server-side linkage is often stronger than fingerprinting:

- same payout account, phone number, or recovery email
- same listing photos or text
- same login times
- same sequence of pages
- shared tracking pixel or UTM parameter copied between sessions

AK Internal stores no account identifiers and cannot detect these.

---

## 7. Separation matrix (product-level truth)

| Question | Answer | Confidence |
|---|---|---|
| Can session A read session B's cookies? | No, through the app | High |
| Can session A see session B's localStorage/IndexedDB? | No, through the app | High |
| Can two external sessions use the same profile dir simultaneously? | No (lock + Playwright refusal) | High |
| Can two sessions share a proxy endpoint without an explicit flag? | No, except spelling variants | Medium |
| Can two sessions share an exit IP on Tor? | Yes | High |
| Can a site link two sessions by device fingerprint? | Yes | High |
| Can a site link two sessions by account data? | Yes | High |
| Does AK Internal prevent linkability? | **No** | High |
| Does AK Internal prevent state bleed? | **Yes** | High |
| Does AK Internal guarantee route correctness after rotation? | **Not fully** | High (defect identified) |

---

## 8. Claims that are safe to make

Safe:

- "Each session has its own persistent browser profile."
- "Cookies, storage, and cache are not shared between sessions."
- "A session can be bound to its own proxy or Tor route."
- "When a mandatory proxy fails and direct fallback is disabled, the session blocks navigation."
- "Proxy credentials are stored with OS encryption and are never returned to the UI."
- "Tor sessions use per-session SOCKS credentials for circuit isolation; exit IPs may still repeat."

Unsafe:

- "Sessions are anonymous."
- "Sessions cannot be linked."
- "Each session has a unique fingerprint."
- "Tor guarantees a different IP per session."
- "The browser is undetectable."
- "Verified IP proves the tab is using that route."

---

## 9. What we did not measure

| Item | Why not | Effect on confidence |
|---|---|---|
| Actual device fingerprint entropy on this host | Requires instrumentation and a corpus | Fingerprint claims stay qualitative |
| Tor exit reuse rate over N circuits | Requires live Tor and many rotations | T-16 remains "possible", not quantified |
| DNS leak via packet capture | Requires OS-level capture tooling/approval | DNS posture stays heuristic |
| Residential proxy IP stability | Requires paid account | Provider behaviour unverified |
| Behavioural correlation | Requires real account activity | Out of scope |

These are declared limitations, not silent assumptions.

---

## 10. Design implications for Stage 3

1. Keep profile isolation exactly as is; it is the one guarantee that is structurally sound.
2. Separate "route configured" from "route verified" from "tab observed" in the UI and audit model.
3. Make direct connectivity an explicit decision, not a default that looks like a failure.
4. Fix rotation ordering and pooled-socket reuse; these are the only places where the runtime can diverge from the displayed state.
5. Do not add fingerprint spoofing to "close" the device-correlation gap. Document it instead.
6. Align GPC header and JS property, or state header-only support.
7. Prefer `<torS0X>` isolation credentials over legacy auth for forward compatibility.

---

## 11. Sources

| # | Source | Publisher | Date / version | Used for | Quality |
|---|---|---|---|---|---|
| S1 | Storage Partitioning | Google Privacy Sandbox | last updated 2025-06-13 | §4 | High |
| S2 | IP Protection Overview | Google Privacy Sandbox | last updated 2025-10-27 | §5.1 (context) | High |
| S3 | Tor SOCKS extensions — stream isolation | Tor Project | spec, accessed 2026-12-10 | §5.1, §5.2 | High |
| S4 | W3C Global Privacy Control | W3C | Working Draft, accessed 2026-12-10 | §5.5 | High |
| S5 | Electron `session` API (`setProxy`, `fromPath`) | Electron | Electron 45 docs, accessed 2026-12-10 | §3, §5 | High |
| S6 | Playwright `launchPersistentContext` / `BrowserContext` | Microsoft | accessed 2026-12-10 | §3, §5 | High |
| S7 | RFC 1928 / RFC 1929 (SOCKS5, username/password auth) | IETF | 1996 | §5.2 | High |
| S8 | Chromium user data directory documentation | Chromium Project | accessed 2026-12-10 | §3 | High |

### Evidence-quality legend

- **High** — primary specification or official vendor documentation, read directly during this research.
- **Medium** — reputable secondary source or direct code reading without runtime experiment.
- **Low** — inference, not measured; must not be presented as fact.
