// Parameterized SQLite repository for validated application settings.

import { DEFAULT_SETTINGS, validateSettingsPatch } from '../../../shared/validation/settings.js';
import { runInTransaction } from '../database.js';

function parseSettingValue(key, raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return DEFAULT_SETTINGS[key];
  }
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createSettingsRepository(db) {
  return {
    getAll() {
      const rows = db.prepare('SELECT key, value FROM settings').all();
      const merged = { ...DEFAULT_SETTINGS };

      for (const row of rows) {
        if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, row.key)) {
          const parsed = parseSettingValue(row.key, row.value);
          const check = validateSettingsPatch({ [row.key]: parsed });
          if (check.valid) {
            merged[row.key] = check.value[row.key];
          }
        }
      }

      return Object.freeze(merged);
    },

    get(key) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
        throw new Error(`Unknown setting key "${key}".`);
      }
      const all = this.getAll();
      return all[key];
    },

    set(key, value) {
      return this.update({ [key]: value });
    },

    update(patch) {
      const check = validateSettingsPatch(patch);
      if (!check.valid) {
        throw new Error(check.error);
      }

      const now = new Date().toISOString();
      runInTransaction(db, (txDb) => {
        const stmt = txDb.prepare(
          `INSERT INTO settings (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        );
        for (const [key, value] of Object.entries(check.value)) {
          stmt.run(key, JSON.stringify(value), now);
        }
      });

      return this.getAll();
    },

    reset() {
      runInTransaction(db, (txDb) => {
        txDb.prepare('DELETE FROM settings').run();
      });
      return this.getAll();
    },
  };
}
