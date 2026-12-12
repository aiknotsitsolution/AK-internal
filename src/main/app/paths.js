// Central runtime path resolution. Nothing here is hardcoded to a user profile:
// every path derives from Electron's appData/userData location.
// Directories are only created lazily by the modules that actually need them.
import { app } from 'electron';
import path from 'node:path';

export function appDataRoot() {
  return app.getPath('userData');
}

export function profilesDir() {
  return path.join(appDataRoot(), 'profiles');
}

export function embeddedProfilesDir() {
  return path.join(appDataRoot(), 'embedded-profiles');
}

export function databaseDir() {
  return path.join(appDataRoot(), 'database');
}

export function databaseFile() {
  return path.join(appDataRoot(), 'ak-internal.db');
}

export function logsDir() {
  return path.join(appDataRoot(), 'logs');
}

export function cacheDir() {
  return path.join(appDataRoot(), 'cache');
}

export function backupsDir() {
  return path.join(appDataRoot(), 'backups');
}

export function screenshotsDir() {
  return path.join(appDataRoot(), 'screenshots');
}

export function profileArchivesDir() {
  return path.join(appDataRoot(), 'profile-archives');
}

export function settingsFile() {
  return path.join(appDataRoot(), 'settings.json');
}

export function sessionsFile() {
  return path.join(appDataRoot(), 'sessions.json');
}

export function secretsDir() {
  return path.join(appDataRoot(), 'secrets');
}

export function rendererIndexFile() {
  return path.resolve(import.meta.dirname, '../../../dist/renderer/index.html');
}

export function appLogoFile() {
  return path.resolve(import.meta.dirname, '../../renderer/assets/Ak-internal-logo.jpg');
}
