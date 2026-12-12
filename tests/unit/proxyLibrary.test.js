import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ProxyManager } from '../../src/core/proxy-manager/proxyManager.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';

function createFakeLibraryRepository() {
  const rows = new Map();
  return {
    rows,
    create(record) {
      const now = new Date().toISOString();
      const row = { ...record, createdAt: now, updatedAt: now };
      rows.set(row.id, row);
      return { ...row };
    },
    getById(id) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    listAll() {
      return [...rows.values()].map((row) => ({ ...row }));
    },
    findByServer(server) {
      return [...rows.values()].find((row) => row.server === server) || null;
    },
    update(id, patch) {
      const row = rows.get(id);
      if (!row) return null;
      Object.assign(row, patch, { updatedAt: new Date().toISOString() });
      return { ...row };
    },
    deleteById(id) {
      return rows.delete(id);
    },
  };
}

function createFakeSecretStore() {
  const secrets = new Map();
  return {
    secrets,
    saveSecret: (key, value) => secrets.set(key, value),
    loadSecret: (key) => secrets.get(key) || null,
    deleteSecret: (key) => secrets.delete(key),
  };
}

function fakeWorker() {
  return {
    async launch() {
      return { pid: 4242, startedAt: new Date().toISOString() };
    },
    async close() {},
    onUnexpectedExit: () => () => {},
    getHealth: () => ({ running: true, pid: 4242 }),
  };
}

function startTargetServer() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ip: '127.0.0.1', path: req.url }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}/json`,
        close: () => new Promise((done) => server.close(() => done())),
      })
    );
  });
}

function startProxy({ requireAuth = false } = {}) {
  const expected = `Basic ${Buffer.from('libuser:lib-secret').toString('base64')}`;
  const requests = [];
  const server = http.createServer((req, res) => {
    const authOk = !requireAuth || req.headers['proxy-authorization'] === expected;
    requests.push({ url: req.url, authOk });
    if (!authOk) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="Library-Test"' });
      res.end();
      return;
    }
    let target;
    try {
      target = new URL(req.url);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const upstream = http.request(
      { hostname: target.hostname, port: target.port || 80, path: `${target.pathname}${target.search}`, method: req.method, headers: { ...req.headers, host: target.host } },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers);
        up.pipe(res);
      }
    );
    upstream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502);
        res.end();
      } else {
        res.destroy();
      }
    });
    req.pipe(upstream);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        requests,
        close: () => new Promise((done) => {
          server.closeAllConnections?.();
          server.close(() => done());
        }),
      })
    );
  });
}

async function closedPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe('Proxy library and bulk assignment', () => {
  let tempRoot;
  let profilesDir;
  let embeddedProfilesDir;
  let sessionsFile;
  let libraryRepo;
  let secretStore;
  let proxyManager;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-proxy-lib-'));
    profilesDir = path.join(tempRoot, 'profiles');
    embeddedProfilesDir = path.join(tempRoot, 'embedded-profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
    libraryRepo = createFakeLibraryRepository();
    secretStore = createFakeSecretStore();
    proxyManager = new ProxyManager({
      proxyLibraryRepository: libraryRepo,
      secretStore,
      getSettings: () => ({}),
    });
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('creates library entries with credentials only in the vault', () => {
    const entry = proxyManager.createProxyLibraryEntry({
      label: 'Office proxy',
      proxyType: 'datacenter',
      proxy: { server: 'http://127.0.0.1:8080', username: 'libuser', password: 'lib-secret' },
    });

    expect(entry.label).toBe('Office proxy');
    expect(entry.server).toBe('http://127.0.0.1:8080');
    expect(entry.hasAuth).toBe(true);
    expect(JSON.stringify(entry)).not.toContain('lib-secret');
    expect(secretStore.secrets.get(`proxy_library_${entry.id}`)).toEqual({
      username: 'libuser',
      password: 'lib-secret',
    });
    expect(proxyManager.listProxyLibrary()).toHaveLength(1);
  });

  it('rejects duplicate servers, invalid labels and invalid proxy URLs', () => {
    proxyManager.createProxyLibraryEntry({
      label: 'First',
      proxy: { server: 'http://127.0.0.1:8080' },
    });
    expect(() =>
      proxyManager.createProxyLibraryEntry({ label: 'Second', proxy: { server: 'http://127.0.0.1:8080' } })
    ).toThrow(/already exists/i);
    expect(() =>
      proxyManager.createProxyLibraryEntry({ label: '', proxy: { server: 'http://127.0.0.1:8081' } })
    ).toThrow(/label/i);
    expect(() =>
      proxyManager.createProxyLibraryEntry({ label: 'Bad', proxy: { server: 'file:///etc/passwd' } })
    ).toThrow(/protocol/i);
  });

  it('updates and deletes entries, keeping the vault in sync', () => {
    const entry = proxyManager.createProxyLibraryEntry({
      label: 'Before',
      proxy: { server: 'http://127.0.0.1:8080', username: 'u', password: 'p' },
    });

    const updated = proxyManager.updateProxyLibraryEntry(entry.id, { label: 'After' });
    expect(updated.label).toBe('After');
    expect(updated.hasAuth).toBe(true);

    const cleared = proxyManager.updateProxyLibraryEntry(entry.id, {
      proxy: { server: 'http://127.0.0.1:8080' },
    });
    expect(cleared.hasAuth).toBe(false);
    expect(secretStore.secrets.has(`proxy_library_${entry.id}`)).toBe(false);

    proxyManager.deleteProxyLibraryEntry(entry.id);
    expect(libraryRepo.rows.size).toBe(0);
  });

  it(
    'tests a saved entry against a real local proxy, including authentication failures',
    async () => {
      const target = await startTargetServer();
      const proxy = await startProxy({ requireAuth: true });
      const manager = new ProxyManager({
        proxyLibraryRepository: libraryRepo,
        secretStore,
        getSettings: () => ({ egressCheckUrl: target.url }),
      });

      try {
        const entry = manager.createProxyLibraryEntry({
          label: 'Auth proxy',
          proxy: {
            server: `http://127.0.0.1:${proxy.port}`,
            username: 'libuser',
            password: 'lib-secret',
          },
        });

        const ok = await manager.testProxyLibraryEntry(entry.id);
        expect(ok.ok).toBe(true);
        expect(ok.category).toBe('connected');
        expect(proxy.requests.some((r) => r.authOk)).toBe(true);

        // Same proxy without credentials must report an auth failure.
        const bad = await manager.testProxyConnection({
          proxy: { server: `http://127.0.0.1:${proxy.port}` },
        });
        expect(bad.ok).toBe(false);
        expect(bad.category).toBe('auth_failed');
        expect(JSON.stringify(bad)).not.toContain('lib-secret');

        // Closed port must report unreachable, not success.
        const port = await closedPort();
        const unreachable = await manager.testProxyConnection({
          proxy: { server: `http://127.0.0.1:${port}` },
          timeoutMs: 3000,
        });
        expect(unreachable.ok).toBe(false);
        expect(unreachable.category).toBe('proxy_unreachable');
      } finally {
        await proxy.close();
        await target.close();
      }
    },
    30_000
  );

  it('assigns a library entry to sessions and enforces the sharing rule', async () => {
    const manager = new SessionManager({
      profilesDir,
      embeddedProfilesDir,
      sessionsFile,
      proxyManager,
      createWorker: () => fakeWorker(),
    });
    const entry = proxyManager.createProxyLibraryEntry({
      label: 'Bulk',
      proxy: { server: 'http://127.0.0.1:8080' },
    });

    const s1 = manager.createSession({ name: 'One' });
    const s2 = manager.createSession({ name: 'Two' });
    const s3 = manager.createSession({ name: 'Three' });

    await expect(
      manager.assignProxyLibraryToSessions(entry.id, [s1.id, s2.id])
    ).rejects.toThrow(/explicit sharing/i);

    const assigned = await manager.assignProxyLibraryToSessions(entry.id, [s1.id, s2.id], {
      sharedAllowed: true,
    });
    expect(assigned.assigned).toHaveLength(2);
    expect(proxyManager.getBinding(s1.id).server).toBe('http://127.0.0.1:8080');
    expect(proxyManager.getBinding(s2.id).sharedAllowed).toBe(true);

    // A third session cannot reuse the endpoint without sharing.
    await expect(
      manager.assignProxyLibraryToSessions(entry.id, [s3.id], { sharedAllowed: false })
    ).rejects.toThrow(/already assigned/i);
  });

  it('pre-validates every target before assigning any', async () => {
    const manager = new SessionManager({
      profilesDir,
      embeddedProfilesDir,
      sessionsFile,
      proxyManager,
      createWorker: () => fakeWorker(),
    });
    const entry = proxyManager.createProxyLibraryEntry({
      label: 'Atomic',
      proxy: { server: 'http://127.0.0.1:8080' },
    });
    const s1 = manager.createSession({ name: 'Valid' });
    await manager.startSession(s1.id, { confirmDirect: true });

    const s2 = manager.createSession({ name: 'Stopped' });
    await expect(
      manager.assignProxyLibraryToSessions(entry.id, [s2.id, s1.id], { sharedAllowed: true })
    ).rejects.toThrow(/Stop session/);
    // Nothing was assigned to the stopped session either.
    expect(proxyManager.getBinding(s2.id)).toBeNull();

    await manager.stopSession(s1.id);
  });
});
