// Main dashboard window creation.
import { BrowserWindow, nativeImage } from 'electron';
import path from 'node:path';
import { shouldUseDevServer } from '../app/config.js';
import { appLogoFile, rendererIndexFile } from '../app/paths.js';
import { DEV_SERVER_URL, MAIN_WINDOW } from '../../shared/constants/defaults.js';

function resolveWindowIcon() {
  const icon = nativeImage.createFromPath(appLogoFile());
  if (icon.isEmpty()) return undefined;
  return icon.resize({ width: 256, height: 256 });
}

export async function createMainWindow() {
  const icon = resolveWindowIcon();
  const win = new BrowserWindow({
    width: MAIN_WINDOW.width,
    height: MAIN_WINDOW.height,
    minWidth: MAIN_WINDOW.minWidth,
    minHeight: MAIN_WINDOW.minHeight,
    ...(icon ? { icon } : {}),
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
