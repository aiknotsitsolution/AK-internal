// Minimal leveled logger with file output and mandatory secret redaction.
// This module is part of src/core and must stay Electron-independent:
// the log directory is injected by the main process via configureLogger().

import fs from 'node:fs';
import path from 'node:path';
import { redact, redactString } from './redact.js';

let logDirectory = null;

/**
 * Enable file logging. Called from the main process once the runtime path is resolved.
 * @param {string} directory
 */
export function configureLogger(directory) {
  logDirectory = directory;
}

function formatLine(level, message, meta) {
  const timestamp = new Date().toISOString();
  const text = redactString(String(message));
  const extra = meta === undefined ? '' : ` ${JSON.stringify(redact(meta))}`;
  return `[${timestamp}] [${level.toUpperCase()}] ${text}${extra}`;
}

function write(level, message, meta) {
  const line = formatLine(level, message, meta);

  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);

  if (!logDirectory) return;
  try {
    fs.mkdirSync(logDirectory, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    fs.appendFileSync(path.join(logDirectory, `ak-internal-${day}.log`), `${line}\n`, 'utf8');
  } catch {
    // Logging must never crash the application.
  }
}

export const logger = Object.freeze({
  debug: (message, meta) => write('debug', message, meta),
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
});
