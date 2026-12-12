# AK Internal — Phase 4 Proxy Provider Research

**Document ID:** DOC-013  
**Version:** v1.1  
**Date:** 2026-12-10  
**Objective:** Evaluate whether genuinely free, reliable **residential** proxy providers exist for automatic per-session IP allocation on a `$0/month` budget, compare zero-cost routing alternatives (Tor, VPN, Datacenter), and establish the provider-independent adapter recommendation.

---

## 1. Proxy & Network Route Categories

| Category | Origin of IP | Session Isolation Suitability | Privacy / Trust Risk |
|---|---|---|---|
| **Residential Proxy** | Consumer ISP / home-subscriber endpoints via commercial proxy networks | High when provider supports sticky session params & per-session auth | Depends on provider logging, KYC/AUP, and ethical sourcing |
| **Datacenter Proxy** | Cloud / hosting ASNs (AWS, DigitalOcean, OVH, etc.) | Good for routing tests; easily classified as datacenter ASN | Moderate (depends on operator) |
| **ISP (Static Residential) Proxy** | Datacenter-hosted servers announcing residential/ISP-registered IP blocks | High (static, sticky, fast) | Commercial paid plans only |
| **VPN Endpoint** | System-wide OS tunnel (TUN/TAP) or single client exit | **Poor for multi-session** (routes whole OS or collides on one host unless containerized) | Varies by provider |
| **Tor Exit Nodes** | Volunteer relay exit nodes | Slow; shared public exits; heavily flagged by web apps | Exit nodes see unencrypted HTTP; unsuitable for general account workflows |
| **Public / Open Proxy Lists** | Unverified scraped open proxies | **Unsafe & unreliable** | **Critical risk** (traffic interception, credential theft, dead/hijacked hosts) |

> **Important rule:** An IP appearing in a consumer ASN lookup does **not** verify a trustworthy residential proxy, and free public proxy lists must never be integrated into AK Internal.

---

## 2. Commercial Provider Comparison (Residential vs. Free Plans)

| Provider | Proxy Types | Permanent Free Tier? | Residential Free Trial? | Sticky / Session Binding | API & Protocols | Catch / Limitations |
|---|---|---|---|---|---|---|
| **Webshare** | Datacenter, ISP, Residential | **Datacenter only** (10 datacenter IPs, 1 GB/mo) | **No** (paid residential plans) | Session params on paid pools | REST API; HTTP / SOCKS5 | Free tier does **not** include residential or ISP IPs |
| **ProxyScrape** | Datacenter, Residential | **Datacenter only** (short-term shared datacenter trial) | **No** | Supported on paid plans | API; HTTP / SOCKS5 | No free residential trial (paid plan + conditional <1 GB / 3-day refund) |
| **Bright Data** | Residential, ISP, Datacenter | **No** | Limited credit trial (business/card verification) | Sticky session IDs (`-session-...`) | Full API; HTTP / HTTPS / SOCKS5 | Requires payment method & identity verification; expires quickly |
| **Oxylabs** | Residential, ISP, Datacenter | **No** | Sales/support-approved trial on request | Sticky session params | Full API; HTTP / HTTPS / SOCKS5 | No self-service free tier; requires support/business vetting |
| **IPRoyal** | Residential, ISP, Datacenter | **No** | Corporate KYC demo only | Sticky sessions on paid PAYG | API; HTTP / SOCKS5 | No self-service free residential tier for individuals |
| **Public Open Lists / Free Tor** | Open relays / Tor exits | Free | N/A | Unreliable / none | Unauthenticated HTTP/SOCKS | Untrusted operators, high failure/interception risk, Tor flagged by sites |

---

## 3. Research Conclusions & Honest Limitations

1. **No verified permanently free residential proxy provider exists** that offers automatic per-session sticky IP allocation, API control, and trustworthy privacy guarantees at `$0/month`.
2. **Free tiers found (Webshare, ProxyScrape) are datacenter-only**, not residential.
3. **Trial credits (Bright Data, Oxylabs, IPRoyal)** require credit card attachment, support approval, or corporate KYC, and expire quickly—so they cannot power a permanent free residential workflow.
4. **Untrusted public proxy lists must not be bundled** because they expose traffic and session cookies to unknown third-party operators.

---

## 4. Final Architecture Recommendation

- **Implement a provider-independent `ProxyProvider` adapter contract** (`allocateProxy`, `releaseProxy`, `getAllocationStatus`, `rotateProxy`) in `src/core/proxy-manager/providers/`.
- **Ship `ManualProxyProvider` as the initial usable provider:** Supports user-supplied HTTP, HTTPS, SOCKS4, and SOCKS5 endpoints (local tunnels, self-hosted proxies, or BYO paid residential/ISP credentials) with `safeStorage` encryption, strict per-session binding, egress IP verification, leak checks, and fail-closed enforcement.
- **Adapter Priority Order (v1.1 Addendum — see [DOC-016](Network_Privacy_and_Tor_Strategy.md)):**
  1. **Manual HTTP / HTTPS / SOCKS Proxy** *(Implemented)* — baseline support and controlled QA.
  2. **Tor Network Adapter** *(Planned Phase 4A, `RA-25`)* — free privacy-focused routing starting with **Shared Tor Service** (`IsolateSOCKSAuth` stream isolation) before considering per-session Dedicated Tor Instances; does not provide residential IPs or guarantee unique exit IPs per session.
  3. **Per-Session VPN Routing** *(Planned / Exploratory)* — alternative tunnel routing where OS/adapter isolation is feasible without whole-host collisions.
  4. **Commercial Residential Providers** *(Optional Phase 4D, `RA-27`)* — deferred until genuine residential IPs and budget are justified.
- **Separate Browser Privacy Layer (Phase 4C, `RA-26`):** Proxy routing alone does not guarantee DNS, UDP/WebRTC, permission, or storage privacy; a dedicated `BrowserPrivacyManager` complements `ProxyManager` across Embedded and External Chromium engines.
