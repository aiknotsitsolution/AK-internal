// Storage facade: opens SQLite, runs schema migrations, imports legacy
// sessions.json safely, and provides repositories for sessions and settings.

import { openDatabase } from './database.js';
import { migrateSessionsJson, runMigrations } from './migrations.js';
import { createSessionRepository } from './repositories/sessionRepository.js';
import { createSettingsRepository } from './repositories/settingsRepository.js';

/**
 * Initialize SQLite storage and run any pending schema or legacy JSON migrations.
 * @param {{
 *   dbPath: string,
 *   profilesDir: string,
 *   legacyJsonPath?: string | null,
 *   logger?: { info: Function, warn: Function, error: Function }
 * }} options
 */
export function initializeStorage({ dbPath, profilesDir, legacyJsonPath = null, logger = null }) {
  const db = openDatabase(dbPath);
  const schema = runMigrations(db);

  let migrationResult = { status: 'no_file', imported: 0, skipped: 0 };
  if (legacyJsonPath) {
    migrationResult = migrateSessionsJson(db, {
      jsonFilePath: legacyJsonPath,
      profilesDir,
      logger,
    });
  }

  const sessions = createSessionRepository(db, { logger });
  const settings = createSettingsRepository(db);

  return {
    db,
    schema,
    migrationResult,
    sessions,
    settings,
    close() {
      db.close();
    },
  };
}
