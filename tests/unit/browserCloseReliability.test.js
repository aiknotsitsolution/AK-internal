import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { ProfileLockManager } from '../../src/core/session-manager/profileLock.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

function attachBrowserState(worker, { contextClose, pid = 4242 }) {
  worker._context = { close: contextClose };
  worker._running = true;
  worker._pid = pid;
}

function createWorker({ contextClose, pid, alive = false, terminate = vi.fn(async () => {}) }) {
  const worker = new LocalPlaywrightWorker({
    terminateProcessTree: terminate,
    isProcessAlive: () => alive,
  });
  attachBrowserState(worker, { contextClose, pid });
  return { worker, terminate };
}

describe('F-01 reliable browser shutdown', () => {
  it('clears state after a successful graceful close without touching the process tree', async () => {
    const terminate = vi.fn(async () => {});
    const worker = new LocalPlaywrightWorker({ terminateProcessTree: terminate });
    attachBrowserState(worker, { contextClose: async () => {} });

    await worker.close();

    expect(worker._running).toBe(false);
    expect(worker._context).toBe(null);
    expect(worker._pid).toBe(null);
    expect(terminate).not.toHaveBeenCalled();
  });

  it('terminates the process tree after a close timeout and only then reports closed', async () => {
    const { worker, terminate } = createWorker({
      contextClose: () => new Promise(() => {}),
      alive: false,
    });

    await worker.close({ timeoutMs: 20, confirmTimeoutMs: 50 });

    expect(terminate).toHaveBeenCalledWith(4242);
    expect(worker._running).toBe(false);
    expect(worker._pid).toBe(null);
  });

  it('supports force termination when the graceful close hangs', async () => {
    const { worker, terminate } = createWorker({
      contextClose: () => new Promise(() => {}),
      alive: false,
    });

    await worker.close({ force: true, timeoutMs: 20, confirmTimeoutMs: 50 });

    expect(terminate).toHaveBeenCalledTimes(1);
    expect(worker._context).toBe(null);
  });

  it('rejects and retains tracking when force termination cannot be confirmed', async () => {
    const { worker, terminate } = createWorker({
      contextClose: () => new Promise(() => {}),
      alive: true,
    });

    await expect(
      worker.close({ force: true, timeoutMs: 20, confirmTimeoutMs: 30 })
    ).rejects.toThrow(/could not be confirmed/i);

    expect(terminate).toHaveBeenCalledWith(4242);
    // Never pretend the browser is gone.
    expect(worker._running).toBe(true);
    expect(worker._pid).toBe(4242);
    expect(worker._context).not.toBe(null);
  });

  it('rejects and retains tracking when the PID is unavailable', async () => {
    const { worker } = createWorker({
      contextClose: () => new Promise(() => {}),
      pid: null,
      alive: false,
    });

    await expect(worker.close({ timeoutMs: 20, confirmTimeoutMs: 20 })).rejects.toThrow(
      /could not be confirmed/i
    );
    expect(worker._running).toBe(true);
    expect(worker._pid).toBe(null);
    expect(worker._context).not.toBe(null);
  });
});

describe('F-01 profile lock crash recovery', () => {
  let tempRoot;
  let profileDir;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-lock-unit-'));
    profileDir = path.join(tempRoot, 'profile');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function lockFile() {
    return path.join(profileDir, '.ak-session.lock');
  }

  it('keeps the lock when the app process is gone but the browser PID is alive', () => {
    const owner = new ProfileLockManager({ isProcessAlive: () => true });
    const handle = owner.acquire(profileDir, 's1');
    handle.setBrowserPid(999);

    const raw = JSON.parse(fs.readFileSync(lockFile(), 'utf8'));
    expect(raw.browserPid).toBe(999);

    // Simulates a restarted app: its own PID differs, but the browser child lives.
    const contender = new ProfileLockManager({ isProcessAlive: (pid) => pid === 999 });
    expect(() => contender.acquire(profileDir, 's2')).toThrow(/browser PID 999/);

    handle.release();
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  it('removes the lock when both the app and browser PIDs are gone', () => {
    const owner = new ProfileLockManager({ isProcessAlive: () => true });
    const handle = owner.acquire(profileDir, 's1');
    handle.setBrowserPid(999);

    const contender = new ProfileLockManager({ isProcessAlive: () => false });
    const next = contender.acquire(profileDir, 's2');
    expect(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).sessionId).toBe('s2');
    next.release();
  });

  it('does not let another session overwrite the browser PID', () => {
    const owner = new ProfileLockManager({ isProcessAlive: () => true });
    const handle = owner.acquire(profileDir, 's1');
    handle.setBrowserPid(999);

    const other = new ProfileLockManager({ isProcessAlive: () => true });
    // The lock belongs to s1, but _updateBrowserPid is only reachable through a
    // handle; simulate a stale handle calling after ownership changed.
    other._updateBrowserPid(lockFile(), 's2', 1234);

    expect(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).browserPid).toBe(999);
    handle.release();
  });
});

describe('F-01 profile lock retention through SessionManager', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-close-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function createFlakyWorker() {
    let closeBehaviour = 'reject';
    return {
      setCloseBehaviour(next) {
        closeBehaviour = next;
      },
      async launch() {
        return { pid: 4242, startedAt: new Date().toISOString() };
      },
      async close() {
        if (closeBehaviour === 'reject') {
          throw new Error('Failed to close browser cleanly and process termination could not be confirmed.');
        }
        if (closeBehaviour === 'slow') {
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
      },
      onUnexpectedExit: () => () => {},
      getHealth: () => ({ running: true, pid: 4242 }),
    };
  }

  it('keeps the lock and worker after an unconfirmed close, blocks restart, and recovers on retry', async () => {
    const worker = createFlakyWorker();
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => worker,
    });
    const session = manager.createSession({ name: 'Locked' });

    await manager.startSession(session.id, { confirmDirect: true });
    await expect(manager.stopSession(session.id)).rejects.toThrow(/could not be confirmed/i);

    expect(manager.getSession(session.id).status).toBe(SESSION_STATUS.ERROR);
    expect(manager._activeWorkers.has(session.id)).toBe(true);
    expect(manager._activeLocks.has(session.id)).toBe(true);
    expect(fs.existsSync(path.join(profilesDir, session.profileId, '.ak-session.lock'))).toBe(true);

    // A restart must be refused while the old runtime may still be alive.
    await expect(manager.startSession(session.id)).rejects.toThrow(/not cleaned up/i);

    // Retry stop after the process is confirmed gone.
    worker.setCloseBehaviour('resolve');
    const stopped = await manager.stopSession(session.id);
    expect(stopped.status).toBe(SESSION_STATUS.STOPPED);
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);
    expect(fs.existsSync(path.join(profilesDir, session.profileId, '.ak-session.lock'))).toBe(false);
  });

  it('rejects a second stop while the first is still in progress', async () => {
    const worker = createFlakyWorker();
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => worker,
    });
    const session = manager.createSession({ name: 'Concurrent stop' });
    await manager.startSession(session.id, { confirmDirect: true });

    worker.setCloseBehaviour('slow');
    const firstStop = manager.stopSession(session.id);
    await expect(manager.stopSession(session.id)).rejects.toThrow(/operation in progress/i);
    await firstStop;

    expect(manager.getSession(session.id).status).toBe(SESSION_STATUS.STOPPED);
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);
  });
});
