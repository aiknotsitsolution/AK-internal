import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

function createFakeWorker({
  launchError = null,
  closeError = null,
  onLaunch = null,
} = {}) {
  const calls = { launch: 0, close: [] };
  let created = false;
  return {
    calls,
    wasCreated: () => created,
    async launch() {
      calls.launch += 1;
      onLaunch?.();
      if (launchError) {
        // Emulates a browser that already exists when a later launch step fails.
        created = true;
        throw launchError;
      }
      created = true;
      return { pid: 4242, startedAt: new Date().toISOString() };
    },
    async close(options = {}) {
      calls.close.push(options);
      if (closeError) throw closeError;
      created = false;
    },
    onUnexpectedExit: () => () => {},
    getHealth: () => ({ running: created, pid: created ? 4242 : null }),
  };
}

describe('F-02 partial launch failure compensation', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-launch-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function createManager({ worker, embeddedWorker = null, proxyManager = null }) {
    return new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => worker,
      createEmbeddedWorker: embeddedWorker ? () => embeddedWorker : undefined,
      proxyManager,
    });
  }

  it('closes the worker and releases the lock when launch fails before browser creation', async () => {
    const worker = createFakeWorker({ launchError: new Error('launch failed early') });
    const manager = createManager({ worker });
    const session = manager.createSession({ name: 'Early failure' });

    await expect(manager.startSession(session.id, { confirmDirect: true })).rejects.toThrow('launch failed early');

    expect(worker.calls.close).toHaveLength(1);
    expect(worker.calls.close[0].force).toBe(true);
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);
    expect(manager.getSession(session.id).status).toBe(SESSION_STATUS.ERROR);
  });

  it('closes a partially created browser and does not orphan its lock', async () => {
    const worker = createFakeWorker({ launchError: new Error('failed after browser creation') });
    const manager = createManager({ worker });
    const session = manager.createSession({ name: 'Partial failure' });

    await expect(manager.startSession(session.id, { confirmDirect: true })).rejects.toThrow(
      'failed after browser creation'
    );

    expect(worker.wasCreated()).toBe(false); // close() ran
    expect(worker.calls.close).toHaveLength(1);
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);
  });

  it('closes the partial browser when a later launch step (handler registration) fails', async () => {
    let step = 0;
    const worker = createFakeWorker({
      launchError: new Error('handler registration failed'),
      onLaunch: () => {
        step += 1;
      },
    });
    const manager = createManager({ worker });
    const session = manager.createSession({ name: 'Handler failure' });

    await expect(manager.startSession(session.id, { confirmDirect: true })).rejects.toThrow('handler registration failed');

    expect(step).toBe(1);
    expect(worker.calls.close).toHaveLength(1);
    expect(manager._activeLocks.has(session.id)).toBe(false);
  });

  it('closes the embedded worker when embedded launch fails', async () => {
    const external = createFakeWorker();
    const embedded = createFakeWorker({ launchError: new Error('embedded launch failed') });
    const manager = createManager({ worker: external, embeddedWorker: embedded });
    const session = manager.createSession({ name: 'Embedded failure' });

    await expect(
      manager.startEmbeddedSession(session.id, { confirmDirect: true })
    ).rejects.toThrow('embedded launch failed');

    expect(embedded.calls.close).toHaveLength(1);
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);
  });

  it('retains tracking and preserves the launch error when worker cleanup itself fails', async () => {
    const worker = createFakeWorker({
      launchError: new Error('original launch error'),
      closeError: new Error('cleanup also failed'),
    });
    const manager = createManager({ worker });
    const session = manager.createSession({ name: 'Cleanup failure' });

    await expect(manager.startSession(session.id, { confirmDirect: true })).rejects.toThrow('original launch error');

    expect(manager.getSession(session.id).status).toBe(SESSION_STATUS.ERROR);
    expect(manager.getSession(session.id).lastError).toBe('original launch error');
    expect(manager._activeWorkers.has(session.id)).toBe(true);
    expect(manager._activeLocks.has(session.id)).toBe(true);

    // Unsafe restart must be refused while the old runtime is unresolved.
    await expect(manager.startSession(session.id)).rejects.toThrow(/not cleaned up/i);
  });

  it('releases the network allocation only after cleanup is confirmed', async () => {
    const releaseRuntimeRoute = vi.fn(async () => {});
    const proxyManager = {
      getBinding: () => ({ server: 'http://127.0.0.1:9', policy: {} }),
      prepareForLaunch: async () => ({
        proxy: { server: 'http://127.0.0.1:9' },
        policy: { proxyRequired: false, allowDirectFallback: true },
      }),
      releaseRuntimeRoute,
    };

    const failingWorker = createFakeWorker({
      launchError: new Error('launch failed'),
      closeError: new Error('cleanup failed'),
    });
    const failingManager = createManager({ worker: failingWorker, proxyManager });
    const failingSession = failingManager.createSession({ name: 'No release on failure' });

    await expect(failingManager.startSession(failingSession.id)).rejects.toThrow('launch failed');
    expect(releaseRuntimeRoute).not.toHaveBeenCalled();

    const cleanWorker = createFakeWorker({ launchError: new Error('launch failed') });
    const cleanManager = createManager({ worker: cleanWorker, proxyManager });
    const cleanSession = cleanManager.createSession({ name: 'Release on success' });

    await expect(cleanManager.startSession(cleanSession.id)).rejects.toThrow('launch failed');
    expect(releaseRuntimeRoute).toHaveBeenCalledTimes(1);
  });
});
