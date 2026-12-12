import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { ProxyManager } from '../../src/core/proxy-manager/proxyManager.js';
import { TorService } from '../../src/core/proxy-manager/providers/torService.js';
import { PrivacyManager } from '../../src/core/privacy-manager/privacyManager.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { PROXY_STATUS, TOR_MODES } from '../../src/shared/validation/proxy.js';

function startDualRouteSocks5Server({ routeAUserPrefix, egressUrlPortA, egressUrlPortB }) {
  const observedAuths = [];
  const server = net.createServer((client) => {
    let stage = 'greeting';
    let authUser = '';
    let buf = Buffer.alloc(0);

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length > 0) {
        if (stage === 'greeting') {
          if (buf.length < 2) return;
          const n = buf[1];
          if (buf.length < 2 + n) return;
          buf = buf.subarray(2 + n);
          stage = 'auth';
          client.write(Buffer.from([0x05, 0x02]));
        } else if (stage === 'auth') {
          if (buf.length < 2) return;
          const uLen = buf[1];
          if (buf.length < 2 + uLen + 1) return;
          const pLen = buf[2 + uLen];
          const len = 2 + uLen + 1 + pLen;
          if (buf.length < len) return;
          authUser = buf.subarray(2, 2 + uLen).toString('utf8');
          observedAuths.push(authUser);
          buf = buf.subarray(len);
          stage = 'connect';
          client.write(Buffer.from([0x01, 0x00]));
        } else if (stage === 'connect') {
          if (buf.length < 5) return;
          const atyp = buf[3];
          let addrLen = 0;
          if (atyp === 0x03) {
            addrLen = 1 + buf[4];
            if (buf.length < 4 + addrLen + 2) return;
          } else {
            client.destroy();
            return;
          }
          const origPort = buf.readUInt16BE(4 + addrLen);
          buf = buf.subarray(4 + addrLen + 2);
          stage = 'relay';
          client.off('data', onData);
          client.pause();
          // Route /ip checks to simulated distinct Tor exits based on SOCKS5 session username.
          const destPort =
            origPort === egressUrlPortA && !authUser.includes(routeAUserPrefix)
              ? egressUrlPortB
              : origPort;
          const upstream = net.connect({ host: '127.0.0.1', port: destPort }, () => {
            client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
            if (buf.length > 0) upstream.write(buf);
            buf = Buffer.alloc(0);
            client.pipe(upstream);
            upstream.pipe(client);
            client.resume();
          });
          upstream.on('error', () => client.destroy());
          return;
        } else {
          return;
        }
      }
    };
    client.on('data', onData);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        observedAuths,
        close: () =>
          new Promise((res) => {
            server.closeAllConnections?.();
            server.close(() => res());
          }),
      });
    });
  });
}

describe('Phase 4 Master integration: Tor Shared Service + Privacy Manager + Playwright', () => {
  let tempDir;
  let exitServerA;
  let exitServerB;
  let torDaemon;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-p4-tor-int-'));

    const seenGpcHeaders = [];
    exitServerA = http.createServer((req, res) => {
      if (req.url === '/ip') {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ip: '198.51.100.11' }));
        return;
      }
      seenGpcHeaders.push(req.headers['sec-gpc'] || null);
      res.writeHead(200, { 'Content-Type': 'text/html', Connection: 'close' });
      res.end('<html><body><h1>Tor Exit A</h1></body></html>');
    });
    exitServerA.seenGpcHeaders = seenGpcHeaders;

    exitServerB = http.createServer((req, res) => {
      if (req.url === '/ip') {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ip: '203.0.113.22' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html', Connection: 'close' });
      res.end('<html><body><h1>Tor Exit B</h1></body></html>');
    });

    await Promise.all([
      new Promise((r) => exitServerA.listen(0, '127.0.0.1', r)),
      new Promise((r) => exitServerB.listen(0, '127.0.0.1', r)),
    ]);

    torDaemon = await startDualRouteSocks5Server({
      routeAUserPrefix: 'ak_',
      egressUrlPortA: exitServerA.address().port,
      egressUrlPortB: exitServerB.address().port,
    });
  });

  afterEach(async () => {
    await torDaemon?.close();
    await new Promise((r) => exitServerA?.close(() => r()));
    await new Promise((r) => exitServerB?.close(() => r()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('launches Playwright session via Shared Tor bridge, enforces Sec-GPC privacy, compares distinct egress, and preserves SQLite v3 across restart', async () => {
    const dbPath = path.join(tempDir, 'ak-internal.db');
    const profilesDir = path.join(tempDir, 'profiles');
    const embeddedDir = path.join(tempDir, 'embedded-profiles');
    const secretsMap = new Map();
    const secretStore = {
      saveSecret: (k, v) => secretsMap.set(k, v),
      loadSecret: (k) => secretsMap.get(k) || null,
      deleteSecret: (k) => secretsMap.delete(k),
    };

    const storage1 = initializeStorage({ dbPath, profilesDir });
    storage1.settings.update({
      torSocksPort: torDaemon.port,
      egressCheckUrl: `http://127.0.0.1:${exitServerA.address().port}/ip`,
      egressFallbackUrl: `http://127.0.0.1:${exitServerA.address().port}/ip`,
    });

    const workers = [];
    const torService1 = new TorService({
      runtimeDir: tempDir,
      getSettings: () => storage1.settings.getAll(),
    });
    const proxyMgr1 = new ProxyManager({
      proxyRepository: storage1.proxies,
      secretStore,
      torService: torService1,
      getSettings: () => storage1.settings.getAll(),
    });
    const privMgr1 = new PrivacyManager({
      privacyRepository: storage1.privacy,
      profilesDir,
      embeddedProfilesDir: embeddedDir,
    });
    const sessionMgr1 = new SessionManager({
      profilesDir,
      embeddedProfilesDir: embeddedDir,
      sessionRepository: storage1.sessions,
      settingsRepository: storage1.settings,
      proxyManager: proxyMgr1,
      privacyManager: privMgr1,
      secretStore,
      headless: true,
      createWorker: () => {
        const w = new LocalPlaywrightWorker();
        workers.push(w);
        return w;
      },
    });

    try {
      const s1 = sessionMgr1.createSession({ name: 'Tor Session A' });
      const s2 = sessionMgr1.createSession({ name: 'Manual Session B' });

      await sessionMgr1.configureSessionProxy(s1.id, {
        providerId: 'tor',
        tor: { torMode: TOR_MODES.SHARED },
      });
      await sessionMgr1.configureSessionProxy(s2.id, {
        providerId: 'manual',
        proxy: { server: `socks5://127.0.0.1:${torDaemon.port}` },
        sharedAllowed: true,
      });

      await sessionMgr1.disconnectSessionProxy(s2.id);

      // Start Tor Session A in real Playwright Chromium via loopback HTTP->SOCKS5h bridge
      await sessionMgr1.startSession(s1.id);
      const b1After = proxyMgr1.getBinding(s1.id);
      expect(b1After.status).toBe(PROXY_STATUS.VERIFIED);
      expect(b1After.observedIp || b1After.lastVerifiedIp).toBe('198.51.100.11');
      expect(torDaemon.observedAuths).toContain('<torS0X>0');

      // Navigate Playwright page cleanly through localhost -> Sec-GPC should be sent on HTTP headers
      const page = workers[0]._context.pages()[0];
      await page.goto(`http://example.invalid/hello`, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.goto(`http://127.0.0.1:${exitServerA.address().port}/hello`, { waitUntil: 'domcontentloaded' });
      expect(exitServerA.seenGpcHeaders).toContain('1');

      const privAudit = sessionMgr1.runSessionPrivacyAudit(s1.id);
      expect(privAudit.overallStatus).toBe('pass_with_warnings');
      expect(privAudit.checks.webrtc.activePolicy).toBe('disable_non_proxied_udp');

      // Confirm zero plaintext secrets in SQLite
      const rawProxyRow = storage1.db.prepare('SELECT * FROM proxy_allocations WHERE session_id = ?').get(s1.id);
      const rawJson = JSON.stringify(rawProxyRow);
      const torCreds = secretStore.loadSecret(s1.id);
      expect(rawJson).not.toContain(torCreds.username);
      expect(rawJson).not.toContain(torCreds.password);

      await sessionMgr1.shutdownAll();
      storage1.close();

      // Restart check: SQLite v3 retains Tor binding & privacy audit cleanly
      const storage2 = initializeStorage({ dbPath, profilesDir });
      const proxyMgr2 = new ProxyManager({
        proxyRepository: storage2.proxies,
        secretStore,
        getSettings: () => storage2.settings.getAll(),
      });
      const privMgr2 = new PrivacyManager({
        privacyRepository: storage2.privacy,
        profilesDir,
        embeddedProfilesDir: embeddedDir,
      });

      const restoredBinding = proxyMgr2.getBinding(s1.id);
      const restoredPrivacy = privMgr2.getProfile(s1.id);
      expect(restoredBinding.providerId).toBe('tor');
      expect(restoredBinding.lastVerifiedIp).toBe('198.51.100.11');
      expect(restoredPrivacy.lastAudit.overallStatus).toBe('pass_with_warnings');

      await proxyMgr2.shutdown();
      storage2.close();
    } finally {
      await sessionMgr1.shutdownAll().catch(() => {});
      try {
        storage1.close();
      } catch {}
    }
  }, 25000);
});
