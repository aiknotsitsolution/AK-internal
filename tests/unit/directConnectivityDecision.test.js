import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';

function fakeWorker() {
  return {
    async launch() {
      return { pid: 1, startedAt: new Date().toISOString() };
    },
    async close() {},
    onUnexpectedExit: () => () => {},
    getHealth() {
      return { running: false, pid: null };
    },
  };
}

describe('Direct-connectivity decision and create-failure compensation', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-direct-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('records only an explicit direct-connectivity acknowledgement', () => {
    const calls = [];
    const privacyManager = {
      configurePrivacy: (sessionId, patch) => calls.push({ sessionId, patch }),
    };
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => fakeWorker(),
      privacyManager,
    });

    manager.createSession({ name: 'Acknowledged', directConnectivityAcknowledged: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].patch).toEqual({ directConnectivityAcknowledged: true });

    // Without acknowledgement creation still works for backward compatibility,
    // and no acknowledgement is recorded.
    manager.createSession({ name: 'Implicit' });
    expect(calls).toHaveLength(1);
  });

  it('requires an explicit confirmation before starting a direct session', async () => {
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => fakeWorker(),
    });
    const session = manager.createSession({ name: 'Direct start' });

    await expect(manager.startSession(session.id)).rejects.toThrow(
      /Confirm direct connectivity/i
    );
    // A refused start must not retain a worker or lock.
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);

    const started = await manager.startSession(session.id, { confirmDirect: true });
    expect(started.status).toBe('running');
    await manager.stopSession(session.id);
  });

  it('accepts a previously acknowledged direct session and a proxied session without confirmation', async () => {
    const privacyManager = {
      getProfile: () => ({ policy: { directConnectivityAcknowledged: true } }),
      getLaunchOptions: () => ({ webRtcPolicy: 'disable_non_proxied_udp' }),
      configurePrivacy: () => {},
    };
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => fakeWorker(),
      privacyManager,
    });

    const acknowledged = manager.createSession({ name: 'Acknowledged start' });
    const startedAcknowledged = await manager.startSession(acknowledged.id);
    expect(startedAcknowledged.status).toBe('running');
    await manager.stopSession(acknowledged.id);

    const proxied = manager.createSession({
      name: 'Proxied start',
      proxy: { server: 'http://127.0.0.1:8080' },
    });
    const startedProxied = await manager.startSession(proxied.id);
    expect(startedProxied.status).toBe('running');
    await manager.stopSession(proxied.id);
  });

  it('applies the same direct confirmation to embedded starts', async () => {
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => fakeWorker(),
      createEmbeddedWorker: () => fakeWorker(),
    });
    const session = manager.createSession({ name: 'Embedded direct' });

    await expect(manager.startEmbeddedSession(session.id)).rejects.toThrow(
      /Confirm direct connectivity/i
    );

    const started = await manager.startEmbeddedSession(session.id, { confirmDirect: true });
    expect(started.status).toBe('running');
    await manager.stopSession(session.id);
  });

  it('removes an orphan secret when creation fails after saving it', () => {
    const saved = [];
    const deleted = [];
    const secretStore = {
      saveSecret: (id, value) => saved.push({ id, value }),
      loadSecret: () => null,
      deleteSecret: (id) => deleted.push(id),
    };
    const failingRepository = {
      reconcileRuntimeStates: () => 0,
      listAll: () => [],
      create: () => {
        throw new Error('Simulated repository failure');
      },
      deleteById: () => {},
    };

    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => fakeWorker(),
      secretStore,
      sessionRepository: failingRepository,
    });

    expect(() =>
      manager.createSession({
        name: 'Fails',
        proxy: { server: 'http://127.0.0.1:8080', username: 'user', password: 'secret' },
      })
    ).toThrow(/Simulated repository failure/i);

    expect(saved).toHaveLength(1);
    expect(deleted).toContain(saved[0].id);
    // No half-created session remains in memory.
    expect(manager.listSessions()).toHaveLength(0);
  });

  it('cleans up a partial proxy allocation when creation fails', () => {
    const allocated = [];
    const cleaned = [];
    const failingRepository = {
      reconcileRuntimeStates: () => 0,
      listAll: () => [],
      create: () => {
        throw new Error('Simulated repository failure');
      },
      deleteById: () => {},
    };
    const proxyManager = {
      syncManualAllocationOnCreate: (id) => allocated.push(id),
      cleanupForDeletedSession: (id) => cleaned.push(id),
    };

    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => fakeWorker(),
      proxyManager,
      sessionRepository: failingRepository,
    });

    expect(() =>
      manager.createSession({
        name: 'Fails With Proxy',
        proxy: { server: 'http://127.0.0.1:8080' },
      })
    ).toThrow(/Simulated repository failure/i);

    expect(allocated).toHaveLength(1);
    expect(cleaned).toContain(allocated[0]);
  });
});
