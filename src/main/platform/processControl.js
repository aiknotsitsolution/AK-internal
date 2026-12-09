// Thin OS adapter for process-tree termination.
// Never invokes a shell (uses execFile / POSIX process.kill directly).

import { execFile } from 'node:child_process';

/**
 * Terminate a browser process and its child process tree.
 * @param {number} pid
 * @param {{ platform?: string }} [options]
 * @returns {Promise<void>}
 */
export function terminateProcessTree(pid, options = {}) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return Promise.resolve();
  }

  const platform = options.platform || process.platform;
  if (platform === 'win32') {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      const timer = setTimeout(() => {
        try {
          process.kill(pid);
        } catch {
          // Process already gone or inaccessible.
        }
        done();
      }, 3000);

      try {
        const child = execFile(
          'taskkill',
          ['/PID', String(pid), '/T', '/F'],
          { windowsHide: true, timeout: 2500 },
          () => {
            clearTimeout(timer);
            done();
          }
        );
        child.on('error', () => {
          clearTimeout(timer);
          try {
            process.kill(pid);
          } catch {
            // Ignore.
          }
          done();
        });
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  }

  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Process already terminated.
    }
  }
  return Promise.resolve();
}
