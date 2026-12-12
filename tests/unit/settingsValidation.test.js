import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SETTINGS,
  NUMERIC_SETTING_SPECS,
  validateSettingsPatch,
} from '../../src/shared/validation/settings.js';

describe('Expanded settings validation', () => {
  it('declares every numeric spec in the defaults', () => {
    for (const spec of NUMERIC_SETTING_SPECS) {
      expect(DEFAULT_SETTINGS[spec.key], spec.key).toBe(spec.default);
      expect(spec.max).toBeGreaterThan(spec.min);
    }
    expect(Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, 'backupIncludeProfiles')).toBe(true);
  });

  it('accepts each numeric setting at its bounds', () => {
    for (const spec of NUMERIC_SETTING_SPECS) {
      for (const value of [spec.min, spec.max]) {
        const result = validateSettingsPatch({ [spec.key]: value });
        expect(result.valid, `${spec.key}=${value}`).toBe(true);
        expect(result.value[spec.key]).toBe(value);
      }
    }
  });

  it('rejects out-of-range, non-integer and non-numeric values', () => {
    for (const spec of NUMERIC_SETTING_SPECS) {
      expect(validateSettingsPatch({ [spec.key]: spec.min - 1 }).valid, spec.key).toBe(false);
      expect(validateSettingsPatch({ [spec.key]: spec.max + 1 }).valid, spec.key).toBe(false);
      expect(validateSettingsPatch({ [spec.key]: 1.5 }).valid, spec.key).toBe(false);
      expect(validateSettingsPatch({ [spec.key]: 'abc' }).valid, spec.key).toBe(false);
    }
  });

  it('validates the backup profile flag', () => {
    expect(validateSettingsPatch({ backupIncludeProfiles: true }).value).toEqual({
      backupIncludeProfiles: true,
    });
    expect(validateSettingsPatch({ backupIncludeProfiles: 'yes' }).valid).toBe(false);
  });

  it('still validates the original keys and rejects unknown keys', () => {
    expect(validateSettingsPatch({ maxConcurrentSessions: 3 }).valid).toBe(true);
    expect(validateSettingsPatch({ maxConcurrentSessions: 0 }).valid).toBe(false);
    expect(validateSettingsPatch({ defaultHeadless: 'true' }).valid).toBe(false);
    expect(validateSettingsPatch({ notASetting: 1 }).valid).toBe(false);
    expect(validateSettingsPatch({}).valid).toBe(false);
  });
});
