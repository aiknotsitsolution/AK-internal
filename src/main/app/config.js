// Application identity and environment configuration.
import { app } from 'electron';
import path from 'node:path';
import { APP_NAME } from '../../shared/constants/defaults.js';

/** True when running from source (not a packaged app). */
export const isDev = !app.isPackaged;

/**
 * Must be called before app.whenReady().
 * Pins the userData directory to %APPDATA%\AK Internal so runtime data
 * never depends on the npm package name.
 */
export function configureAppIdentity() {
  app.setName(APP_NAME);
  app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));
}
