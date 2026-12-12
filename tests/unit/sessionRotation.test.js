import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

function baseManager(options = {}) {
  return new SessionManager({
    profilesDir: options.profilesDir,
    sessionsFile: options.sessionsFile,
    createWorker: () => ({
      async launch() {
        return { pid: 1, startedAt: new Date().toISOString() };
      },
      async close() {},
      getHealth() {
        return { running: false, pid: null };
      },
    }),
  });
}

describe('Proxy rotation integrity', () => {
  let tempRoot;
  let profilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-rotate-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('refuses to rotate a running external session and persists nothing', async () => {
    const manager = baseManager({ profilesDir, sessionsFile });
    const session = manager.createSession({ name: 'External' });

    let rotateCalled = false;
    manager._proxyManager = {
      async rotateSessionProxy() {
        rotateCalled = true;
        return { rotated: true, supported: true };
      },
      getBinding: () => ({ server: 'http://127.0.0.1:8080', providerId: 'manual', policy: {} }),
      async verifySessionEgress() {
        return { status: 'verified' };
      },
    };
    manager._activeWorkers.set(session.id, {
      getCapabilities: () => ({ liveProxyRotation: false }),
    });
    manager._sessions.get(session.id).status = SESSION_STATUS.RUNNING;

    const before = manager.getSession(session.id).proxy;
    const result = await manager.rotateSessionProxy(session.id);

    expect(result.rotated).toBe(false);
    expect(result.supported).toBe(false);
    expect(result.reason).toMatch(/Stop the session/i);
    expect(rotateCalled).toBe(false);
    expect(manager.getSession(session.id).proxy).toEqual(before);
  });

  it('applies the route to a live embedded session before verification', async () => {
    const manager = baseManager({ profilesDir, sessionsFile });
    const session = manager.createSession({ name: 'Embedded' });

    const order = [];
    const binding = {
      server: 'http://127.0.0.1:8080',
      providerId: 'manual',
      hasAuth: false,
      bypass: '',
      policy: { proxyRequired: false, allowDirectFallback: true },
    };

    manager._proxyManager = {
      async rotateSessionProxy(_id, options) {
        order.push(`rotate:skip=${options.skipVerification === true}`);
        return { rotated: true, supported: true };
      },
      getBinding: () => binding,
      async verifySessionEgress() {
        order.push('verify');
        return { status: 'verified' };
      },
    };
    manager._activeWorkers.set(session.id, {
      getCapabilities: () => ({ liveProxyRotation: true }),
      async applyProxy() {
        order.push('apply');
      },
      async closeAllConnections() {
        order.push('close');
      },
    });
    manager._sessions.get(session.id).status = SESSION_STATUS.RUNNING;

    const result = await manager.rotateSessionProxy(session.id);

    expect(result.rotated).toBe(true);
    expect(order).toEqual(['rotate:skip=true', 'apply', 'close', 'verify']);
  });
});
