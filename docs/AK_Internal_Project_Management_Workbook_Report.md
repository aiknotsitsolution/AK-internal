# AK Internal — Project Management Workbook Report

**Date:** 11-12-2026
**Workbook:** `docs/AK_Internal_Complete_Project_Management.xlsx`
**Supporting report:** this file (`docs/AK_Internal_Project_Management_Workbook_Report.md`)
**Source changes:** none. No application code, existing report, register or tracker was modified.

---

## 1. What was created

One Excel workbook with **15 worksheets**: a live Dashboard plus the 14 required tabs.

| # | Worksheet | Contents |
|---|---|---|
| 0 | Dashboard | Formula-driven counts (features, roadmap, tests, security, release), latest test run, completion estimate, status legend, update rules |
| 1 | 01 Project Overview | Purpose, dates, objectives, scope, stack, architecture, target OS, verified vs unverified capabilities, blockers, completion estimate and assumptions |
| 2 | 02 08-12-2026 | Day-one record: concept, stack research, foundation, security defaults, documentation system |
| 3 | 03 09-12-2026 | Cross-platform decisions, browser architecture, SQLite driver, W-2 origin/IPC, storage, embedded POC, DOC-005 corruption |
| 4 | 04 10-12-2026 | Network/proxy, Tor adapter, Privacy Manager, multi-session privacy documents, independent review, P0 lifecycle fixes, two-session and proxy tests, WebRTC investigation/fix |
| 5 | 05 11-12-2026 Plan | Today's completed P0 items with evidence, blocked smoke test, pending P1 items, approved decisions, dependencies |
| 6 | 06 Feature Tracker | 22 feature areas with implementation status, estimated completion, completed/remaining work, pros/cons, dependencies, testing status, priority, expected date, evidence |
| 7 | 07 Pending Work & Roadmap | P0-P3 and deferred tasks with dependencies, effort days, estimated dates, status, outcome, blockers, timeline summary |
| 8 | 08 Developer Testing | 15 test records across unit, integration, IPC, database, browser, lifecycle, network, security, error handling, performance and regression |
| 9 | 09 Automation Testing | 13 automation rows distinguished as implemented/passing, partial, missing or manual-only, plus the recorded test-count history |
| 10 | 10 Manual & Real-World | 16 records: two-session test, proxy verification, IP checks, WebRTC, DNS, fail-closed, recovery, resources, embedded vs external, Windows/Linux, permissions, restart lock |
| 11 | 11 Advantages & Risks | 12 architecture/feature items with advantages, disadvantages, security, performance, memory, maintenance, operational limits, risks and mitigations |
| 12 | 12 Security & Audit | F-01..F-17 reconciliation, key threats and mitigations, security testing still required, overall readiness |
| 13 | 13 Project Decisions | D-01..D-26 from the Research Tracker plus P0-D1..P0-D5 approved on 11-12-2026 |
| 14 | 14 Release Readiness | Windows 11/10, Ubuntu, Debian, packaging, installer, signing, auto-update, packaged CSP, backup, release docs, acceptance criteria, performance, security |

---

## 2. Formatting and usability

- Professional restrained palette: deep navy titles, blue table headers, teal section bars; status colours only where they carry meaning.
- Frozen header rows and Excel auto-filters on every data table.
- Column widths tuned per table; long text wrapped; row heights estimated from wrapped content.
- Conditional formatting for status and priority (green = verified, amber = partial, grey = pending/not implemented, orange = blocked, red = open/failed, blue = accepted/manual-only).
- Date format **DD-MM-YYYY** everywhere (85 real date cells verified).
- 26 Dashboard formulas (`COUNTIF` / `COUNTA`) so summary counts update when the tabs are edited; full recalculation on open is enabled.
- Tab colours group the workbook: history (slate), roadmap/features (blue), testing (violet), security/release (red), decisions (teal).

---

## 3. Accuracy and evidence

- Content is drawn from the actual current source tree, the Document Register and Research Tracker, and the audit/research reports produced across the project (including the master remaining-work audit, independent security review, P0 lifecycle/gaps reports, two-session test, network verification and WebRTC reports).
- Implementation status and testing status are kept in separate columns.
- Every completion percentage and future date is labelled an **estimate**, not a measurement or commitment.
- Verified, partial, blocked, not-implemented and manual-only work are recorded distinctly; mocked tests are not counted as real browser runtime verification.
- No passwords, cookies, tokens or proxy credentials are included.

---

## 4. Verification performed

- Workbook reopened with openpyxl: 15 expected sheets in order.
- Every data sheet has freeze panes, filters, column widths and wrapped text.
- Dashboard references all seven summary source sheets; all 26 formulas reference existing sheets and valid ranges.
- 85 date cells, all formatted DD-MM-YYYY.
- Conditional formatting present on every status/priority tab.
- Dashboard criteria evaluated against the data: 22 features (3 verified, 11 partial, 7 not implemented, 1 blocked), 17 security findings (3 fixed, 5 partial, 1 accepted, 8 open).
- No credential-like text found.
- Result: **no verification problems**.

---

## 5. How to maintain

1. Append to the dated history tab after each working day; never rewrite a past day.
2. Update Feature Tracker implementation status and testing status separately.
3. Move Roadmap statuses (`Pending` / `Blocked` / `Done` / `Deferred`); the Dashboard recalculates.
4. Record each test run with its evidence and keep manual vs automated separate.
5. Reconcile Security findings only when code and test evidence exist.
6. Keep DD-MM-YYYY dates and mark every estimate as an estimate.
7. Keep the workbook in `docs/` and archive a copy when it changes substantially.

---

## 6. Current project status snapshot

- Foundation, session isolation, SQLite v3, proxy/Tor adapters, Privacy Manager and the Electron security baseline are implemented.
- P0 lifecycle, WebRTC switch, headless full-Chromium policy, direct-start confirmation, profile purge, permission prompt auto-deny and egress honesty are implemented on 11-12-2026.
- Full automated suite: **35 files / 142 tests passing**; ESLint clean; production build succeeds.
- Electron smoke test is currently **blocked** by a running AK Internal instance holding the single-instance lock.
- Verified capacity: **2 external sessions**; 3/5/10/100 are unverified.
- Still missing: Account Manager, Automation Engine, Task Queue/Scheduler, Monitoring dashboard, Logs viewer, Backup/Recovery, packaging/signing/auto-update, Windows 10/Linux runtime, live Tor verification, DNS canary, embedded Electron E2E.

**Estimated remaining work:** ~82 working days for the identified P1-P3 items (P1 24, P2 37, P3 21), excluding deferred paid/hardware work. Best-case completion estimate 15-04-2027; conservative estimate 31-07-2027. Both are estimates.

---

## 7. Git state

No Git operation was performed. The repository remains on `master` at `5629e38`; all pre-existing uncommitted work is preserved. Only the two documentation files named above were added.
