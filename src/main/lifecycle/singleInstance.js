// Single-instance enforcement: only one AK Internal process may run at a time.
import { app, BrowserWindow } from 'electron';

/**
 * @returns {boolean} true when this instance owns the lock and should continue.
 */
export function acquireSingleInstanceLock() {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return false;
  }
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  return true;
}
