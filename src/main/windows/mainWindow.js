// Main dashboard window creation.
import { BrowserWindow } from 'electron';
import path from 'node:path';
import { shouldUseDevServer } from '../app/config.js';
import { rendererIndexFile } from '../app/paths.js';
import { DEV_SERVER_URL, MAIN_WINDOW } from '../../shared/constants/defaults.js';

export async function createMainWindow() {
  const win = new BrowserWindow({
    width: MAIN_WINDOW.width,
    height: MAIN_WINDOW.height,
    minWidth: MAIN_WINDOW.minWidth,
    minHeight: MAIN_WINDOW.minHeight,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: path.join(import.meta.dirname, '../../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  if (shouldUseDevServer()) {
    await win.loadURL(DEV_SERVER_URL);
  } else {
    await win.loadFile(rendererIndexFile());
  }

  return win;
}
