import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { ProxyManager } from '../../src/core/proxy-manager/proxyManager.js';
import { EgressVerifier } from '../../src/core/proxy-manager/verification/egressVerifier.js';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { terminateProcessTree } from '../../src/main/platform/processControl.js';
import { PROXY_STATUS } from '../../src/shared/validation/proxy.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

function createControlledHttpProxy({ observedIp, requiredAuth = null, serveHtml = '<h1>OK</h1>' }) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const auth = req.headers['proxy-authorization'] || null;
    requests.push({ url: req.url, auth });

    if (requiredAuth && auth !== requiredAuth) {
      res.writeHead(407, {
        'Proxy-Authenticate': 'Basic realm="AK Controlled Proxy"',
        Connection: 'close',
      });
      res.end('Proxy Authentication Required');
      return;
    }

    if (req.url.includes('/ip')) {
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ ip: observedIp }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
    res.end(`<!doctype html><html><body>${serveHtml}</body></html>`);
  });

  return {
    server,
    requests,
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
      }),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

describe('Phase 4 network isolation & proxy integration', () => {
  let tempRoot;
  let profilesDir;
  let dbPath;
  let proxyA;
  let proxyB;
  let portA;
  let portB;

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-p4-int-'));
    profilesDir = path.join(tempRoot, 'profiles');
    dbPath = path.join(tempRoot, 'ak-internal.db');

    const expectedAuthA = `Basic ${Buffer.from('userA:secret-pass-A').toString('base64')}`;
    proxyA = createControlledHttpProxy({
      observedIp: '203.0.113.10',
      requiredAuth: expectedAuthA,
      serveHtml: '<h1 id="site">Via Proxy A</h1>',
    });
    proxyB = createControlledHttpProxy({
      observedIp: '198.51.100.20',
      serveHtml: '<h1 id="site">Via Proxy B</h1>',
    });

    portA = await proxyA.listen();
    portB = await proxyB.listen();
  });

  afterEach(async () => {
    await proxyA.close();
    await proxyB.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it(
    'enforces per-session independent proxies, verifies distinct egress IPs, persists across restart, and fails closed',
    async () => {
      const storage1 = initializeStorage({ dbPath, profilesDir });
      storage1.settings.update({
        egressCheckUrl: 'http://ak-egress.invalid/ip',
        egressFallbackUrl: 'http://ak-egress.invalid/ip',
      });

      const proxyManager1 = new ProxyManager({
        proxyRepository: storage1.proxies,
        getSettings: () => storage1.settings.getAll(),
      });

      const workers = [];
      const manager1 = new SessionManager({
        profilesDir,
        sessionRepository: storage1.sessions,
        settingsRepository: storage1.settings,
        proxyManager: proxyManager1,
        headless: false,
        createWorker: () => {
          const w = new LocalPlaywrightWorker({ terminateProcessTree });
          workers.push(w);
          return w;
        },
      });

      const s1 = manager1.createSession({
        name: 'Session Alpha',
        startUrl: 'http://ak-target.invalid/app',
        proxy: {
          server: `http://127.0.0.1:${portA}`,
          username: 'userA',
          password: 'secret-pass-A',
        },
      });

      const s2 = manager1.createSession({
        name: 'Session Beta',
        startUrl: 'http://ak-target.invalid/app',
        proxy: {
          server: `http://127.0.0.1:${portB}`,
        },
      });

      // Anti-sharing guard: creating s3 on the same proxy server without sharedAllowed must reject.
      expect(() =>
        manager1.createSession({
          name: 'Session Collision',
          proxy: { server: `http://127.0.0.1:${portB}` },
        })
      ).toThrow(/already assigned/);

      try {
        // Launch both independent Playwright sessions; verify egress before launch & route via separate proxies.
        await manager1.startSession(s1.id);
        await manager1.startSession(s2.id);

        const b1 = proxyManager1.getBinding(s1.id);
        const b2 = proxyManager1.getBinding(s2.id);
        expect(b1.status).toBe(PROXY_STATUS.VERIFIED);
        expect(b1.lastVerifiedIp).toBe('203.0.113.10');
        expect(b2.status).toBe(PROXY_STATUS.VERIFIED);
        expect(b2.lastVerifiedIp).toBe('198.51.100.20');

        const page1Text = await workers[0]._context.pages()[0].locator('#site').textContent();
        const page2Text = await workers[1]._context.pages()[0].locator('#site').textContent();
        expect(page1Text).toBe('Via Proxy A');
        expect(page2Text).toBe('Via Proxy B');

        // Run leak test on s1 & confirm WebRTC policy is recorded.
        const leak = await manager1.runSessionLeakTest(s1.id);
        expect(leak.webrtcCheck.policy).toBe('disable_non_proxied_udp');
        expect(leak.directFallbackCheck.status).toBe('fail_closed_enforced');

        // Cannot modify or disconnect proxy while running.
        await expect(manager1.disconnectSessionProxy(s1.id)).rejects.toThrow(/Stop session/);

        // Confirm secrets never appear in SQLite or public session/binding APIs.
        expect(JSON.stringify(manager1.listSessions())).not.toContain('secret-pass-A');
        expect(JSON.stringify(proxyManager1.listBindings())).not.toContain('secret-pass-A');
        const dbDump = storage1.db.prepare('SELECT * FROM proxy_allocations').all();
        expect(JSON.stringify(dbDump)).not.toContain('secret-pass-A');
      } finally {
        await manager1.shutdownAll();
      }
      storage1.close();

      // Verify proxy bindings & verified IP metadata persist across restart.
      const storage2 = initializeStorage({ dbPath, profilesDir });
      const proxyManager2 = new ProxyManager({
        proxyRepository: storage2.proxies,
        getSettings: () => storage2.settings.getAll(),
      });
      const reloadedB2 = proxyManager2.getBinding(s2.id);
      expect(reloadedB2.lastVerifiedIp).toBe('198.51.100.20');

      // Delete stopped session s2 -> cleans up proxy_allocations row while preserving s1.
      const manager2 = new SessionManager({
        profilesDir,
        sessionRepository: storage2.sessions,
        settingsRepository: storage2.settings,
        proxyManager: proxyManager2,
        createWorker: () => new LocalPlaywrightWorker({ terminateProcessTree }),
      });
      manager2.deleteSession(s2.id);
      expect(proxyManager2.getBinding(s2.id)).toBe(null);
      expect(proxyManager2.getBinding(s1.id)).not.toBe(null);

      // Fail-closed test: dead proxy port blocks launch when proxyRequired = true.
      const deadSession = manager2.createSession({
        name: 'Dead Mandatory Proxy',
        proxy: { server: 'http://127.0.0.1:59998' },
        proxyPolicy: { proxyRequired: true, allowDirectFallback: false, verifyEgressOnStart: true },
      });
      await expect(manager2.startSession(deadSession.id)).rejects.toThrow(/Mandatory proxy check failed/);
      expect(manager2.getSession(deadSession.id).status).toBe(SESSION_STATUS.ERROR);

      // Optional fallback policy test: proxyRequired = false & allowDirectFallback = true permits launch when offline check fails.
      const optionalSession = manager2.createSession({
        name: 'Optional Proxy',
        startUrl: 'about:blank',
        proxy: { server: 'http://127.0.0.1:59997' },
        proxyPolicy: { proxyRequired: false, allowDirectFallback: true, verifyEgressOnStart: true },
      });
      try {
        const startedOptional = await manager2.startSession(optionalSession.id);
        expect(startedOptional.status).toBe(SESSION_STATUS.RUNNING);
      } finally {
        await manager2.shutdownAll();
      }

      storage2.close();
    },
    60_000
  );

  it('stops health monitoring on session stop and blocks navigation when mandatory proxy fails mid-session', async () => {
    const storage = initializeStorage({ dbPath, profilesDir });
    storage.settings.update({
      egressCheckUrl: 'http://ak-egress.invalid/ip',
      egressFallbackUrl: 'http://ak-egress.invalid/ip',
    });

    let healthy = true;
    const verifier = new EgressVerifier({
      fetchViaProxyFn: async () => {
        if (!healthy) {
          throw new Error('Proxy died mid-session');
        }
        return { statusCode: 200, body: '{"ip":"203.0.113.99"}' };
      },
    });

    let manager = null;
    const proxyManager = new ProxyManager({
      proxyRepository: storage.proxies,
      egressVerifier: verifier,
      getSettings: () => storage.settings.getAll(),
      onProxyUnavailable: (sid, reason) => manager?.handleProxyUnavailable(sid, reason),
    });

    const workers = [];
    manager = new SessionManager({
      profilesDir,
      sessionRepository: storage.sessions,
      settingsRepository: storage.settings,
      proxyManager,
      headless: false,
      createWorker: () => {
        const w = new LocalPlaywrightWorker({ terminateProcessTree });
        workers.push(w);
        return w;
      },
    });

    const session = manager.createSession({
      name: 'Mid-Session Fail Closed',
      startUrl: 'http://ak-target.invalid/ok',
      proxy: { server: `http://127.0.0.1:${portB}` },
    });

    try {
      await manager.startSession(session.id);
      // Restart monitor with short test interval to verify mid-session unavailability.
      proxyManager.startMonitoring(session.id, { intervalMs: 30, maxFailures: 2 });
      healthy = false;

      await new Promise((r) => setTimeout(r, 140));
      expect(workers[0].getHealth().proxyBlockedReason).toBeTruthy();

      // Attempting navigation after mandatory proxy unavailable must fail closed via route.abort().
      await expect(
        workers[0]._context.pages()[0].goto('http://ak-target.invalid/blocked', { timeout: 5000 })
      ).rejects.toThrow();
    } finally {
      await manager.stopSession(session.id);
      expect(proxyManager._healthMonitor.isMonitoring(session.id)).toBe(false);
      storage.close();
    }
  }, 45_000);
});
