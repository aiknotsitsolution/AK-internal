# AK Internal — Network Isolation, Tor Strategy & Browser Privacy Architecture

**Document ID:** DOC-016  
**Version:** v1.0  
**Date:** 2026-12-10  
**Status:** Accepted (Research & Architectural Roadmap; Tor/VPN/Privacy Manager Implementation Planned)  
**Related Documents:**  
- [Proxy Provider Research (DOC-013)](Phase_4_Proxy_Provider_Research.md)  
- [Phase 4 Network Isolation Implementation (DOC-014)](Phase_4_Network_Isolation_Implementation.md)  
- [Phase 4 Final Report (DOC-015)](../audits/AK_Internal_Phase_4_Final_Implementation_Report.md)

---

## 1. Objective & Clarified Project Priorities

Following evaluation of network routing models alongside AK Internal's `$0/month` baseline constraint, project requirements are clarified across two core axes:

- **IP & Privacy Objective:** **Both** — independent public egress IP per browser session **and** stronger network/browser privacy & security.
- **Primary Purposes (All Three):**
  1. Privacy and personal data protection.
  2. Authorized browser testing and geographic QA.
  3. Strict network isolation between concurrent browser sessions.

### Critical Architectural Distinctions

1. **Independent IP ≠ Different Proxy URLs:** Multiple proxy endpoints can still resolve to the same public exit IP. Every session's **actual observed public egress IP** must be verified and compared independently.
2. **IP Separation ≠ Browser Identity Isolation:** Separating public egress IPs alone does not isolate cookies, storage, permissions, or browser fingerprints.
3. **Browser Proxy Config ≠ Full Protocol Isolation:** Passing HTTP/SOCKS settings to Chromium (`LocalPlaywrightWorker` / `EmbeddedWebContentsWorker`) does not automatically prove every DNS query, UDP packet, WebRTC ICE probe, or OS-level fallback is isolated without independent verification.

---

## 2. Comparison of Network & Proxy Options

| Option | Exit IP Nature | Zero-Budget Availability | Session Isolation Suitability | Key Limitations |
|---|---|---|---|---|
| **Residential Proxy** | Consumer ISP / home-user network IPs | Commercial / paid (no verified permanent `$0/mo` tier) | High when provider supports sticky session params | Provider-dependent, paid bandwidth/IP cost |
| **Tor Network** | Volunteer onion exit relay IP (**not** residential) | Free (`$0/mo`) | Supports SOCKS stream isolation (per-session SOCKS auth or listeners) | Slower latency; higher site blocking; **separate circuits do not guarantee separate exit IPs** |
| **VPN** | VPN server / datacenter IP | Free tiers heavily restricted; paid per-provider | Poor for multi-session unless routed per session/container | Whole-OS VPN collides across sessions if shared on one host |
| **Datacenter Proxy** | Cloud / server hosting ASNs | Limited free tiers / low cost | Good for functional routing tests & QA | Datacenter ASN classification; not residential |
| **Direct Connection** | Host ISP egress IP | Built-in | None across sessions (all share host IP) | Blocked by fail-closed policy when `proxyRequired = true` |

---

## 3. Provider-Independent Network & Privacy Architecture

Rather than coupling AK Internal to residential proxy vendors, the system separates **Network Routing** from **Browser Privacy**:

```text
AK Internal — Network & Privacy Manager
├── Central Policy, Configuration & Health Monitoring
├── Per-Session Network Profile (Embedded & External Chromium)
│   ├── Adapter 1 (Implemented): Manual HTTP / HTTPS / SOCKS4 / SOCKS5
│   ├── Adapter 2 (Planned 4A):  Tor Adapter (Shared Service -> Dedicated Instance)
│   ├── Adapter 3 (Planned 4A+): Per-Session VPN Adapter (where supported)
│   └── Adapter 4 (Optional 4D): Commercial Residential Provider Adapter
├── Independent Egress Verification (Observed IP comparison, connectivity, fail-closed)
└── Separate Layer (Planned 4C): Browser Privacy Manager
    ├── DNS & WebRTC exposure checks
    ├── Permission restrictions & secure download handling
    ├── Cookie / storage / profile directory separation
    └── Consistent standard privacy defaults (avoid random fingerprint spoofing)
```

### Recommended Adapter Priority Order

| Priority | Network Adapter | Purpose | Current Status |
|---|---|---|---|
| **1 (First)** | **Manual HTTP / HTTPS / SOCKS Proxy** | Baseline per-session proxy routing, local tunnels, BYO proxies | **Implemented & Verified on Win11** (`ManualProxyProvider`, `DOC-014`) |
| **2 (Second)** | **Tor Adapter** | Zero-budget privacy-focused onion routing with SOCKS stream isolation | **Planned (Phase 4A)** (`RA-25`) |
| **3 (Third)** | **Per-Session VPN Routing** | Alternative isolated tunnel routing where OS/adapter permits | **Planned / Exploratory** (`RA-25`) |
| **4 (Optional)** | **Residential Proxy Provider** | Genuine consumer residential IPs only when justified & budgeted | **Deferred (Phase 4D)** (`RA-27`) |

---

## 4. Tor Integration Architectural Decision (`RA-25`)

Tor provides free multi-hop privacy routing and supports **SOCKS stream isolation** (`IsolateSOCKSAuth` / distinct SOCKS usernames or listeners per session) so different browser sessions do not share circuits.

Two operating modes are registered for implementation evaluation:

1. **Shared Tor Service (Initial Target):** Single managed local Tor daemon assigning unique SOCKS authentication credentials per `sessionId`. Chosen first for low RAM/CPU overhead on `8 GB` machines.
2. **Dedicated Tor Instance (Optional Future Escalation):** Dedicated Tor process + data directory + `SocksPort` per session where stronger OS process-level separation is required.

**Explicit Caveat:** Neither Shared Tor Service nor Dedicated Tor Instance guarantees a unique public exit IP per session, nor provides residential IP classification. `EgressVerifier` must always compare observed exit IPs and warn cleanly whenever two sessions share an exit node.

---

## 5. Browser Privacy Layer Strategy (`RA-26`)

Proxy routing alone is insufficient for privacy isolation. A dedicated **`Browser Privacy Manager`** layer (built alongside existing `LocalPlaywrightWorker` and `EmbeddedWebContentsWorker`) will own:

- DNS canary / resolver exposure checks and diagnostics.
- WebRTC exposure enforcement & audit (`disable_non_proxied_udp` already enforced on Win11; add continuous inspection).
- Strict permission denials & secure download path handling.
- Cookie, site-storage, and physical browser profile separation.
- **Standardized privacy settings** rather than randomized/synthetic fingerprint spoofing (uniform, standards-compliant defaults prevent brittle breakage and unnatural entropy anomalies).

---

## 6. Four-Milestone Phase 4 Roadmap (`4A` – `4D`)

| Milestone | Focus | Scope Summary | Alignment with Existing Baseline |
|---|---|---|---|
| **Phase 4A** | **Network Foundation** | Provider-independent Network Manager, Manual adapter, **Tor adapter**, session-wise binding, `safeStorage` secrets | Base `ProxyManager` + `ManualProxyProvider` + `safeStorage` + SQLite v2 **Complete (`DOC-014`)**; **Tor adapter pending** |
| **Phase 4B** | **Network Isolation** | Independent session routing, egress IP comparison, fail-closed enforcement, DNS/WebRTC leak tests | Pre-launch & mid-session fail-closed + `EgressVerifier` + WebRTC policy **Complete (`DOC-014`)**; external **DNS canary test pending** |
| **Phase 4C** | **Browser Privacy Manager** | Separate privacy controls across Embedded & External Chromium, permissions, download hygiene, diagnostics UI | Permission deny-by-default & profile lock exist; dedicated **`BrowserPrivacyManager` pending** |
| **Phase 4D** | **Provider Expansion** | Evaluate genuine residential APIs, optional auto-allocation, sticky sessions, provider rotation adapters | Contract seam (`ProxyProvider`) ready; commercial integration **deferred** (`0$/mo` constraint) |
