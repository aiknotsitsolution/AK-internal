import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { terminateProcessTree } from '../../src/main/platform/processControl.js';

const PERMISSION_NAMES = [
  'notifications',
  'geolocation',
  'camera',
  'microphone',
  'clipboard-read',
  'midi',
];

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return predicate();
}

describe('External browser completion (real bundled Chromium)', () => {
  let tempRoot;
  let server;
  let baseUrl;

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-ext-completion-'));
    server = http.createServer((req, res) => {
      if (req.url === '/download') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="ak-e2e-download.txt"',
        });
        res.end('download payload');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body><h1>ext</h1><a id="dl" href="/download" download="ak-e2e-download.txt">dl</a></body></html>');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it(
    'records a permission matrix where no permission is ever granted',
    async () => {
      const worker = new LocalPlaywrightWorker({ terminateProcessTree });
      try {
        await worker.launch({
          profileDir: path.join(tempRoot, 'perm-profile'),
          privacyOptions: { blockPermissions: true },
          headless: false,
        });

        const page = worker._context.pages()[0] || (await worker._context.newPage());
        await page.goto(`${baseUrl}/`);

        const matrix = await page.evaluate(async (names) => {
          const timeout = (value) => new Promise((resolve) => setTimeout(() => resolve(value), 2500));
          const states = {};
          for (const name of names) {
            try {
              states[name] = (await globalThis.navigator.permissions.query({ name })).state;
            } catch {
              states[name] = 'unsupported';
            }
          }

          const attempts = {};
          attempts.notification = await Promise.race([
            globalThis.Notification.requestPermission(),
            timeout('pending'),
          ]);
          attempts.geolocation = await Promise.race([
            new Promise((resolve) => {
              globalThis.navigator.geolocation.getCurrentPosition(
                () => resolve('granted'),
                (e) => resolve(`error:${e.code}`),
                { timeout: 2400 }
              );
            }),
            timeout('pending'),
          ]);
          const mediaDevices = globalThis.navigator.mediaDevices;
          attempts.camera = await Promise.race([
            mediaDevices
              ? mediaDevices
                  .getUserMedia({ video: true })
                  .then((stream) => {
                    stream.getTracks().forEach((t) => t.stop());
                    return 'granted';
                  })
                  .catch((e) => `error:${e.name}`)
              : 'unsupported',
            timeout('pending'),
          ]);
          attempts.microphone = await Promise.race([
            mediaDevices
              ? mediaDevices
                  .getUserMedia({ audio: true })
                  .then((stream) => {
                    stream.getTracks().forEach((t) => t.stop());
                    return 'granted';
                  })
                  .catch((e) => `error:${e.name}`)
              : 'unsupported',
            timeout('pending'),
          ]);
          const clipboard = globalThis.navigator.clipboard;
          attempts.clipboardRead = await Promise.race([
            clipboard
              ? clipboard
                  .readText()
                  .then(() => 'granted')
                  .catch((e) => `error:${e.name}`)
              : 'unsupported',
            timeout('pending'),
          ]);

          return { states, attempts };
        }, PERMISSION_NAMES);

        // The security invariant: nothing is granted, whatever the engine does.
        expect(matrix.attempts.notification).toBe('denied');
        for (const [api, outcome] of Object.entries(matrix.attempts)) {
          expect(outcome, `${api} must never be granted`).not.toBe('granted');
        }
        for (const [name, state] of Object.entries(matrix.states)) {
          expect(state, `${name} permission state must never be granted`).not.toBe('granted');
        }

        // Keep the observed matrix as evidence for the report (temp dir, not repo).
        fs.writeFileSync(
          path.join(os.tmpdir(), 'ak-permission-matrix.json'),
          JSON.stringify(matrix, null, 2)
        );
        console.log('PERMISSION_MATRIX', JSON.stringify(matrix));

        expect(worker.getHealth().permissionPromptAutoDeny).toBe(true);
      } finally {
        await worker.close({ force: true }).catch(() => {});
      }
    },
    60_000
  );

  it(
    'blocks downloads on existing and new pages, counts them, and reports health',
    async () => {
      const worker = new LocalPlaywrightWorker({ terminateProcessTree });
      try {
        await worker.launch({
          profileDir: path.join(tempRoot, 'download-profile'),
          privacyOptions: { blockPermissions: true, restrictDownloads: true },
          headless: false,
        });

        const healthAtStart = worker.getHealth();
        expect(healthAtStart.running).toBe(true);
        expect(typeof healthAtStart.pid).toBe('number');
        expect(healthAtStart.restrictDownloads).toBe(true);
        expect(healthAtStart.downloads).toEqual({ blocked: 0, allowed: 0, lastAt: null, lastUrl: null });

        const page = worker._context.pages()[0] || (await worker._context.newPage());
        await page.goto(`${baseUrl}/`);
        await page.click('#dl').catch(() => {});

        const secondPage = await worker._context.newPage();
        await secondPage.goto(`${baseUrl}/`);
        await secondPage.click('#dl').catch(() => {});

        const counted = await waitFor(() => worker.getHealth().downloads.blocked >= 2);
        const health = worker.getHealth();
        expect(counted, JSON.stringify(health.downloads)).toBe(true);
        expect(health.downloads.blocked).toBeGreaterThanOrEqual(2);
        expect(health.downloads.allowed).toBe(0);
        expect(health.downloads.lastUrl).toContain('/download');
        expect(health.lastError).toBe(null);

        // No downloaded file may exist anywhere under the test root.
        const files = fs.readdirSync(tempRoot, { recursive: true });
        expect(files.some((f) => String(f).includes('ak-e2e-download'))).toBe(false);
      } finally {
        await worker.close({ force: true }).catch(() => {});
      }
    },
    60_000
  );
});
