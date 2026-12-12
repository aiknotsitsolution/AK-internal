# AK Internal — CF-11 Implementation and Testing Report

**Document ID:** DOC-040
**Version:** v1.0
**Date:** 11-12-2026
**Project:** `E:\AIknotsit-Office-Work\Ak-Internal`
**Baseline:** branch `master`, HEAD `5629e38`; all pre-existing uncommitted work preserved
**Roadmap reference:** `docs/audits/AK_Internal_Application_Completion_Roadmap.md` (DOC-030), CF-11
**Scope:** Monitoring & Resource only. No unrelated features.

---

## 1. Summary

CF-11 is implemented, developer-tested and automated-tested.

| Work package | Change | Result |
|---|---|---|
| CF-11 | Schema v8: `resource_samples`, `session_events` | Implemented + migration tested |
| CF-11 | Resource sampler from Electron process metrics | Implemented + 6 unit tests |
| CF-11 | Per-session CPU/RAM/process attribution | Implemented; external processes reported honestly as unavailable |
| CF-11 | Threshold warnings | Implemented + tested |
| CF-11 | Retention (age + rows per session) | Implemented + tested |
| CF-11 | 5 s sampling loop, IPC and Monitoring page | Implemented; UI not automated |
| CF-11 | Overhead measured against the <2% target | Measured 0.13 ms/sample -> ~0.0026% |

Verification gate: **ESLint clean**, **51 test files / 250 tests pass** (was 49 / 240),
production build succeeds, Electron smoke `ok: true`, embedded Electron E2E
**31 PASS / 0 FAIL / 1 BLOCKED** (was 30 PASS / 0 FAIL / 1 BLOCKED).

---

## 2. Requirements audit (DOC-030 M-10)

DOC-030 acceptance criteria:

> Per-session CPU/RAM/process count sampled; history retained; dashboard and
> threshold warnings; overhead measured (<2% target).

| Criterion | Implementation |
|---|---|
| Per-session CPU/RAM/process sampled | Electron metrics matched by the session's runtime PID; process count is the matched entry count |
| History retained | `resource_samples` with 7-day / 2000-row-per-session retention |
| Dashboard | Monitoring page: app card, session cards, history table and threshold events |
| Threshold warnings | App and per-session CPU/memory thresholds, stored as `session_events` |
| Overhead measured | 0.13 ms average per sample (50 sessions, 200 processes) = ~0.0026% of a 5 s interval |

---

## 3. Implementation

### 3.1 Storage (schema v8)

**Files:** `src/core/storage/schema.js`,
`src/core/storage/repositories/monitoringRepository.js`, `src/core/storage/index.js`

- `resource_samples` stores measured values only: CPU percent, memory bytes, process
  count, source (`electron`, `inactive`, `unavailable`, `unavailable-external`) and a note.
  Unmeasurable values are NULL.
- `session_events` stores threshold warnings with severity and message.
- Indexes support per-session/time lookups and pruning.
- `pruneToLimitPerSession` uses a window function to keep the newest rows per session.

### 3.2 Sampler

**File:** `src/core/monitoring/resourceSampler.js`

- Aggregates `app.getAppMetrics()` into app CPU (sum, approximate), working-set memory
  and process count.
- For each session: reads the runtime health PID and matches it against the Electron
  metrics. A match yields real CPU/RAM and a process count of 1 with a note that other
  Electron processes are in app totals.
- An external Chromium PID is not in Electron's metrics, so it is reported as
  `unavailable-external` with liveness and an explanation - never a fabricated number.
- A stopped session is `inactive`; a running session without a PID explains why.
- Threshold evaluation produces structured warnings (app and session, CPU and memory).

### 3.3 MonitoringManager

**File:** `src/core/monitoring/monitoringManager.js`

- `sampleAndStore()` persists every session sample and every threshold warning.
- `prune()` removes rows older than 7 days and caps each session at 2000 rows.
- `getSnapshot`, `getHistory(sessionId)` and `listEvents` feed the UI.
- Pruning runs every 60 samples (about 5 minutes).

### 3.4 Runtime, IPC and UI

- `src/main/index.js` builds the sampler with `app.getAppMetrics()`, SessionManager
  health and a process-liveness check, samples immediately and every 5 s, and clears the
  interval on quit.
- Three validated channels: `monitoring:snapshot`, `monitoring:history`,
  `monitoring:events` (session ID and limit validation).
- `useMonitoring` polls every 3 s; the new **Monitoring** route shows the app card with
  thresholds and warnings, clickable session cards, the stored history of the selected
  session and the threshold events.

---

## 4. Security and honesty properties

- No synthetic metrics: unmeasurable values are NULL with a reason.
- Metric data stays local; no page content, URLs or credentials are stored in samples.
- Threshold messages contain only the session name and measured values.
- IPC inputs are validated (session ID, bounded limits).
- History is pruned by age and size to bound disk growth.

---

## 5. Files changed

| File | Type | Purpose |
|---|---|---|
| `src/core/storage/schema.js` | Source | Schema v8 migration |
| `src/core/storage/repositories/monitoringRepository.js` | Source (new) | Samples and events |
| `src/core/storage/index.js` | Source | Expose repositories |
| `src/core/monitoring/resourceSampler.js` | Source (new) | Metric attribution and thresholds |
| `src/core/monitoring/monitoringManager.js` | Source (new) | Persistence and retention |
| `src/main/index.js` | Main | Sampler wiring + 5 s loop |
| `src/main/ipc/index.js` | Main | Three monitoring channels |
| `src/preload/index.cjs` | Bridge | Monitoring methods |
| `src/renderer/services/api.js` | Bridge | Monitoring wrappers |
| `src/renderer/hooks/useMonitoring.js` | UI (new) | Snapshot/history/events polling |
| `src/renderer/pages/MonitoringPage.jsx` + `.module.css` | UI (new) | Dashboard |
| `src/renderer/app/routes.jsx` | UI | Monitoring route |
| `src/shared/constants/ipcChannels.json` | Config | Three channels |
| `tests/unit/resourceSampler.test.js` | Test (new) | 6 tests incl. overhead benchmark |
| `tests/integration/monitoringLifecycle.test.js` | Test (new) | 4 tests (schema, retention, events, restart) |
| `tests/integration/queueLifecycle.test.js` | Test | Schema assertion version-tolerant |
| `tests/e2e/embedded/main.js` | Test | E2E-29 real sampling |

---

## 6. Testing evidence

### 6.1 Developer testing

- `resourceSampler` (6) and `monitoringLifecycle` (4) pass.
- The embedded screenshot step in E2E-26 intermittently failed with Electron's
  `UnknownVizError`; the adapter now retries a bounded number of times before failing.

### 6.2 Automated testing

| Check | Result |
|---|---|
| Full Vitest suite | **51 files / 250 tests passed** |
| ESLint | exit 0, no findings |
| Production build (`vite build`) | success |
| Electron smoke (`--smoke-test`, sandboxed app data) | `ok: true`, `nodeExposed: false`, `requireExposed: false` |
| Embedded Electron E2E | **31 PASS / 0 FAIL / 1 BLOCKED**, exit 0 |

### 6.3 Overhead measurement

- Synthetic load: 50 sessions, 200 processes, 200 measured iterations after warm-up.
- **Average sample cost: 0.13 ms** -> at one sample every 5 s that is **~0.0026% CPU**
  overhead, far below the 2% target. (The unit test asserts the same bound.)
- Real runtime E2E-29: 5 Electron processes, embedded session sampled from real metrics
  (about 64 MB working set), 1 row persisted, sample cost 5 ms in that run.

---

## 7. Remaining limitations

1. External Playwright Chromium CPU/RAM are not exposed by Electron's metrics; they are
   shown as `n/a` with liveness only. Process-tree sampling would need an OS-specific
   helper or a new dependency (deferred, D-33).
2. Process count is the matched active-tab process only; other Electron processes appear
   in app totals, not per session.
3. CPU is a sum of per-process readings and is approximate.
4. Thresholds are fixed defaults; the Settings UI is CF-13. Warnings are single-sample, not
   sustained-over-time.
5. No charts or CSV export yet; history is a table.
6. The Monitoring UI is not covered by an automated renderer test (CF-16).
7. `session_events` currently holds threshold events only.
8. Trusted-certificate HTTPS remains BLOCKED; the geolocation callback stays pending;
   capacity above 2 sessions is unmeasured; Windows 11 only.

---

## 8. Documentation and tracking updates

- This report is **DOC-040**, registered in `docs/Document_Register.xlsx` (v2.13; v2.12
  archived).
- `docs/audits/AK_Internal_Embedded_Browser_E2E_Report.md` (DOC-029) moves to **v1.9**.
- The project workbook is updated across history, Overview, Feature Tracker, Roadmap,
  testing tabs, Risks, Decisions, Release Readiness and Dashboard.

---

## 9. Git state

No commit, push, reset, clean, checkout, staging or branch switch was performed. The
repository remains on `master` at `5629e38`; all pre-existing work is preserved.

---

## 10. Next step

Awaiting owner approval of CF-11. The next roadmap package is **CF-12** (Logs &
Diagnostics) and has not been started.
