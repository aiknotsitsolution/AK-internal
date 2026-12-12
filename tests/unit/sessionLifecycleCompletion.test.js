import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';
import { VERIFIED_MAX_CONCURRENT_SESSIONS } from '../../src/shared/constants/defaults.js';

function createSimpleWorker() {
  const exitListeners = new Set();
  return {
    onUnexpectedExit(fn) {
      exitListeners.add(fn);
      return () => exitListeners.delete(fn);
    },
    triggerUnexpectedExit(reason = 'Crashed') {
      for (const fn of exitListeners) fn({ reason });
    },
    async launch() {
      return { pid: 42424, startedAt: new Date().toISOString() };
    },
    async close() {},
    getHealth() {
      return { running: true, pid: 42424 };
    },
  };
}

function createGatedWorker() {
  const exitListeners = new Set();
  let resolveLaunch;
  let markLaunchStarted;
  const launchGate = new Promise((resolve) => {
    resolveLaunch = resolve;
  });
  const launchStarted = new Promise((resolve) => {
    markLaunchStarted = resolve;
  });

  return {
    launchStarted,
    resolveLaunch,
    onUnexpectedExit(fn) {
      exitListeners.add(fn);
      return () => exitListeners.delete(fn);
    },
    triggerUnexpectedExit(reason = 'Crashed') {
      for (const fn of exitListeners) fn({ reason });
    },
    async launch() {
      markLaunchStarted();
      await launchGate;
      return { pid: 5150, startedAt: new Date().toISOString() };
    },
    async close() {},
    getHealth() {
      return { running: true, pid: 5150 };
    },
  };
}

describe('CF-01 session lifecycle completion', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-lifecycle-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('removes the empty profile directory when session creation fails (F-16)', () => {
    const repository = {
      reconcileRuntimeStates: () => 0,
      listAll: () => [],
      create: () => {
        throw new Error('repository write failed');
      },
      updateStatus: () => {},
      updateMetadata: () => {},
      deleteById: () => {},
    };

    const manager = new SessionManager({
      profilesDir,
      sessionRepository: repository,
      createWorker: () => createSimpleWorker(),
    });

    expect(() => manager.createSession({ name: 'Failed create' })).toThrow(
      /repository write failed/
    );
    expect(manager.listSessions()).toHaveLength(0);
    expect(fs.existsSync(profilesDir)).toBe(true);
    expect(fs.readdirSync(profilesDir)).toEqual([]);
  });

  it('records an unexpected exit as error, never stopped (F-17)', async () => {
    const worker = createSimpleWorker();
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => worker,
    });

    const session = manager.createSession({ name: 'Crash mapping' });
    await manager.startSession(session.id, { confirmDirect: true });

    worker.triggerUnexpectedExit('Renderer process gone');

    const afterExit = manager.getSession(session.id);
    expect(afterExit.status).toBe(SESSION_STATUS.ERROR);
    expect(afterExit.status).not.toBe(SESSION_STATUS.STOPPED);
    expect(afterExit.lastError).toContain('Renderer process gone');
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);
  });

  it('defers an exit that arrives during a start and applies it after the guard releases', async () => {
    const worker = createGatedWorker();
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => worker,
    });

    const session = manager.createSession({ name: 'Exit during start' });
    const startPromise = manager.startSession(session.id, { confirmDirect: true });

    await worker.launchStarted;
    worker.triggerUnexpectedExit('Browser died while starting');
    worker.resolveLaunch();
    await startPromise;

    const finalState = manager.getSession(session.id);
    expect(finalState.status).toBe(SESSION_STATUS.ERROR);
    expect(finalState.lastError).toContain('Browser died while starting');
    expect(manager._activeWorkers.has(session.id)).toBe(false);
    expect(manager._activeLocks.has(session.id)).toBe(false);
    expect(manager._pendingExits.size).toBe(0);
    expect(manager._transitions.size).toBe(0);
  });

  it('does not turn an exit observed during a clean stop into an error', async () => {
    const worker = createSimpleWorker();
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      createWorker: () => worker,
    });

    const session = manager.createSession({ name: 'Stop wins race' });
    await manager.startSession(session.id, { confirmDirect: true });

    const stopPromise = manager.stopSession(session.id);
    worker.triggerUnexpectedExit('Exit observed during close');
    await stopPromise;

    const finalState = manager.getSession(session.id);
    expect(finalState.status).toBe(SESSION_STATUS.STOPPED);
    expect(finalState.lastError).toBe(null);
    expect(manager._pendingExits.size).toBe(0);
  });

  it('logs a capacity warning only when a start exceeds verified capacity', async () => {
    const warnings = [];
    const logger = {
      info: () => {},
      warn: (message, meta) => warnings.push({ message, meta }),
      error: () => {},
    };
    const manager = new SessionManager({
      profilesDir,
      sessionsFile,
      maxConcurrentSessions: VERIFIED_MAX_CONCURRENT_SESSIONS + 1,
      logger,
      createWorker: () => createSimpleWorker(),
    });

    const sessions = [1, 2, 3].map((n) => manager.createSession({ name: `Capacity ${n}` }));
    const capacityWarnings = () =>
      warnings.filter((entry) => entry.message === 'Starting a session above verified capacity');

    await manager.startSession(sessions[0].id, { confirmDirect: true });
    expect(capacityWarnings()).toHaveLength(0);

    await manager.startSession(sessions[1].id, { confirmDirect: true });
    expect(capacityWarnings()).toHaveLength(0);

    await manager.startSession(sessions[2].id, { confirmDirect: true });
    expect(capacityWarnings()).toHaveLength(1);
    expect(capacityWarnings()[0].meta.verifiedCapacity).toBe(VERIFIED_MAX_CONCURRENT_SESSIONS);

    await manager.shutdownAll();
  });
});
