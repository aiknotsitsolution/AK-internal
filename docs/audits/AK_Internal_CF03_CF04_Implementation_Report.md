# AK Internal — CF-03 & CF-04 Implementation and Testing Report

**Document ID:** DOC-032
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-03 and CF-04
**Scope:** embedded multi-tab browser and external browser completion only. No unrelated features.

---

## 1. Summary

CF-03 and CF-04 are implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-03 | Multi-tab embedded browser (tab strip, per-tab history, select/close, open) | Implemented + tested |
| CF-03 | Crash isolation: one crashed tab does not end the session | Implemented + tested in real Electron |
| CF-03 | Tab validation, IPC allow-list entries and SessionManager delegation | Implemented + tested |
| CF-04 | External permission matrix recorded (no permission ever granted) | Recorded + tested |
| CF-04 | Download policy enforced on every page and counted in health | Implemented + tested |
| CF-04 | Runtime health / last-error reporting through IPC and the Running Sessions UI | Implemented + tested |

Verification gate: **ESLint clean**, **38 test files / 157 tests pass** (was 36 / 147),
production build succeeds, Electron smoke `ok: true`, Embedded Electron E2E
**21 PASS / 0 FAIL / 1 BLOCKED** (was 17 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. CF-03 — Embedded multi-tab

### 2.1 Worker tab model

**File:** `src/main/browser/embeddedWebContentsWorker.js`

- Every tab is its own `WebContentsView` with its own renderer and navigation
  history, sharing the session's persistent Electron `Session` so cookies and
  storage behave like one browser profile.
- `_tabs` is the tab registry; `_activeTabId` is the only visible/interactive
  tab. Bounds and visibility are stored and re-applied when the active tab
  changes.
- New public methods: `openTab(url?)`, `selectTab(tabId)`, `closeTab(tabId)`.
- `getNavigationState()` now returns the active tab's state plus
  `activeTabId` and a `tabs[]` summary (`id`, `title`, `url`, `isLoading`,
  `crashed`, `isActive`).
- The last tab cannot be closed; the session must be stopped instead.
- A hard ceiling of `EMBEDDED_MAX_TABS = 8` bounds memory per session.

### 2.2 Crash isolation

- `render-process-gone` marks only that tab `crashed` with a redacted, actionable
  error. Other tabs keep working and the session stays `running`.
- Only when every tab is dead does the worker clean up and emit an unexpected
  exit, preserving the honest `error` mapping from CF-01.
- `reload()` is the recovery path for a crashed tab; Chromium recreates the
  renderer.

### 2.3 Lifecycle, security and compatibility

- Each tab receives the same sandboxed web preferences
  (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`,
  `webSecurity: true`, no preload), WebRTC policy and embedded security policies
  (popup denial, webview denial, http/https navigation and redirect policy).
- Proxy authentication, fail-closed navigation blocking, `did-fail-load`
  reporting and proxy-blocked state are handled per tab.
- The `_view` accessor now returns the active tab's view, so existing tests and
  harness code keep working unchanged.
- Closing the session disposes every tab and its `WebContents`.

### 2.4 IPC and renderer

- New allow-listed channels: `embedded:tabOpen`, `embedded:tabSelect`,
  `embedded:tabClose`, mirrored in `src/shared/constants/ipcChannels.json`,
  the preload bridge and the main-process handlers (sender validated).
- `SessionManager` validates the tab ID (`validateEmbeddedTabId`, strict
  `tab-<number>` format) before delegating to the worker.
- `useEmbeddedBrowser` gains `openTab`, `selectTab`, `closeTab`.
- `EmbeddedBrowserPanel` renders a tab strip with title, loading dot, crashed
  state, per-tab close (hidden for the last tab) and a `+ Tab` button that is
  disabled at the ceiling.

---

## 3. CF-04 — External browser completion

### 3.1 Permission matrix

**Test:** `tests/integration/externalBrowserCompletion.test.js` (real bundled
Chromium, `--deny-permission-prompts`).

Recorded matrix (evidence file `%TEMP%\ak-permission-matrix.json`):

| API | Permission state | Attempt outcome |
|---|---|---|
| notifications | prompt | **denied** |
| geolocation | prompt | **error:1** |
| camera | prompt | **error:NotAllowedError** |
| microphone | prompt | **error:NotAllowedError** |
| clipboard-read | prompt | **error:NotAllowedError** |
| midi | prompt | not exercised |

The invariant is asserted for every entry: **nothing is ever granted**. The
permission state stays `prompt` for most APIs even though the request is
auto-denied, so the product does not claim that Chromium reports `denied` for
all of them.

`permissionAudit.js` now distinguishes:
- `externalVerifiedDenyApis`: notifications, geolocation (an actual denial);
- `externalMatrixNeverGrantedApis`: notifications, geolocation, camera,
  microphone, clipboard-read ("never granted" is weaker than "denied", because
  `NotAllowedError` can have non-policy causes).

### 3.2 Download policy

**File:** `src/core/browser-manager/localPlaywrightWorker.js`

- `_attachPagePolicy()` is attached to every existing page and every new page
  (including popups).
- When `restrictDownloads` is on, a download is cancelled immediately, counted,
  and logged with the redacted URL. When the policy is off, the attempt is
  counted as allowed.
- Health exposes `restrictDownloads` and
  `downloads: { blocked, allowed, lastAt, lastUrl }`.
- The integration test triggers downloads on two separate pages, asserts
  `blocked >= 2`, `allowed = 0`, and that no downloaded file exists.

### 3.3 Health and last-error reporting

- `LocalPlaywrightWorker.getHealth()` now returns `lastError`, `launchedAt`,
  `permissionPromptAutoDeny`, `restrictDownloads` and the download counters in
  addition to the existing fields.
- `SessionManager.getRuntimeHealth(sessionId)` returns a sanitized snapshot
  (mode, running, pid, WebRTC policy, proxy-blocked reason, last error, launch
  time, permission auto-deny, download policy/counters, tab count, active tab).
- New allow-listed channel `sessions:health` with sender validation.
- Running Sessions polls health every 4 s for running cards and shows WebRTC
  policy, blocked/allowed downloads, proxy state and last error on external cards.
- Page crashes set `lastError` without ending the session.

---

## 4. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/main/browser/embeddedWebContentsWorker.js` | Source | Multi-tab model, crash isolation, tab lifecycle |
| `src/core/session-manager/sessionManager.js` | Source | Tab delegation/validation, `getRuntimeHealth` |
| `src/core/browser-manager/localPlaywrightWorker.js` | Source | Download policy, health, last error |
| `src/core/privacy-manager/checks/permissionAudit.js` | Source | Honest permission matrix fields |
| `src/shared/constants/defaults.js` | Source | `EMBEDDED_MAX_TABS` |
| `src/shared/validation/embedded.js` | Source | `validateEmbeddedTabId` |
| `src/shared/constants/ipcChannels.json` | Config | Tab and health channels |
| `src/preload/index.cjs` | Bridge | Tab and health methods |
| `src/main/ipc/index.js` | Main | Handlers for tab and health channels |
| `src/renderer/hooks/useEmbeddedBrowser.js` | UI | Tab actions |
| `src/renderer/hooks/useSessions.js` | UI | Health fetch |
| `src/renderer/components/EmbeddedBrowserPanel.jsx` + `.module.css` | UI | Tab strip |
| `src/renderer/pages/RunningSessionsPage.jsx` | UI | Tab wiring, health polling/display |
| `tests/unit/embeddedMultiTab.test.js` | Test (new) | Tab lifecycle, ceiling, crash isolation, reload recovery |
| `tests/unit/embeddedValidation.test.js` | Test | Tab ID validation and delegation |
| `tests/integration/externalBrowserCompletion.test.js` | Test (new) | Permission matrix, downloads, health |
| `tests/e2e/embedded/main.js` | Test | E2E-18/19/19b/20 scenarios |

No schema change was required. No secret-handling code was touched.

---

## 5. Testing evidence

### 5.1 Developer testing

- Targeted embedded worker suite: `embeddedMultiTab`, `embeddedValidation`,
  `embeddedWebRtcPolicy`, `embeddedPolicyIdempotency`, `sessionTransitionGuard`,
  `sessionManager`, `sessionLifecycleCompletion` — all passed.
- Targeted CF-04 integration run: 2 tests passed (permission matrix, download
  policy + health).
- IPC parity test passed for the new channels.

### 5.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **38 files / 157 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `hasApi: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **21 PASS / 0 FAIL / 1 BLOCKED**, exit code 0 |

### 5.3 Real browser testing

- Embedded E2E in real Electron: two embedded sessions, real external Playwright
  session, local HTTP site, authenticated proxy and STUN server.
  - E2E-18: two tabs with independent URLs/history and exactly one active.
  - E2E-19: `forcefullyCrashRenderer()` on one tab; the other tab navigated
    successfully and the session stayed `running`.
  - E2E-19b: closing the crashed tab left the session usable.
  - E2E-20: external health snapshot plus a real download blocked and counted.
- External permission matrix and download policy ran against the bundled
  Chromium 156.

---

## 6. Remaining limitations

1. Trusted-certificate embedded HTTPS remains untested (BLOCKED); certificate
   validation was not weakened.
2. The embedded geolocation error callback stays pending on this Electron
   build; state is `denied` and no position is granted.
3. Tabs share one profile by design; tab isolation is renderer/history
   isolation, not storage isolation (that is per session).
4. External permission states remain `prompt` for most APIs even when requests
   are auto-denied; only notifications and geolocation are verified denials.
5. Capacity above 2 sessions is still unmeasured (CF-17).
6. Windows 11 only; Windows 10 and Linux remain untested.
7. The E2E harness is command-invoked and CI-ready but not wired into a CI
   pipeline.
8. Embedded tab count is capped at 8 and this ceiling is not yet benchmarked.

---

## 7. Documentation and tracking updates

- This report created as **DOC-032** and registered in `docs/Document_Register.xlsx`
  (register v2.5; v2.4 archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moved to
  **v1.2** with the CF-03/CF-04 re-run; earlier sections are retained.
- `docs/AK_Internal_Complete_Project_Management.xlsx` updated across the dated
  history, Overview, Feature Tracker, Roadmap, testing tabs, Risks, Security &
  Audit, Decisions, Release Readiness and Dashboard.
- `README.md` updated for multi-tab embedded browsing.

---

## 8. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed.
The repository remains on `master` at `5629e38`; all pre-existing work is
preserved.

---

## 9. Next step

Awaiting owner approval of CF-03/CF-04. The next roadmap package is **CF-05**
(profile management completion); it has not been started.
