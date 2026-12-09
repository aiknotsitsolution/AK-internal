// Content Security Policy applied to every response in the default session.
import { session } from 'electron';
import { isDev } from '../app/config.js';
import { DEV_SERVER_URL } from '../../shared/constants/defaults.js';

const commonDirectives = [
  "default-src 'self'",
  // Inline styles are required by Vite's HMR style injection in development and
  // by React inline style attributes in production. Scripts stay strict.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
];

// DEV-ONLY exception: Vite injects an inline module script for React Fast
// Refresh preamble. Production never allows inline scripts.
const devCsp = [
  ...commonDirectives,
  "script-src 'self' 'unsafe-inline'",
  `connect-src 'self' ${DEV_SERVER_URL} ws://localhost:5173`,
].join('; ');

const prodCsp = [...commonDirectives, "script-src 'self'", "connect-src 'self'"].join('; ');

export function applyContentSecurityPolicy() {
  const csp = isDev ? devCsp : prodCsp;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });
}
