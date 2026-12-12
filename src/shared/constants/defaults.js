// Application-wide defaults. Values marked "unverified" must not be treated as
// measured performance facts - they are conservative guardrails until RA-01/RA-13
// benchmarks provide real numbers.

export const APP_NAME = 'AK Internal';

export const DEV_SERVER_URL = 'http://localhost:5173';

export const MAIN_WINDOW = Object.freeze({
  width: 1280,
  height: 800,
  minWidth: 960,
  minHeight: 600,
});

// Configurable concurrency guardrail. NOT a supported-capacity claim:
// actual session capacity is measured later (RA-01, RA-13).
export const DEFAULT_MAX_CONCURRENT_SESSIONS = 5;

// Highest concurrent session count actually measured on the development host
// (8 GB RAM, Windows 11): 2 external or 2 embedded sessions. Anything above
// this is unverified and may exhaust memory on a low-memory machine, so the
// settings UI warns and SessionManager logs a warning instead of silently
// treating the guardrail as a measured capacity.
export const VERIFIED_MAX_CONCURRENT_SESSIONS = 2;

// Hard ceiling for tabs inside one embedded browser session. Each tab is a
// separate WebContentsView renderer, so this bounds memory per session.
export const EMBEDDED_MAX_TABS = 8;
