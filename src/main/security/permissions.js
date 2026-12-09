// Security hardening: permission denial, navigation restriction, window-open denial.
import { app, session } from 'electron';
import { isDev } from '../app/config.js';
import { DEV_SERVER_URL } from '../../shared/constants/defaults.js';

function isAllowedUrl(url) {
  if (isDev) return url.startsWith(DEV_SERVER_URL);
  return url.startsWith('file://');
}

export function applySecurityPolicies() {
  // Deny every permission request by default (camera, microphone, notifications,
  // geolocation, clipboard, ...). Nothing in the foundation needs them.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  app.on('web-contents-created', (_event, contents) => {
    // Never open new windows from renderer content.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));

    // Restrict navigation to the app's own content.
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedUrl(url)) event.preventDefault();
    });
  });
}
