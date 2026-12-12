# Phase 4D — Residential Proxy Provider & Network Route Expansion Research

**Document ID:** DOC-020  
**Version:** v1.0  
**Date:** 2026-12-10  
**Related Documents:** [DOC-013](Phase_4_Proxy_Provider_Research.md), [DOC-016](Network_Privacy_and_Tor_Strategy.md)

---

## 1. Objective & Strict Evaluation Rules

Evaluate whether genuine **free residential proxy access** exists for session-wise automatic browser allocation, classify alternative network routes accurately, and identify future paid/commercial API candidates compatible with AK Internal's provider-independent `ProxyProvider` interface (`src/core/proxy-manager/providers/proxyProvider.js`).

> **Non-Negotiable Verification Rules:**
> - Never classify an IP as residential merely from geolocation/ASN text.
> - Never bundle scraped public/open proxy lists (high interception and reliability risk).
> - Never create accounts, store paid API keys, or make residential proxies a mandatory dependency.

---

## 2. Route & Provider Comparison Matrix

| Provider / Route | Category | Free Residential Access? | Free Trial? | Monthly / PAYG Cost (Public Model) | Sticky Sessions & API Allocation | Privacy / ToS & Risk Notes | Recommendation |
|---|---|---|---|---|---|---|---|
| **Manual / Static Adapter** *(Built-in)* | HTTP / HTTPS / SOCKS4 / SOCKS5 | User-supplied | N/A | `$0` app feature | Per-session static allocation; rotation unsupported | Encrypted via OS `safeStorage`; fail-closed | **Shipped (Priority #1)** |
| **Tor Network (`TorProvider`)** *(Built-in Shared Service)* | Onion Exit Relays (NOT residential) | `$0` (Free onion routing, non-residential) | N/A | `$0` | Circuit isolation via `IsolateSOCKSAuth`; `rotateProxy` regenerates session creds | Slower; exit IPs frequently blocked/shared; not residential | **Shipped (Priority #2)** |
| **Webshare** | Datacenter, ISP, Residential | **No** (Free tier = 10 **Datacenter** IPs, 1 GB/mo) | Datacenter free plan only | Residential plans paid per GB | Sticky & rotating endpoints on paid tiers + REST API | Free plan IPs are datacenter ASN, not residential | Dev datacenter smoke only (NOT residential) |
| **ProxyScrape** | Datacenter, Residential, Public lists | **No** | Short-term shared datacenter trial / conditional refund | Paid GB plans for residential | Paid session params & API | Public scraped proxy feeds rejected due to traffic interception risk | **Public feeds REJECTED**; paid tier only later |
| **Bright Data** | Residential, ISP, Mobile, Datacenter | **No** | Gated business/card-verified trial credits | Paid per-GB / subscription | Full REST API + sticky session IDs (`-session-`) | Strict KYC/AML compliance & payment card verification | **Candidate A for Phase 4D plugin** |
| **Oxylabs** | Residential, ISP, Datacenter | **No** | Sales/support-approved trial | Paid tiered per-GB | Full API + `sessid` sticky params | Requires business/support vetting & AUP compliance | **Candidate B for Phase 4D plugin** |
| **IPRoyal** | Residential, ISP, Datacenter | **No** | Corporate/vetted demo only | Paid PAYG (non-expiring residential traffic) | Sticky session params (`_session-...`) + API | Lower PAYG entry cost when user purchases own balance | **Candidate C for Phase 4D plugin** |
| **Smartproxy (Decodo) / SOAX** | Residential, ISP | **No** | Limited gated sales trial / paid | Paid subscription / GB | Sticky session credentials + API | Commercial billing required | Optional future adapter |
| **Per-Session VPN Adapter** | VPN Tunnel (Datacenter/VPN ASN) | Limited vendor apps | Varies | Free restricted / paid | Host-wide VPN collides across sessions unless isolated per namespace/container | Cross-platform split-tunneling differs cleanly on Win vs Linux | **Priority #3 (Exploratory)** |

---

## 3. Classification of Candidates

- **Genuinely Free Residential Access (Sticky + API + Trusted):** **None verified.**
- **Free Trials Only (Card / KYC / Time-Capped):** Bright Data, Oxylabs, IPRoyal, Decodo/Smartproxy, SOAX.
- **Datacenter Free Tiers Only:** Webshare (10 datacenter IPs / 1 GB), ProxyScrape trial.
- **Rejected / Prohibited:** Public/open scraped proxy feeds (untrusted third-party relay inspection).

---

## 4. Future Phase 4D Commercial Integration Path

Because `ProxyProvider` (`validateConfiguration`, `allocateProxy`, `connect`, `getAllocationStatus`, `rotateProxy`, `releaseProxy`) is already decoupled from `SessionManager`, `LocalPlaywrightWorker`, `EmbeddedWebContentsWorker`, and `NetworkPage.jsx`:

1. Subclass `ProxyProvider` (e.g., `CommercialResidentialProvider`) using the selected vendor's REST allocation API.
2. Encrypt the vendor API token inside `secretStore` (`safeStorage`) — never SQLite or renderer state.
3. Map sticky-session credential tokens into `allocateProxy(sessionId)` and session-wise IP rotation into `rotateProxy(allocationId)`.
4. Register via `proxyManager.registerProvider(...)` — `EgressVerifier`, `compareSessionEgress()`, fail-closed enforcement, and `PrivacyManager` automatically work unchanged.
