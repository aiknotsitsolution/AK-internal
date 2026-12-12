// Storage facade: opens SQLite, runs schema migrations, imports legacy
// sessions.json safely, and provides repositories for sessions, proxies, and settings.

import { openDatabase } from './database.js';
import { migrateSessionsJson, runMigrations } from './migrations.js';
import { createAccountRepository } from './repositories/accountRepository.js';
import { createProxyRepository } from './repositories/proxyRepository.js';
import { createProxyLibraryRepository } from './repositories/proxyLibraryRepository.js';
import { createPrivacyRepository } from './repositories/privacyRepository.js';
import { createSessionRepository } from './repositories/sessionRepository.js';
import { createSettingsRepository } from './repositories/settingsRepository.js';
import { createTaskRepository } from './repositories/taskRepository.js';
import {
  createScheduleRepository,
  createTaskQueueRepository,
} from './repositories/taskQueueRepository.js';
import {
  createResourceSampleRepository,
  createSessionEventRepository,
} from './repositories/monitoringRepository.js';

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
  const proxies = createProxyRepository(db);
  const proxyLibrary = createProxyLibraryRepository(db);
  const privacy = createPrivacyRepository(db);
  const accounts = createAccountRepository(db);
  const tasks = createTaskRepository(db);
  const taskQueue = createTaskQueueRepository(db);
  const schedules = createScheduleRepository(db);
  const monitoringSamples = createResourceSampleRepository(db);
  const sessionEvents = createSessionEventRepository(db);

  return {
    db,
    schema,
    migrationResult,
    sessions,
    settings,
    proxies,
    proxyLibrary,
    privacy,
    accounts,
    tasks,
    taskQueue,
    schedules,
    monitoringSamples,
    sessionEvents,
    close() {
      db.close();
    },
  };
}
