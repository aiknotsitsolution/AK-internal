# Phase 4 Tor Integration (`TorService`, `TorProvider` & `TorSocksBridge`)

**Document ID:** DOC-018  
**Version:** v1.0  
**Date:** 2026-12-10  
**Target Runtime Status:** Windows 11 Architecture + Loopback SOCKS5 Stream-Isolation E2E Verified (Local `tor.exe` binary not pre-installed on dev host)

---

## 1. Design Constraints & Safety Rules

- **Optional Runtime:** Tor is never required to start AK Internal.
- **No Unapproved Downloads or OS Edits:** AK Internal never downloads Tor binaries automatically and never modifies system `PATH`, Windows Registry, Windows Firewall, or system-wide proxy settings.
- **No Exposed Control Port:** Generated `torrc` explicitly enforces `ControlPort 0` and binds SOCKS strictly to loopback `127.0.0.1:<torSocksPort>` (default `9050`).

---

## 2. Operating Modes

| Mode | Identifier | Implementation Status | Behavior |
|---|---|---|---|
| **Mode A — Shared Tor Service** | `torMode: 'shared'` | **Implemented (Primary)** | One shared local loopback Tor daemon with `IsolateSOCKSAuth`. Each browser session gets unique RFC 1929 SOCKS5 `(username, password)` stored in `safeStorage`. Reference-counted consumers ensure stopping Session A does not stop Tor while Session B uses it. |
| **Mode B — Dedicated Tor Instance** | `torMode: 'dedicated'` | **Interface Guarded (Future)** | Explicit provider validation rejects auto-spawning multiple Tor daemons on the `8 GB` host to prevent memory exhaustion, preserving `validateTorConfig()` / UI contract for higher-RAM deployments. |

---

## 3. Loopback HTTP-CONNECT → SOCKS5h Bridge (`TorSocksBridge`)

Upstream Chromium and Playwright desktop builds do not reliably pass RFC 1929 `username`/`password` credentials when configured directly with `socks5://`. Without credentials, a Shared Tor listener cannot enforce `IsolateSOCKSAuth` per session.

**Solution (`src/core/proxy-manager/providers/torSocksBridge.js`):**
1. Each active Tor browser session spins up a lightweight loopback HTTP proxy (`127.0.0.1:<ephemeralPort>`) authenticated with a per-session random HTTP Basic secret.
2. Chromium connects to `http://127.0.0.1:<ephemeralPort>` cleanly in both **Embedded (`WebContentsView`)** and **External (`Playwright`)** modes.
3. Every `CONNECT` tunnel and plain HTTP request is relayed through `openSocks5Tunnel()` (`proxyTransport.js`) directly to Tor `127.0.0.1:<torSocksPort>` with domain name resolution (`ATYP 0x03`, remote Tor DNS) and that session's unique RFC 1929 SOCKS5 `(username, password)`.
4. `ProxyRotationManager` supports single-session Tor identity rotation (`TorProvider.rotateProxy`) by regenerating only that session's SOCKS5 credentials and updating its bridge without disrupting any other session.

---

## 4. Honest Limitations

1. Tor exit IPs are **volunteer exit relays**, not residential IPs.
2. Tor connections have higher latency and many target websites throttle or challenge exit nodes.
3. **Separate SOCKS5 stream-isolation credentials separate circuits, NOT exit IPs** — two sessions may still share an exit relay IP, so `EgressVerifier` always compares observed IPs honestly.
4. No external Tor binary (`tor.exe`) was present on the Win11 test host; daemon lifecycle, missing-binary error reporting, reference-counting, HTTP→SOCKS5h bridging, Playwright/Embedded Chromium routing, and single-session rotation were verified using controlled local RFC 1929 SOCKS5 test infrastructure and mock `TorService` runners.
