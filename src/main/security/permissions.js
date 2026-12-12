// Security hardening: permission denial, canonical origin navigation/redirect
// restriction, window-open denial, and strict isolation for embedded webviews.
import { app, session } from 'electron';
import { shouldUseDevServer } from '../app/config.js';
import { rendererIndexFile } from '../app/paths.js';
import { DEV_SERVER_URL } from '../../shared/constants/defaults.js';
import {
  isAllowedEmbeddedRedirectUrl,
  isAllowedEmbeddedUrl,
  isTrustedAppUrl,
} from './originPolicy.js';
import { applySessionScopedPolicies } from './sessionPolicyRegistry.js';

const embeddedContents = new WeakSet();

function appOriginOptions() {
  return {
    isDev: shouldUseDevServer(),
    devServerUrl: DEV_SERVER_URL,
    rendererPath: rendererIndexFile(),
  };
}

/**
 * Mark a WebContents instance and its dedicated Electron Session as untrusted
 * embedded browser content so HTTP/HTTPS navigation is allowed without weakening
 * the privileged defaultSession policies.
 * @param {import('electron').WebContents} contents
 * @param {import('electron').Session} embSession
 */
export function applyEmbeddedSecurityPolicies(contents, embSession, privacyOptions = {}) {
  const blockPermissions = privacyOptions?.blockPermissions !== false;
  const restrictDownloads = privacyOptions?.restrictDownloads !== false;
  const sendGpc = privacyOptions?.sendGlobalPrivacyControl !== false;

  if (embSession && embSession !== session.defaultSession) {
    applySessionScopedPolicies(embSession, {
      blockPermissions,
      restrictDownloads,
      sendGlobalPrivacyControl: sendGpc,
    });
  }

  if (!contents) return;
  embeddedContents.add(contents);

  contents.setWindowOpenHandler(() => ({ action: 'deny' }));

  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  contents.on('will-navigate', (event, url) => {
    if (!isAllowedEmbeddedUrl(url)) {
      event.preventDefault();
    }
  });

  contents.on('will-redirect', (event, url) => {
    if (!isAllowedEmbeddedRedirectUrl(url)) {
      event.preventDefault();
    }
  });
}

export function applySecurityPolicies() {
  // Deny every permission request by default on the privileged app session.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  app.on('web-contents-created', (_event, contents) => {
    // Never open new windows from any renderer or embedded webview.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));

    // Block deprecated <webview> tags everywhere.
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });

    const isEmbedded = () =>
      embeddedContents.has(contents) || contents.session !== session.defaultSession;

    // Restrict privileged app renderer navigation/redirects to canonical app origin only.
    contents.on('will-navigate', (event, url) => {
      if (isEmbedded()) {
        if (!isAllowedEmbeddedUrl(url)) event.preventDefault();
        return;
      }
      if (!isTrustedAppUrl(url, appOriginOptions())) event.preventDefault();
    });

    contents.on('will-redirect', (event, url) => {
      if (isEmbedded()) {
        if (!isAllowedEmbeddedRedirectUrl(url)) event.preventDefault();
        return;
      }
      if (!isTrustedAppUrl(url, appOriginOptions())) event.preventDefault();
    });
  });
}
