# AK Internal — Multi-Session Privacy Threat Model (Stage 2)

**Document ID:** DOC-023
**Version:** v1.0
**Date:** 2026-12-10
**Baseline:** `master` (`5629e38`), Windows 11 x64, Electron 45.6.2
**Status:** Research — informs Stage 3 roadmap; contains no product change
**Companion documents:** DOC-022 (Stage 1 architecture audit), DOC-024 (cross-site correlation research)

---

## 1. Purpose and scope

AK Internal runs several persistent browser sessions at once, each intended to represent a **different authorized account** on the same or different sites, with independent storage and (optionally) independent network egress.

This document models:

- what an adversary can learn,
- from which position,
- with what preconditions,
- against which existing control,
- and what remains after that control.

It is deliberately **not** an anonymity model. AK Internal does not claim to make a user untraceable, unlinkable across the open web, or invisible to a platform's fraud systems. Any control described here is about **separation between the operator's own sessions**, not about defeating a third party's ability to identify a human.

### 1.1 In scope

- Same site, two different authorized accounts, two sessions.
- Different sites, same human operator, multiple sessions.
- Proxy/Tor route selection per session.
- Browser profile storage separation.
- Embedded vs external engine differences.
- Credential handling inside the app.
- Local attacker with access to the same OS user account.
- Mistakes by the operator (misconfiguration, rotation, shared proxy).

### 1.2 Out of scope (explicitly)

- Defeating platform anti-abuse, bot detection, or device fingerprinting.
- Creating or rotating identities, fingerprints, or personas.
- Anonymity against a global network observer.
- Protecting against a compromised OS, kernel malware, or a hostile administrator.
- Legal compliance classification of any jurisdiction.

---

## 2. Assets

| Asset | Why it matters | Where it lives |
|---|---|---|
| Account session cookies / tokens | Direct account takeover if leaked across sessions | Chromium profile dir per session |
| Proxy credentials | Paid resource theft; route hijack | `safeStorage` blob keyed by session id |
| Account-to-session mapping | Reveals that two accounts are operated together | Operator's head, UI, SQLite metadata (no account names stored) |
| Egress IP per session | The main linkability signal between sessions | Proxy provider / Tor network |
| Browsing history, IndexedDB, cache | Cross-account correlation if shared | Profile dir per session |
| Audit records (leak/privacy results) | Operator decisions and posture | SQLite `privacy_profiles` |
| Profile directory itself | Full account state at rest | `profiles/<id>`, `embedded-profiles/<id>` |

---

## 3. Actors and positions

| ID | Actor | Capability | Motivation |
|---|---|---|---|
| AD-1 | Site operator (first party) | Sees requests, cookies, account actions, IP, TLS/HTTP fingerprint, timing | Link accounts, detect multi-accounting, enforce ToS |
| AD-2 | Third-party tracker | Sees embedded resources, storage APIs, fingerprint surface | Cross-site profiling |
| AD-3 | Network observer (ISP, café Wi-Fi) | Sees SNI, IPs, timing, unencrypted DNS | Traffic analysis |
| AD-4 | Proxy provider | Sees destination, timing, source IP; can log | Data sale, logging, coercion |
| AD-5 | Tor exit relay | Sees destination and unencrypted content | Passive observation |
| AD-6 | Local same-user process | Reads files under the user profile, memory | Malware, another app |
| AD-7 | Another AK Internal session | Only what crosses a shared boundary (proxy, engine, disk path) | Accidental cross-contamination |
| AD-8 | The operator themselves | Can misconfigure sharing, direct fallback, rotation | Human error |

AD-8 is the most under-modelled adversary in most browser-isolation products, and the one this audit found most often.

---

## 4. Trust boundaries

```
┌─────────────────────────────── OS user account ───────────────────────────────┐
│                                                                               │
│  ┌──────────── AK Internal main process (Node, trusted) ────────────┐         │
│  │  SessionManager ─ ProxyManager ─ PrivacyManager ─ SQLite         │         │
│  │        │              │                                         │         │
│  │        │              └─ safeStorage (OS keychain/DPAPI)         │         │
│  │        │                                                        │         │
│  │   ┌────▼─────────┐        ┌──────────────────┐                   │         │
│  │   │ Embedded     │        │ External         │                   │         │
│  │   │ WebContents  │        │ Playwright       │                   │         │
│  │   │ (sandboxed)  │        │ (not sandboxed*) │                   │         │
│  │   └────┬─────────┘        └────────┬─────────┘                   │         │
│  └────────┼───────────────────────────┼─────────────────────────────┘         │
│           │ profile A                 │ profile B                             │
│      ┌────▼─────┐                ┌────▼─────┐                                 │
│      │ disk A   │                │ disk B   │   ← boundary 1: profile dirs     │
│      └──────────┘                └──────────┘                                 │
│           │                           │                                       │
│      ┌────▼─────────┐            ┌────▼─────────┐                             │
│      │ proxy A      │            │ proxy B      │   ← boundary 2: egress        │
│      └────┬─────────┘            └────┬─────────┘                             │
└───────────┼───────────────────────────┼───────────────────────────────────────┘
            ▼                           ▼
        Internet                    Internet          ← boundary 3: the site itself
```

\* Playwright's `chromiumSandbox` defaults to `false`; AK Internal does not set it. See §6, T-18.

Three boundaries matter:

1. **Profile boundary** — storage, cookies, cache, permissions.
2. **Egress boundary** — IP, DNS resolution, WebRTC, proxy auth.
3. **Server boundary** — the site can still correlate by fingerprint, timing, and account behavior regardless of 1 and 2.

Boundaries 1 and 2 are engineering problems. Boundary 3 is not solvable by this product and must never be presented as solved.

---

## 5. Threat catalogue

Severity reflects impact on the product's actual promise (separate accounts, separate routes, auditable), not abstract CVSS.

### 5.1 Storage and profile threats

| ID | Threat | Precondition | Existing control | Residual | Severity |
|---|---|---|---|---|---|
| T-01 | Session A reads session B's cookies | Both sessions map to one profile dir | `profileId = id`, separate roots, lock file | None found through public path | Low |
| T-02 | Two processes open the same profile dir | Duplicate launch or crash-restart | `O_EXCL` lock + live-PID check | PID reuse gives false "in use", not sharing | Low |
| T-03 | Embedded and external sessions collide on disk | Same logical id used for both engines | Separate `profiles/` and `embedded-profiles/` roots | None found | Low |
| T-04 | Path traversal via `profileId` | Hostile id from renderer | `path.basename` on resolve | None found | Low |
| T-05 | Leftover profile data after delete | Delete removes row, not directory | Not implemented as a purge policy | Operator assumption "deleted = gone" may be false | **Medium** |
| T-06 | Local same-user process reads profile | Any malware under the same account | OS user boundary only; `0o700` advisory on Windows | Full read of cookies/keys possible | Medium (accepted OS limit) |

T-05 deserves emphasis: the audit did not find a documented, tested "delete session also deletes its browser data" guarantee. If the UI says delete, the operator will believe the data is gone. Either implement purge or state clearly that profile data persists.

### 5.2 Network and egress threats

| ID | Threat | Precondition | Existing control | Residual | Severity |
|---|---|---|---|---|---|
| T-07 | Session falls back to direct while mandatory proxy is down | `proxyRequired` with `allowDirectFallback` | Pre-launch verification + navigation block + route abort | Works only when a binding exists | Low |
| T-08 | Session has **no binding** and silently runs direct | Operator never configured a proxy | None — direct policy returned | Indistinguishable from "proxy dropped" in posture | **Medium** |
| T-09 | Two sessions share one proxy endpoint unexpectedly | Same server string entered twice | Unique-endpoint rule; explicit `sharedAllowed` | String-equality weakness (T-10) | Low |
| T-10 | Same endpoint spelled differently bypasses uniqueness | `host:port` vs `socks5://host:port` | None | Two sessions share egress without the flag | Low |
| T-11 | Rotated binding not applied to live browser | Rotation while running | Embedded `applyProxy`; Tor bridge creds update | External worker has no `applyProxy`; Tor worker state stale | **Medium** |
| T-12 | Pooled sockets keep using the previous proxy after `setProxy` | Rotation or proxy change while running | None — `closeAllConnections()` never called | Requests may exit via old route after UI says rotated | **Medium** |
| T-13 | Verification says "verified" but the tab uses another route | Rotation drift or misconfiguration | Verification through Node transport | Label outruns evidence | **Medium** |
| T-14 | DNS leaks outside the tunnel | Proxy type resolves locally, or direct session | SOCKS5h via bridge; HTTP CONNECT carries hostname | No OS-level DNS capture; leak test is a heuristic | Medium |
| T-15 | WebRTC exposes local/public IP | Policy misapplied or engine ignores it | `disable_non_proxied_udp`, read back for audit | Policy is read back, not exercised against a STUN server | Low |
| T-16 | Tor exit IP reused across sessions | Same Tor network, circuit reuse | `IsolateSOCKSAuth` per-session creds | Circuits can still share an exit; explicitly disclosed | Low (documented) |
| T-17 | Tor stream isolation uses deprecated credential form | Credentials not prefixed with `<torS0X>` | `IsolateSOCKSAuth` still honours legacy auth | New Tor may reject legacy isolation if configured | Low–Medium |

T-12 is confirmed by Electron's own documentation: `ses.setProxy` notes that `closeAllConnections` may be needed "to prevent pooled sockets using previous proxy from being reused by future requests". AK Internal never calls it on rotation. This is a concrete, fixable defect.

T-17 is confirmed by the Tor SOCKS extensions specification: stream isolation via username/password is **legacy** unless the username begins with the `<torS0X>` magic sequence; "New client implementations SHOULD NOT use legacy isolation. A SocksPort may be configured to reject legacy isolation." AK Internal uses `ak_<session>_<hex>`, i.e. legacy isolation. It works on current Tor, but it is on a deprecation path.

### 5.3 Browser-surface threats

| ID | Threat | Precondition | Existing control | Residual | Severity |
|---|---|---|---|---|---|
| T-18 | External Chromium runs without OS sandbox | Default Playwright behaviour | None set | A renderer exploit has more reach | **Medium** |
| T-19 | Site obtains a permission the operator believes is blocked (external) | Page prompts; operator accepts | `clearPermissions()` only | Not a denial; prompt can be accepted | **Medium** |
| T-20 | Download lands on disk (external, initial page) | Download initiated on first page | `acceptDownloads: false` | Primary control holds; page listener misses initial page | Low |
| T-21 | Download lands on disk (embedded) | Any download | `will-download` → `preventDefault` | None found | Low |
| T-22 | Session-level handlers accumulate and multiply | Repeated start/stop of same profile | None | N handlers, N header rewrites, listener warnings | **Medium** |
| T-23 | `Sec-GPC` header sent but JS property is false | Page checks `navigator.globalPrivacyControl` | Header injection only | Page sees inconsistent signal | Low |
| T-24 | Permission grants persist across sessions | Shared profile | Separate profiles | None found | Low |
| T-25 | Route interception silently breaks page loads | Handler throws or stalls | `catch` on abort/continue | Every request depends on Node handler health | Low |

T-18 is worth stating precisely: Playwright documents `chromiumSandbox` as defaulting to `false`, and AK Internal neither enables it nor passes `--no-sandbox` explicitly. This is not an AK Internal regression — it is the automation default — but it means the external engine's isolation is **process/profile separation**, not OS sandboxing. Documentation must not imply otherwise.

T-23 is confirmed by the W3C GPC specification: the `Sec-GPC` header and the `navigator.globalPrivacyControl` property must agree, with the property reflecting the value cached at top-level navigation. Injecting the header without setting the preference creates an observable inconsistency.

### 5.4 Credential and IPC threats

| ID | Threat | Precondition | Existing control | Residual | Severity |
|---|---|---|---|---|---|
| T-26 | Proxy password reaches renderer after save | Any list/get call | Sanitized shapes, `hasAuth` boolean only | None found | Low |
| T-27 | Proxy password written to SQLite | Persistence bug | Repositories store no credentials; sanitize on write | None found | Low |
| T-28 | Proxy password in logs | Error path logs raw config | `redact()` on keys and inline `user:pass@` | Custom error strings could still embed secrets | Low |
| T-29 | Renderer invokes privileged IPC from a subframe | Compromised embedded content | Top-level-frame check + canonical app URL | W-2 `file://` prefix checks remain open | Low (accepted) |
| T-30 | Orphan encrypted secret after failed create | Create throws after `saveSecret` | None | Encrypted blob with no owner; unbounded growth | Low–Medium |
| T-31 | OS encryption unavailable → memory-only fallback | No keychain/DPAPI | In-memory map, no plaintext on disk | Secrets lost on restart (fail-safe) | Low |
| T-32 | Secret keyed only by session id | Session id predictable | Id contains 24 random bits + timestamp | Guessing requires local file access anyway | Low |

T-32 note: `generateSessionId()` uses `Date.now()` plus 3 random bytes (`session.js:17-23`). That is **not** a cryptographic identifier, and it is used as the `safeStorage` key name. Because `safeStorage` itself is the encryption boundary and an attacker needs the OS user context to decrypt, this is not a disclosure vector. It should still not be described as "unguessable".

### 5.5 Audit and honesty threats

| ID | Threat | Precondition | Existing control | Residual | Severity |
|---|---|---|---|---|---|
| T-33 | Audit reports pass for a limited posture | DNS canary only | `pass_with_limitations` exists internally | Collapsed into `AUDITED_PASS` in storage/UI | **Medium** |
| T-34 | Operator treats "verified IP" as "tab route proven" | Normal reading of the word "verified" | None | Over-trust | **Medium** |
| T-35 | Operator shares a proxy intentionally and forgets | `sharedAllowed` toggle | Flag persisted, conflict rule relaxed | Two accounts share egress | Medium (operator decision) |
| T-36 | Capacity is inferred from a 2-session test | Normal extrapolation | None | Wrong planning, instability | Medium |

---

## 6. Scenario analysis

### S-1: Same marketplace, two seller accounts

Setup: sessions S1 and S2, different manual proxies, same site, both logged in as different sellers.

What is separated: cookies, localStorage, IndexedDB, cache, service workers, HTTP auth cache, permissions, and (if proxies differ) source IP.

What is not separated: TLS fingerprint, HTTP/2 settings, User-Agent string (identical Chromium build), screen metrics, timezone, language, fonts, GPU strings, canvas/WebGL output, audio fingerprint, timing patterns. The site can correlate S1 and S2 on these alone.

Honest statement: AK Internal prevents **state** bleed and gives **route** separation. It does not prevent **device** correlation.

### S-2: Rotation while S1 is live

Setup: S1 running on a manual proxy. Operator clicks rotate. Manual provider reports unsupported, so nothing changes — correct. Now S1 is on Tor and the operator rotates: the bridge credentials change, the provider reports `rotated: true`, metadata updates, and the UI says "Circuit identity rotated". The worker's `_currentProxy` still holds the old bridge username/password. In-flight connections using the old credentials continue on the old circuit until they close.

Residual: the UI claim is ahead of the runtime for the transition window. Not a leak, but a truthfulness defect.

### S-3: Session with no proxy

Setup: operator creates a session, never opens Network, starts it. Direct connectivity, full speed, no warning beyond an audit note if they run one.

Residual: the most common real-world de-anonymization is not a broken proxy; it is **no proxy**. The product currently makes "direct" a silent default rather than an explicit choice.

### S-4: External session, site asks for notifications

Setup: external Playwright session. `clearPermissions()` runs at launch. Site requests notifications. Because there is no denial handler, the browser window can show a prompt and the operator can accept. The session now has a persistent permission in its profile.

Residual: a privacy policy that says "permissions blocked" is false for external sessions. Either implement denial or change the wording.

### S-5: Embedded session restarted five times

Setup: same profile started and stopped five times. `session.fromPath` returns the same cached `Session`; `applyEmbeddedSecurityPolicies` adds a download handler and a header handler each time. Five handlers each deny/GPC. Behaviour is still correct, but listener count grows linearly and the audit trail of "what is registered" becomes unreliable.

### S-6: Delete session, keep data

Setup: operator deletes a session to "clean up". The SQLite row and binding go away. The profile directory remains. A later session with the same display name gets a new id, so no accidental reuse — but the data is still on disk.

Residual: violates a reasonable operator expectation. Needs either purge or explicit documentation.

---

## 7. Control effectiveness summary

| Control | Effective against | Not effective against |
|---|---|---|
| Per-session profile dir | Cookie/state bleed between sessions | Device fingerprint correlation |
| Profile lock | Concurrent same-profile use | Same-user process reading disk |
| Unique proxy endpoint | Accidental shared egress | Deliberate `sharedAllowed`, NAT-level sharing |
| Fail-closed policy | Silent direct fallback when proxy dies | Sessions that never had a proxy |
| Tor `IsolateSOCKSAuth` | Circuit sharing between sessions | Exit-node reuse, device correlation |
| Embedded permission denial | Site permission acquisition | External engine (no denial handler) |
| `safeStorage` | Credentials at rest, casual disk inspection | Compromised OS user session |
| Redaction | Secrets in logs | Secrets in custom error strings not matching patterns |
| Privacy audit | Operator awareness | Over-trust when labels are too generous |

---

## 8. Evidence quality

| Claim | Source type | Quality | Notes |
|---|---|---|---|
| Profile/lock/isolation behaviour | Code inspection + integration test | High | Independently re-run |
| Fail-closed behaviour | Code + integration test | High | Dead-proxy case observed |
| `session.fromPath` returns cached session | Official Electron docs | High | Confirms handler accumulation risk |
| `setProxy` pooled-socket caveat | Official Electron docs | High | Directly supports T-12 |
| Playwright has no deny-permission API | Official Playwright docs | High | Only grant/clear documented |
| `chromiumSandbox` defaults to false | Official Playwright docs | High | T-18 |
| Tor legacy vs `<torS0X>` isolation | Tor specification | High | T-17 |
| GPC header/property parity | W3C GPC spec | High | T-23 |
| Storage partitioning scope | Privacy Sandbox docs | High | Third-party contexts only |
| Real-world correlation by fingerprint | Industry research, not re-measured here | Medium | Directionally well established; no local experiment |
| Tor exit reuse frequency | Not measured | Low | Stated conservatively |

---

## 9. Sources

| # | Source | Publisher | Date / version | Used for | Quality |
|---|---|---|---|---|---|
| S1 | Electron `session` API (`fromPath`, `setProxy`, `will-download`) | Electron | accessed 2026-12-10, Electron 45 docs | T-12, T-22 | High |
| S2 | Playwright `BrowserContext` (`clearPermissions`, `grantPermissions`, `route`) | Microsoft | accessed 2026-12-10 | T-19, T-25 | High |
| S3 | Playwright `BrowserType.launchPersistentContext` (`chromiumSandbox`, `acceptDownloads`, user data dir) | Microsoft | accessed 2026-12-10 | T-18, T-20 | High |
| S4 | Tor SOCKS extensions (stream isolation, `<torS0X>`, legacy isolation) | Tor Project | spec, accessed 2026-12-10 | T-16, T-17 | High |
| S5 | W3C Global Privacy Control (`Sec-GPC`, `navigator.globalPrivacyControl`) | W3C | Working Draft, accessed 2026-12-10 | T-23 | High |
| S6 | Storage Partitioning (Chrome 115+) | Google Privacy Sandbox | last updated 2025-06-13 | §5.1, DOC-024 | High |
| S7 | IP Protection overview | Google Privacy Sandbox | last updated 2025-10-27 | DOC-024 | High |

---

## 10. Risk acceptance and non-goals

Accepted risks (documented, not "fixed"):

- Tor exit reuse is possible; disclosed in product copy.
- A same-user local process can read profile data; OS boundary only.
- Windows directory modes are advisory.
- W-2 `file://` prefix checks remain open by design.
- No fingerprint spoofing will be added, so device-level correlation remains possible.

Explicit non-goals:

- Anonymity or untraceability claims.
- Anti-detection or platform-evasion behaviour.
- Synthetic identity generation.
- Circumventing site anti-abuse or rate limits.

---

## 11. Questions handed to Stage 3

1. Which of T-05, T-08, T-11, T-12, T-18, T-19, T-22, T-33, T-34 can be closed with additive, backward-compatible code?
2. Which require a schema migration, and is that migration genuinely necessary?
3. Which require resources not available here (live Tor binary, second OS, 5+ session benchmark)?
4. What is the minimum change set that makes the product's wording true without expanding its claims?
