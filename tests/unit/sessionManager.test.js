import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { ProfileLockManager } from '../../src/core/session-manager/profileLock.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

function createFakeWorker({ shouldFailLaunch = false } = {}) {
  const exitListeners = new Set();
  let running = false;
  let lastLaunchOptions = null;

  return {
    getLastLaunchOptions: () => lastLaunchOptions,
    triggerUnexpectedExit: (reason = 'Crash') => {
      running = false;
      for (const fn of exitListeners) fn({ reason });
    },
    onUnexpectedExit(fn) {
      exitListeners.add(fn);
      return () => exitListeners.delete(fn);
    },
    async launch(options) {
      lastLaunchOptions = options;
      if (shouldFailLaunch) {
        throw new Error('Simulated launch failure');
      }
      running = true;
      return { pid: 42424, startedAt: new Date().toISOString() };
    },
    async close() {
      running = false;
    },
    getHealth() {
      return { running, pid: running ? 42424 : null };
    },
  };
}

describe('SessionManager & ProfileLockManager', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-internal-test-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('creates, persists, starts, and stops sessions without leaking proxy secrets', async () => {
    const workers = [];
    const loggedEntries = [];
    const fakeLogger = {
      info: (msg, meta) => loggedEntries.push({ msg, meta }),
      warn: (msg, meta) => loggedEntries.push({ msg, meta }),
      error: (msg, meta) => loggedEntries.push({ msg, meta }),
    };

    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      logger: fakeLogger,
      createWorker: () => {
        const w = createFakeWorker();
        workers.push(w);
        return w;
      },
    });

    const created = manager.createSession({
      name: 'Work Profile',
      startUrl: 'https://example.com',
      proxy: {
        server: 'http://127.0.0.1:8888',
        username: 'proxy-user-secret',
        password: 'proxy-pass-secret',
      },
    });

    expect(created.status).toBe(SESSION_STATUS.STOPPED);
    expect(created.proxy).toEqual({
      server: 'http://127.0.0.1:8888',
      hasAuth: true,
      bypass: '',
    });

    // Public API and persisted JSON must never contain proxy credentials.
    const serializedState = JSON.stringify(manager.listSessions());
    const persistedJson = fs.readFileSync(sessionsFile, 'utf8');
    const serializedLogs = JSON.stringify(loggedEntries);
    for (const secret of ['proxy-user-secret', 'proxy-pass-secret']) {
      expect(serializedState).not.toContain(secret);
      expect(persistedJson).not.toContain(secret);
      expect(serializedLogs).not.toContain(secret);
    }

    const started = await manager.startSession(created.id, { confirmDirect: true });
    expect(started.status).toBe(SESSION_STATUS.RUNNING);
    expect(started.pid).toBe(42424);
    expect(workers[0].getLastLaunchOptions().proxy.password).toBe('proxy-pass-secret');

    // Profile lock file exists while running.
    const lockPath = path.join(profilesDir, created.profileId, '.ak-session.lock');
    expect(fs.existsSync(lockPath)).toBe(true);

    const stopped = await manager.stopSession(created.id);
    expect(stopped.status).toBe(SESSION_STATUS.STOPPED);
    expect(stopped.pid).toBe(null);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('prevents simultaneous use of the same profile and recovers stale locks', async () => {
    const lockManagerAlive = new ProfileLockManager({ isProcessAlive: () => true });
    const profileDir = path.join(profilesDir, 'prof_a');

    const lock1 = lockManagerAlive.acquire(profileDir, 'sess_1');
    expect(() => lockManagerAlive.acquire(profileDir, 'sess_2')).toThrow(/already in use/i);
    lock1.release();

    // Simulate stale lock from a dead process.
    const lockPath = path.join(profileDir, '.ak-session.lock');
    fs.writeFileSync(lockPath, JSON.stringify({ sessionId: 'crashed', pid: 999999 }), 'utf8');

    const lockManagerDead = new ProfileLockManager({ isProcessAlive: () => false });
    const lock2 = lockManagerDead.acquire(profileDir, 'sess_3');
    expect(fs.existsSync(lockPath)).toBe(true);
    lock2.release();
  });

  it('handles launch failures and unexpected browser exits cleanly', async () => {
    let failMode = true;
    let lastWorker = null;
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => {
        lastWorker = createFakeWorker({ shouldFailLaunch: failMode });
        return lastWorker;
      },
    });

    const created = manager.createSession({ name: 'Crash Test' });
    await expect(manager.startSession(created.id, { confirmDirect: true })).rejects.toThrow(/Simulated launch failure/);
    expect(manager.getSession(created.id).status).toBe(SESSION_STATUS.ERROR);
    expect(
      fs.existsSync(path.join(profilesDir, created.profileId, '.ak-session.lock'))
    ).toBe(false);

    // Retry cleanly and simulate unexpected browser window close.
    failMode = false;
    await manager.startSession(created.id, { confirmDirect: true });
    expect(manager.getSession(created.id).status).toBe(SESSION_STATUS.RUNNING);

    lastWorker.triggerUnexpectedExit('Window closed by user');
    const afterExit = manager.getSession(created.id);
    expect(afterExit.status).toBe(SESSION_STATUS.ERROR);
    expect(afterExit.lastError).toContain('Window closed by user');
    expect(
      fs.existsSync(path.join(profilesDir, created.profileId, '.ak-session.lock'))
    ).toBe(false);
  });

  it('enforces maxConcurrentSessions limit and reloads saved sessions across instances', async () => {
    const manager1 = new SessionManager({
      profilesDir,
      sessionsFile,
      maxConcurrentSessions: 1,
      createWorker: () => createFakeWorker(),
    });

    const s1 = manager1.createSession({ name: 'Session One' });
    const s2 = manager1.createSession({ name: 'Session Two' });

    await manager1.startSession(s1.id, { confirmDirect: true });
    await expect(manager1.startSession(s2.id, { confirmDirect: true })).rejects.toThrow(/Maximum concurrent sessions/);
    await manager1.shutdownAll();

    // New SessionManager instance reloads persisted sessions as stopped.
    const manager2 = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => createFakeWorker(),
    });
    const reloaded = manager2.listSessions();
    expect(reloaded).toHaveLength(2);
    expect(reloaded.every((s) => s.status === SESSION_STATUS.STOPPED)).toBe(true);
  });
});
