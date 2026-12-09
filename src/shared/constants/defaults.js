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
