import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createDelayedWorker({ launchDelay = 25, closeDelay = 25, failLaunch = false } = {}) {
  let failures = failLaunch ? 1 : 0;
  return {
    async launch() {
      await delay(launchDelay);
      if (failures > 0) {
        failures -= 1;
        throw new Error('simulated launch failure');
      }
      return { pid: 4242, startedAt: new Date().toISOString() };
    },
    async close() {
      await delay(closeDelay);
    },
    onUnexpectedExit: () => () => {},
    getHealth: () => ({ running: true, pid: 4242 }),
    getCapabilities: () => ({ liveProxyRotation: true }),
    async applyProxy() {},
    async closeAllConnections() {},
  };
}

function createDelayedEmbeddedWorker(options = {}) {
  const worker = createDelayedWorker(options);
  return {
    ...worker,
    onStateChange: () => () => {},
    getNavigationState: () => ({ sessionId: null, url: 'about:blank' }),
  };
}

describe('F-03 per-session transition guard', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-transition-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function createManager({ embedded = false } = {}) {
    return new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => createDelayedWorker(),
      createEmbeddedWorker: embedded ? () => createDelayedEmbeddedWorker() : undefined,
    });
  }

  it('rejects a second start of the same session', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Double start' });

    const results = await Promise.allSettled([
      manager.startSession(session.id, { confirmDirect: true }),
      manager.startSession(session.id, { confirmDirect: true }),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason)).toMatch(/operation in progress/i);
    expect(manager._transitions.size).toBe(0);

    await manager.stopSession(session.id);
  });

  it('rejects a simultaneous external and embedded start for one session', async () => {
    const manager = createManager({ embedded: true });
    const session = manager.createSession({ name: 'External vs embedded' });

    const results = await Promise.allSettled([
      manager.startSession(session.id, { confirmDirect: true }),
      manager.startEmbeddedSession(session.id, { confirmDirect: true }),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason)).toMatch(/operation in progress/i);

    await manager.stopSession(session.id);
  });

  it('rejects deletion during an active start transition', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Start then delete' });

    const startPromise = manager.startSession(session.id, { confirmDirect: true });
    expect(() => manager.deleteSession(session.id)).toThrow(/operation in progress/i);

    await startPromise;
    await manager.stopSession(session.id);
    expect(manager.deleteSession(session.id).deleted).toBe(true);
  });

  it('rejects a start while a stop transition is active', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Stop then start' });
    await manager.startSession(session.id, { confirmDirect: true });

    const stopPromise = manager.stopSession(session.id);
    await expect(manager.startSession(session.id)).rejects.toThrow(/operation in progress/i);
    await stopPromise;

    expect(manager.getSession(session.id).status).toBe(SESSION_STATUS.STOPPED);
  });

  it('rejects rotation during an active start transition', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Rotate vs start' });
    manager._proxyManager = {
      rotateSessionProxy: vi.fn(),
      getBinding: () => null,
      stopMonitoring: vi.fn(),
    };

    const startPromise = manager.startSession(session.id, { confirmDirect: true });
    await expect(manager.rotateSessionProxy(session.id)).rejects.toThrow(
      /operation in progress/i
    );
    await startPromise;

    await manager.stopSession(session.id);
  });

  it('rejects rotation during an active stop transition', async () => {
    const manager = createManager();
    const session = manager.createSession({ name: 'Rotate vs stop' });
    await manager.startSession(session.id, { confirmDirect: true });
    manager._proxyManager = {
      rotateSessionProxy: vi.fn(),
      getBinding: () => null,
      stopMonitoring: vi.fn(),
    };

    const stopPromise = manager.stopSession(session.id);
    await expect(manager.rotateSessionProxy(session.id)).rejects.toThrow(
      /operation in progress/i
    );
    await stopPromise;
  });

  it('does not block two independent sessions starting simultaneously', async () => {
    const manager = createManager();
    const s1 = manager.createSession({ name: 'Independent A' });
    const s2 = manager.createSession({ name: 'Independent B' });

    const started = await Promise.all([
      manager.startSession(s1.id, { confirmDirect: true }),
      manager.startSession(s2.id, { confirmDirect: true }),
    ]);

    expect(started.map((s) => s.status)).toEqual([
      SESSION_STATUS.RUNNING,
      SESSION_STATUS.RUNNING,
    ]);
    expect(manager._transitions.size).toBe(0);

    await Promise.all([manager.stopSession(s1.id), manager.stopSession(s2.id)]);
  });

  it('releases the guard after a failed start so a later retry can proceed', async () => {
    let attempts = 0;
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      // The first worker fails, the second succeeds.
      createWorker: () => createDelayedWorker({ failLaunch: attempts++ === 0 }),
    });
    const session = manager.createSession({ name: 'Retry after failure' });

    await expect(manager.startSession(session.id, { confirmDirect: true })).rejects.toThrow(/simulated launch failure/);
    expect(manager._transitions.size).toBe(0);

    const retried = await manager.startSession(session.id, { confirmDirect: true });
    expect(retried.status).toBe(SESSION_STATUS.RUNNING);
    await manager.stopSession(session.id);
  });
});
