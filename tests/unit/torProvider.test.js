import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TorService } from '../../src/core/proxy-manager/providers/torService.js';
import { TorProvider } from '../../src/core/proxy-manager/providers/torProvider.js';
import { ProxyManager } from '../../src/core/proxy-manager/proxyManager.js';
import { PROXY_STATUS, PROXY_TYPES, TOR_MODES, validateTorConfig } from '../../src/shared/validation/proxy.js';

function startMockSocks5TorServer() {
  const seenUsers = [];
  const seenPasswords = [];
  const server = net.createServer((client) => {
    let stage = 'greeting';
    let sessionUser = '';
    let buf = Buffer.alloc(0);

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length > 0) {
        if (stage === 'greeting') {
          if (buf.length < 2) return;
          const nMethods = buf[1];
          if (buf.length < 2 + nMethods) return;
          const methods = buf.subarray(2, 2 + nMethods);
          buf = buf.subarray(2 + nMethods);
          if (methods.includes(0x02)) {
            stage = 'auth';
            client.write(Buffer.from([0x05, 0x02]));
          } else {
            client.write(Buffer.from([0x05, 0xff]));
            client.destroy();
            return;
          }
        } else if (stage === 'auth') {
          if (buf.length < 2) return;
          const uLen = buf[1];
          if (buf.length < 2 + uLen + 1) return;
          const pLen = buf[2 + uLen];
          const totalLen = 2 + uLen + 1 + pLen;
          if (buf.length < totalLen) return;
          sessionUser = buf.subarray(2, 2 + uLen).toString('utf8');
          seenUsers.push(sessionUser);
          seenPasswords.push(buf.subarray(3 + uLen, totalLen).toString('utf8'));
          buf = buf.subarray(totalLen);
          stage = 'connect';
          client.write(Buffer.from([0x01, 0x00]));
        } else if (stage === 'connect') {
          if (buf.length < 5) return;
          const atyp = buf[3];
          let addrLen = 0;
          let targetHost = '';
          if (atyp === 0x03) {
            addrLen = 1 + buf[4];
            if (buf.length < 4 + addrLen + 2) return;
            targetHost = buf.subarray(5, 4 + addrLen).toString('utf8');
          } else {
            client.destroy();
            return;
          }
          const targetPort = buf.readUInt16BE(4 + addrLen);
          buf = buf.subarray(4 + addrLen + 2);
          stage = 'relay';
          client.off('data', onData);
          client.pause();

          const upstream = net.connect({ host: '127.0.0.1', port: targetPort }, () => {
            client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
            if (buf.length > 0) upstream.write(buf);
            buf = Buffer.alloc(0);
            client.pipe(upstream);
            upstream.pipe(client);
            client.resume();
          });
          upstream.on('error', () => client.destroy());
          void targetHost;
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
        seenUsers,
        seenPasswords,
        close: () =>
          new Promise((res) => {
            server.closeAllConnections?.();
            server.close(() => res());
          }),
      });
    });
  });
}

describe('Phase 4A Tor adapter, Shared Tor lifecycle & stream isolation', () => {
  const cleanups = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()();
    }
  });

  it('validates loopback-only Tor configuration and rejects unsupported exposed hosts', () => {
    expect(validateTorConfig({ torMode: TOR_MODES.SHARED, socksPort: 9050 }).valid).toBe(true);
    expect(validateTorConfig({ socksHost: '0.0.0.0' }).valid).toBe(false);
    expect(validateTorConfig({ socksPort: 80 }).valid).toBe(false);
    expect(validateTorConfig({ torMode: 'cluster' }).valid).toBe(false);
  });

  it('reports actionable missing Tor runtime when binary is absent and enforces dedicated mode guard', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-tor-miss-'));
    cleanups.push(async () => fs.rmSync(tempDir, { recursive: true, force: true }));

    const service = new TorService({
      runtimeDir: tempDir,
      getSettings: () => ({ torExecutablePath: path.join(tempDir, 'nonexistent-tor.exe'), torSocksPort: 19951 }),
      probePortFn: async () => false,
    });
    const status = await service.getStatus();
    expect(status.state).toBe('not_installed');
    expect(status.controlPortExposed).toBe(false);

    await expect(service.acquireConsumer('sess_a')).rejects.toThrow(/Tor runtime not found/i);

    const provider = new TorProvider({ torService: service });
    expect(provider.validateConfiguration({ torMode: TOR_MODES.DEDICATED }).valid).toBe(false);
  });

  it('coordinates Shared Tor consumer ref-counting so stopping Session A preserves Session B', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-tor-ref-'));
    const fakeTorExe = path.join(tempDir, 'tor.exe');
    fs.writeFileSync(fakeTorExe, 'dummy');
    cleanups.push(async () => fs.rmSync(tempDir, { recursive: true, force: true }));

    let running = false;
    let kills = 0;
    const fakeChild = {
      pid: 42424,
      stderr: { on: () => {} },
      once: () => {},
      kill: () => {
        kills += 1;
        running = false;
      },
    };

    const service = new TorService({
      runtimeDir: tempDir,
      getSettings: () => ({ torExecutablePath: fakeTorExe, torSocksPort: 19952 }),
      spawnFn: () => {
        running = true;
        return fakeChild;
      },
      probePortFn: async () => running,
    });

    await service.acquireConsumer('sess_1');
    await service.acquireConsumer('sess_2');
    expect(running).toBe(true);
    expect((await service.getStatus()).activeConsumers).toEqual(['sess_1', 'sess_2']);

    await service.releaseConsumer('sess_1');
    expect(running).toBe(true);
    expect(kills).toBe(0);

    await service.releaseConsumer('sess_2');
    expect(running).toBe(false);
    expect(kills).toBe(1);
  });

  it('allocates distinct Tor SOCKS5 stream identities, bridges HTTP CONNECT safely, rotates 1 session, and compares IPs', async () => {
    const mockTor = await startMockSocks5TorServer();
    cleanups.push(() => mockTor.close());

    const httpTarget = http.createServer((req, res) => {
      if (req.url === '/ip') {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ip: '198.51.100.77' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain', Connection: 'close' });
      res.end('ok');
    });
    await new Promise((r) => httpTarget.listen(0, '127.0.0.1', r));
    const targetPort = httpTarget.address().port;
    cleanups.push(() => new Promise((r) => httpTarget.close(() => r())));

    const torService = new TorService({
      getSettings: () => ({ torSocksPort: mockTor.port }),
    });
    const proxyManager = new ProxyManager({
      torService,
      getSettings: () => ({
        torSocksPort: mockTor.port,
        egressCheckUrl: `http://127.0.0.1:${targetPort}/ip`,
        egressFallbackUrl: `http://127.0.0.1:${targetPort}/ip`,
      }),
    });
    cleanups.push(() => proxyManager.shutdown());

    const b1 = await proxyManager.configureSessionProxy('s1', { providerId: 'tor', sharedAllowed: true });
    const b2 = await proxyManager.configureSessionProxy('s2', { providerId: 'tor', sharedAllowed: true });
    expect(b1.providerId).toBe('tor');
    expect(b1.proxyType).toBe(PROXY_TYPES.TOR);
    expect(b1.hasAuth).toBe(true);
    expect(b2.allocationId).not.toBe(b1.allocationId);

    // Launch both routes through bridge & verify egress
    const prep1 = await proxyManager.prepareForLaunch('s1');
    const prep2 = await proxyManager.prepareForLaunch('s2');
    expect(prep1.proxy.server.startsWith('http://127.0.0.1:')).toBe(true);
    expect(prep2.proxy.server).not.toBe(prep1.proxy.server);
    expect(prep1.verification.status).toBe(PROXY_STATUS.VERIFIED);
    expect(prep1.verification.observedIp).toBe('198.51.100.77');

    // Current Tor isolation form: a fixed `<torS0X>` username prefix and a
    // distinct random password per session (legacy `ak_` usernames removed).
    expect(mockTor.seenUsers.every((u) => u === '<torS0X>0')).toBe(true);
    expect(new Set(mockTor.seenPasswords).size).toBe(2);

    // Identical exit IP across both sessions MUST be clearly reported
    const comparison = proxyManager.compareSessionEgress();
    expect(comparison.separationVerified).toBe(false);
    expect(comparison.sharedIpGroups).toEqual([{ ip: '198.51.100.77', sessionIds: ['s1', 's2'] }]);

    // Rotate only s1
    const rot = await proxyManager.rotateSessionProxy('s1');
    expect(rot.rotated).toBe(true);
    expect(rot.supported).toBe(true);
    expect(new Set(mockTor.seenPasswords).size).toBe(3);
  });
});
