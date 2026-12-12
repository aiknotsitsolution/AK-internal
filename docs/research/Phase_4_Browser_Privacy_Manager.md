# Phase 4C — Browser Privacy Manager

**Document ID:** DOC-019  
**Version:** v1.0  
**Date:** 2026-12-10  
**Module:** `src/core/privacy-manager/` + `src/core/storage/repositories/privacyRepository.js` (SQLite schema v3)

---

## 1. Architecture & Policy Model

The **Browser Privacy Manager** (`PrivacyManager`) operates alongside `ProxyManager` so network routing and browser-level privacy remain independent, modular responsibilities.

### Default Per-Session Policy (`DEFAULT_PRIVACY_POLICY` in `privacyPolicy.js`)

| Field | Default | Purpose |
|---|---|---|
| `blockPermissions` | `true` | Deny camera, microphone, geolocation, notifications, clipboard by default |
| `restrictDownloads` | `true` | Block silent/unexpected file downloads onto disk in Embedded & Playwright contexts |
| `isolateStorage` | `true` | Enforce per-session cookie, `localStorage`, `indexedDB`, and cache directories |
| `webRtcPolicy` | `'disable_non_proxied_udp'` | Prevent non-proxied UDP WebRTC ICE leaks |
| `sendGlobalPrivacyControl` | `true` | Send consistent standard `Sec-GPC: 1` header |
| `randomizeFingerprint` | `false` *(Locked)* | **Explicitly rejects `true`** — favors uniform standard settings over noisy/distinctive spoofing |

---

## 2. Engine Integration

- **Embedded (`EmbeddedWebContentsWorker` + `src/main/security/permissions.js`):**
  - Applies `wc.setWebRTCIPHandlingPolicy(privacyOptions.webRtcPolicy)`.
  - Enforces permission denial, popup window denial (`setWindowOpenHandler deny`), `will-download` prevention when `restrictDownloads === true`, and `Sec-GPC: 1` header injection via `embSession.webRequest.onBeforeSendHeaders`.
  - Uses dedicated `session.fromPath(embeddedProfilesDir/<profileId>)` directories.
- **External (`LocalPlaywrightWorker`):**
  - Passes `--force-webrtc-ip-handling-policy=<policy>`, `acceptDownloads`, `extraHTTPHeaders: { 'Sec-GPC': '1' }`, calls `context.clearPermissions()`, and cancels unexpected downloads via `page.on('download')`.
  - Uses isolated persistent `profiles/<profileId>` directories (strictly separated from Embedded profiles).

---

## 3. Diagnostics & Fingerprint Surface Reporting (`privacyDiagnostics.js`)

`SessionManager.runSessionPrivacyAudit(sessionId)` runs four discrete audits and stores a sanitized snapshot in SQLite table `privacy_profiles`:
1. **`permissionAudit.js`**: Confirms permission denials, download restrictions, and popup blocking posture.
2. **`storageIsolationAudit.js`**: Confirms unique `profileId`, isolated cookies/`localStorage`/`indexedDB`/cache roots, and distinct Embedded vs External paths.
3. **`webrtcAudit.js`**: Compares configured vs active runtime worker WebRTC policy.
4. **`networkExposureAudit.js`**: Inspects sanitized proxy/Tor binding, fail-closed status, DNS posture, and shared-IP flags.
5. **Fingerprint Surface Disclosure**: Explicitly documents status across `WebRTC`, `Canvas`, `WebGL`, `Audio`, `Fonts`, `Screen`, `Timezone`, `Language`, and `Capabilities/GPC` without claiming fingerprint invisibility.
