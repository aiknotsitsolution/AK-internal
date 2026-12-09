// Main dashboard window creation.
import { BrowserWindow } from 'electron';
import path from 'node:path';
import { isDev } from '../app/config.js';
import { DEV_SERVER_URL, MAIN_WINDOW } from '../../shared/constants/defaults.js';

function rendererIndexFile() {
  // dist/renderer/index.html relative to the project root.
  return path.join(import.meta.dirname, '../../../dist/renderer/index.html');
}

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

  // `--smoke-test` always loads the production build (see lifecycle/smokeTest.js).
  const useDevServer = isDev && !process.argv.includes('--smoke-test');
  if (useDevServer) {
    await win.loadURL(DEV_SERVER_URL);
  } else {
    await win.loadFile(rendererIndexFile());
  }

  return win;
}
