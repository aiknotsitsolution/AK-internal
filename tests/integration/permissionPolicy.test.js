import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { terminateProcessTree } from '../../src/main/platform/processControl.js';

describe('External permission policy (real bundled Chromium)', () => {
  let tempRoot;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-perm-reg-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it(
    'auto-denies notification and geolocation prompts when permission blocking is enabled',
    async () => {
      const worker = new LocalPlaywrightWorker({ terminateProcessTree });
      try {
        await worker.launch({
          profileDir: path.join(tempRoot, 'profile'),
          privacyOptions: { blockPermissions: true },
          headless: false,
        });

        const page = worker._context.pages()[0] || (await worker._context.newPage());
        await page.goto('about:blank');

        const result = await page.evaluate(async () => {
          const timeout = (value) =>
            new Promise((resolve) => setTimeout(() => resolve(value), 2500));
          const notification = await Promise.race([
            globalThis.Notification.requestPermission(),
            timeout('pending'),
          ]);
          const geolocation = await Promise.race([
            new Promise((resolve) => {
              globalThis.navigator.geolocation.getCurrentPosition(
                () => resolve('granted'),
                (e) => resolve(`error:${e.code}`),
                { timeout: 2400 }
              );
            }),
            timeout('pending'),
          ]);
          const state = await globalThis.navigator.permissions
            .query({ name: 'notifications' })
            .then((s) => s.state)
            .catch(() => 'unknown');
          return { notification, geolocation, state };
        });

        expect(result.notification).toBe('denied');
        expect(result.geolocation).toBe('error:1');
        expect(result.state).toBe('denied');
      } finally {
        await worker.close({ force: true }).catch(() => {});
      }
    },
    60_000
  );
});
