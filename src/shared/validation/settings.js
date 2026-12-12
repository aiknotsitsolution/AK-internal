// Settings validation helpers shared between main/core and renderer.
import { DEFAULT_MAX_CONCURRENT_SESSIONS } from '../constants/defaults.js';
import { validateStartUrl } from './session.js';

export const MIN_CONCURRENT_SESSIONS = 1;
export const MAX_CONCURRENT_SESSIONS_LIMIT = 20;

export const DEFAULT_EGRESS_CHECK_URL = 'https://api.ipify.org?format=json';
export const DEFAULT_EGRESS_FALLBACK_URL = 'https://ifconfig.me/ip';
export const DEFAULT_TOR_SOCKS_PORT = 9050;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

// Numeric settings are declared once so validation and the Settings UI cannot
// drift apart. Values are read at application startup by the owning component.
export const NUMERIC_SETTING_SPECS = Object.freeze([
  {
    key: 'automationStepTimeoutMs',
    group: 'Automation',
    label: 'Step timeout (ms)',
    min: 5000,
    max: 300000,
    default: 30000,
    hint: 'Per-step automation timeout. Applies to new runs after restart.',
  },
  {
    key: 'monitoringSampleIntervalMs',
    group: 'Monitoring',
    label: 'Sample interval (ms)',
    min: 2000,
    max: 60000,
    default: 5000,
    hint: 'Resource sampling period. Applies after restart.',
  },
  {
    key: 'monitoringRetentionDays',
    group: 'Monitoring',
    label: 'History retention (days)',
    min: 1,
    max: 30,
    default: 7,
    hint: 'Resource sample age limit. Applies after restart.',
  },
  {
    key: 'monitoringMaxRowsPerSession',
    group: 'Monitoring',
    label: 'Max rows per session',
    min: 100,
    max: 20000,
    default: 2000,
    hint: 'Cap on stored samples per session. Applies after restart.',
  },
  {
    key: 'monitoringAppMemoryMb',
    group: 'Monitoring',
    label: 'App memory warning (MB)',
    min: 512,
    max: 32768,
    default: 4096,
    hint: 'Application-level memory threshold. Applies after restart.',
  },
  {
    key: 'monitoringSessionMemoryMb',
    group: 'Monitoring',
    label: 'Session memory warning (MB)',
    min: 256,
    max: 16384,
    default: 1024,
    hint: 'Per-session memory threshold. Applies after restart.',
  },
  {
    key: 'monitoringCpuPercent',
    group: 'Monitoring',
    label: 'CPU warning (%)',
    min: 10,
    max: 100,
    default: 80,
    hint: 'CPU threshold for app and session warnings. Applies after restart.',
  },
  {
    key: 'logRetentionDays',
    group: 'Logs',
    label: 'Log retention (days)',
    min: 1,
    max: 90,
    default: 14,
    hint: 'Log files older than this are pruned. Applies after restart.',
  },
  {
    key: 'logMaxTotalMb',
    group: 'Logs',
    label: 'Log size cap (MB)',
    min: 5,
    max: 1024,
    default: 50,
    hint: 'Total size cap enforced when pruning. Applies after restart.',
  },
  {
    key: 'backupRetentionCount',
    group: 'Backup (reserved)',
    label: 'Backups to keep',
    min: 1,
    max: 50,
    default: 5,
    hint: 'Reserved for the Backup & Recovery package (CF-14); validated and persisted now.',
  },
]);

const NUMERIC_SPEC_BY_KEY = new Map(NUMERIC_SETTING_SPECS.map((spec) => [spec.key, spec]));

export const DEFAULT_SETTINGS = Object.freeze({
  maxConcurrentSessions: DEFAULT_MAX_CONCURRENT_SESSIONS,
  defaultHeadless: false,
  defaultStartUrl: 'about:blank',
  egressCheckUrl: DEFAULT_EGRESS_CHECK_URL,
  egressFallbackUrl: DEFAULT_EGRESS_FALLBACK_URL,
  torExecutablePath: '',
  torSocksPort: DEFAULT_TOR_SOCKS_PORT,
  ...Object.fromEntries(NUMERIC_SETTING_SPECS.map((spec) => [spec.key, spec.default])),
  backupIncludeProfiles: false,
});

const ALLOWED_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));

/**
 * Validate a partial or full settings update object.
 * @param {unknown} input
 * @returns {{valid: boolean, value?: object, error?: string}}
 */
export function validateSettingsPatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Settings payload must be an object.' };
  }

  const out = {};
  for (const [key, rawValue] of Object.entries(input)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { valid: false, error: `Unknown setting key "${key}".` };
    }

    const numericSpec = NUMERIC_SPEC_BY_KEY.get(key);
    if (numericSpec) {
      const num = typeof rawValue === 'number' ? rawValue : Number(rawValue);
      if (!Number.isInteger(num) || num < numericSpec.min || num > numericSpec.max) {
        return {
          valid: false,
          error: `${numericSpec.label} must be an integer between ${numericSpec.min} and ${numericSpec.max}.`,
        };
      }
      out[key] = num;
      continue;
    }

    if (key === 'backupIncludeProfiles') {
      if (typeof rawValue !== 'boolean') {
        return { valid: false, error: 'Backup profile inclusion must be a boolean.' };
      }
      out.backupIncludeProfiles = rawValue;
      continue;
    }

    if (key === 'maxConcurrentSessions') {
      const num = typeof rawValue === 'number' ? rawValue : Number(rawValue);
      if (
        !Number.isInteger(num) ||
        num < MIN_CONCURRENT_SESSIONS ||
        num > MAX_CONCURRENT_SESSIONS_LIMIT
      ) {
        return {
          valid: false,
          error: `Maximum concurrent sessions must be an integer between ${MIN_CONCURRENT_SESSIONS} and ${MAX_CONCURRENT_SESSIONS_LIMIT}.`,
        };
      }
      out.maxConcurrentSessions = num;
    } else if (key === 'defaultHeadless') {
      if (typeof rawValue !== 'boolean') {
        return { valid: false, error: 'Default headless setting must be a boolean.' };
      }
      out.defaultHeadless = rawValue;
    } else if (key === 'defaultStartUrl') {
      const urlCheck = validateStartUrl(rawValue);
      if (!urlCheck.valid) {
        return { valid: false, error: urlCheck.error };
      }
      out.defaultStartUrl = urlCheck.value;
    } else if (key === 'egressCheckUrl' || key === 'egressFallbackUrl') {
      const urlCheck = validateStartUrl(rawValue);
      if (!urlCheck.valid || urlCheck.value === 'about:blank') {
        return {
          valid: false,
          error: `${key} must be a valid http:// or https:// URL.`,
        };
      }
      out[key] = urlCheck.value;
    } else if (key === 'torExecutablePath') {
      if (typeof rawValue !== 'string' || rawValue.length > 512 || CONTROL_CHAR_RE.test(rawValue)) {
        return {
          valid: false,
          error: 'Tor executable path must be a valid path string under 512 characters.',
        };
      }
      out.torExecutablePath = rawValue.trim();
    } else if (key === 'torSocksPort') {
      const port = typeof rawValue === 'number' ? rawValue : Number(rawValue);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        return {
          valid: false,
          error: 'Tor SOCKS port must be an integer between 1024 and 65535.',
        };
      }
      out.torSocksPort = port;
    }
  }

  if (Object.keys(out).length === 0) {
    return { valid: false, error: 'At least one valid setting must be provided.' };
  }

  return { valid: true, value: out };
}
