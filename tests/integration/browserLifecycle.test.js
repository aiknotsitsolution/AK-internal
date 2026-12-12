import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { defaultIsProcessAlive } from '../../src/core/session-manager/profileLock.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';
import { terminateProcessTree } from '../../src/main/platform/processControl.js';

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(addr.port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    server.close(() => resolve());
  });
}

describe('Browser lifecycle integration (Playwright + Chromium)', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;
  let targetServer;
  let targetPort;
  let proxyServer;
  let proxyPort;
  const proxyRequests = [];

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-internal-int-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
    proxyRequests.length = 0;

    targetServer = http.createServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        Connection: 'close',
      });
      res.end('<!doctype html><html><body><h1>AK Internal Test Page</h1></body></html>');
    });
    targetPort = await listenServer(targetServer);

    proxyServer = http.createServer((req, res) => {
      const authHeader = req.headers['proxy-authorization'] || null;
      proxyRequests.push({
        url: req.url,
        proxyAuth: authHeader,
      });

      if (!authHeader) {
        res.writeHead(407, {
          'Proxy-Authenticate': 'Basic realm="AK Internal Proxy"',
          Connection: 'close',
        });
        res.end('Proxy Authentication Required');
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        Connection: 'close',
      });
      res.end('<!doctype html><html><body><h1 id="proxied">Proxied OK</h1></body></html>');
    });
    proxyPort = await listenServer(proxyServer);
  });

  afterEach(async () => {
    await closeServer(targetServer);
    await closeServer(proxyServer);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it(
    'runs multiple independent visible sessions, persists profiles across restarts, and cleans up',
    async () => {
      const workersBySession = [];
      const manager1 = new SessionManager({
        profilesDir,
        sessionsFile,
        headless: false,
        createWorker: () => {
          const w = new LocalPlaywrightWorker({ terminateProcessTree });
          workersBySession.push(w);
          return w;
        },
      });

      const targetUrl = `http://127.0.0.1:${targetPort}/`;
      const s1 = manager1.createSession({ name: 'Visible Session A', startUrl: targetUrl });
      const s2 = manager1.createSession({ name: 'Visible Session B', startUrl: targetUrl });

      let started1;
      let started2;
      let s1StartupMs;
      let freeBeforeMB;
      let freeAfter1MB;
      let freeAfter2MB;

      try {
        freeBeforeMB = Math.round(os.freemem() / 1048576);
        const t0 = Date.now();
        started1 = await manager1.startSession(s1.id, { confirmDirect: true });
        s1StartupMs = Date.now() - t0;
        freeAfter1MB = Math.round(os.freemem() / 1048576);

        started2 = await manager1.startSession(s2.id, { confirmDirect: true });
        freeAfter2MB = Math.round(os.freemem() / 1048576);

        expect(started1.status).toBe(SESSION_STATUS.RUNNING);
        expect(started2.status).toBe(SESSION_STATUS.RUNNING);
        expect(started1.pid).toBeGreaterThan(0);
        expect(started2.pid).toBeGreaterThan(0);
        expect(started1.pid).not.toBe(started2.pid);

        // Verify both contexts are isolated and persistent storage works independently.
        const page1 = workersBySession[0]._context.pages()[0];
        const page2 = workersBySession[1]._context.pages()[0];

        await page1.evaluate(() => globalThis.localStorage.setItem('sessionTag', 'alpha-profile'));
        await page2.evaluate(() => globalThis.localStorage.setItem('sessionTag', 'beta-profile'));

        expect(await page1.evaluate(() => globalThis.localStorage.getItem('sessionTag'))).toBe(
          'alpha-profile'
        );
        expect(await page2.evaluate(() => globalThis.localStorage.getItem('sessionTag'))).toBe(
          'beta-profile'
        );

        // Stop session 1 independently while session 2 keeps running.
        await manager1.stopSession(s1.id);
        expect(manager1.getSession(s1.id).status).toBe(SESSION_STATUS.STOPPED);
        expect(manager1.getSession(s2.id).status).toBe(SESSION_STATUS.RUNNING);
      } finally {
        await manager1.shutdownAll();
      }

      // Confirm process cleanup on Windows after shutdown.
      expect(defaultIsProcessAlive(started1.pid)).toBe(false);
      expect(defaultIsProcessAlive(started2.pid)).toBe(false);

      // Reopen Session A in a fresh SessionManager instance (simulating app restart).
      const reopenedWorkers = [];
      const manager2 = new SessionManager({
        profilesDir,
        sessionsFile,
        headless: false,
        createWorker: () => {
          const w = new LocalPlaywrightWorker({ terminateProcessTree });
          reopenedWorkers.push(w);
          return w;
        },
      });

      let reopenedPid = null;
      try {
        const reopened = await manager2.startSession(s1.id, { confirmDirect: true });
        reopenedPid = reopened.pid;
        const reopenedPage = reopenedWorkers[0]._context.pages()[0];
        const persistedTag = await reopenedPage.evaluate(() =>
          globalThis.localStorage.getItem('sessionTag')
        );
        expect(persistedTag).toBe('alpha-profile');
      } finally {
        await manager2.shutdownAll();
      }

      if (reopenedPid) {
        expect(defaultIsProcessAlive(reopenedPid)).toBe(false);
      }

      console.info('[integration-metrics]', {
        s1StartupMs,
        s1Pid: started1.pid,
        s2Pid: started2.pid,
        freeBeforeMB,
        freeAfter1MB,
        freeAfter2MB,
      });
    },
    60_000
  );

  it(
    'applies per-session authenticated proxy settings without exposing credentials',
    async () => {
      const workers = [];
      const manager = new SessionManager({
        profilesDir,
        sessionsFile,
        headless: false,
        createWorker: () => {
          const w = new LocalPlaywrightWorker({ terminateProcessTree });
          workers.push(w);
          return w;
        },
      });

      const session = manager.createSession({
        name: 'Proxied Session',
        startUrl: 'http://ak-proxy-check.invalid/test',
        proxy: {
          server: `http://127.0.0.1:${proxyPort}`,
          username: 'proxyuser',
          password: 'proxypassword123',
        },
      });

      let startedPid = null;
      try {
        const started = await manager.startSession(session.id);
        startedPid = started.pid;
        expect(started.status).toBe(SESSION_STATUS.RUNNING);
        expect(started.pid).toBeGreaterThan(0);

        const page = workers[0]._context.pages()[0];
        const heading = await page.locator('#proxied').textContent();
        expect(heading).toBe('Proxied OK');

        // Confirm proxy received the 407 challenge retry with Basic auth header.
        const expectedAuth = `Basic ${Buffer.from('proxyuser:proxypassword123').toString('base64')}`;
        expect(proxyRequests.some((r) => r.proxyAuth === expectedAuth)).toBe(true);

        // Confirm credentials are not exposed in listSessions() or sessions.json.
        expect(JSON.stringify(manager.listSessions())).not.toContain('proxypassword123');
        expect(fs.readFileSync(sessionsFile, 'utf8')).not.toContain('proxypassword123');
      } finally {
        await manager.shutdownAll();
      }

      if (startedPid) {
        expect(defaultIsProcessAlive(startedPid)).toBe(false);
      }
    },
    45_000
  );
});
