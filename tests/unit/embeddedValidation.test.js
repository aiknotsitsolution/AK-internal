import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateEmbeddedBounds, validateEmbeddedTabId, validateEmbeddedUrl } from '../../src/shared/validation/embedded.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';

function createFakeEmbeddedWorker() {
  const exitListeners = new Set();
  const stateListeners = new Set();
  const tabCalls = [];
  let running = false;
  let lastLaunch = null;
  let navState = {
    sessionId: null,
    url: 'about:blank',
    title: '',
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    lastError: null,
  };

  return {
    getLastLaunch: () => lastLaunch,
    getTabCalls: () => tabCalls,
    openTab(url) {
      tabCalls.push(['open', url]);
      return { ...navState, tabs: [{ id: 'tab-1', isActive: true }], activeTabId: 'tab-1' };
    },
    selectTab(tabId) {
      tabCalls.push(['select', tabId]);
      return { ...navState, activeTabId: tabId };
    },
    closeTab(tabId) {
      tabCalls.push(['close', tabId]);
      return { ...navState };
    },
    onUnexpectedExit(fn) {
      exitListeners.add(fn);
      return () => exitListeners.delete(fn);
    },
    onStateChange(fn) {
      stateListeners.add(fn);
      return () => stateListeners.delete(fn);
    },
    getNavigationState: () => ({ ...navState }),
    async launch(options) {
      lastLaunch = options;
      running = true;
      navState = { ...navState, sessionId: options.sessionId, url: options.startUrl };
      return { pid: 9001, startedAt: new Date().toISOString() };
    },
    async navigate(url) {
      navState = { ...navState, url, canGoBack: true };
      return { ...navState };
    },
    goBack() {
      navState = { ...navState, canGoBack: false, canGoForward: true };
      return { ...navState };
    },
    goForward() {
      navState = { ...navState, canGoBack: true, canGoForward: false };
      return { ...navState };
    },
    reload() {
      return { ...navState };
    },
    setBounds() {},
    setVisible() {},
    async close() {
      running = false;
    },
    getHealth: () => ({ running, pid: running ? 9001 : null }),
  };
}

describe('Embedded validation & SessionManager integration', () => {
  let tempRoot;
  let profilesDir;
  let embeddedProfilesDir;
  let sessionsFile;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-emb-unit-'));
    profilesDir = path.join(tempRoot, 'profiles');
    embeddedProfilesDir = path.join(tempRoot, 'embedded-profiles');
    sessionsFile = path.join(tempRoot, 'sessions.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('validates embedded URLs strictly to http/https only', () => {
    expect(validateEmbeddedUrl('https://example.com/path')).toEqual({
      valid: true,
      value: 'https://example.com/path',
    });
    expect(validateEmbeddedUrl('http://127.0.0.1:8080')).toEqual({
      valid: true,
      value: 'http://127.0.0.1:8080/',
    });

    expect(validateEmbeddedUrl('file:///C:/Windows/win.ini').valid).toBe(false);
    expect(validateEmbeddedUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateEmbeddedUrl('data:text/html,<h1>x</h1>').valid).toBe(false);
    expect(validateEmbeddedUrl('chrome://settings').valid).toBe(false);
    expect(validateEmbeddedUrl('about:blank').valid).toBe(false);
    expect(validateEmbeddedUrl('not-a-url').valid).toBe(false);
    expect(validateEmbeddedUrl('').valid).toBe(false);
  });

  it('validates viewport bounds rectangles', () => {
    expect(validateEmbeddedBounds({ x: 10.4, y: 20.6, width: 800, height: 500 })).toEqual({
      valid: true,
      value: { x: 10, y: 21, width: 800, height: 500 },
    });
    expect(validateEmbeddedBounds({ x: -1, y: 0, width: 100, height: 100 }).valid).toBe(false);
    expect(validateEmbeddedBounds(null).valid).toBe(false);
  });

  it('validates embedded tab IDs strictly', () => {
    expect(validateEmbeddedTabId('tab-1')).toEqual({ valid: true, value: 'tab-1' });
    expect(validateEmbeddedTabId(' tab-12 ')).toEqual({ valid: true, value: 'tab-12' });
    for (const bad of ['', 'tab-', 'tab-abc', '../tab-1', 'tab-1;rm', 'tab-12345', 42, null]) {
      expect(validateEmbeddedTabId(bad).valid).toBe(false);
    }
  });

  it('uses separate embedded profile directory and prevents simultaneous external + embedded launch', async () => {
    const embWorkers = [];
    const extWorker = {
      onUnexpectedExit: () => () => {},
      async launch() {
        return { pid: 7777, startedAt: new Date().toISOString() };
      },
      async close() {},
    };

    const manager = new SessionManager({
      profilesDir,
      embeddedProfilesDir,
      sessionsFile,
      createWorker: () => extWorker,
      createEmbeddedWorker: () => {
        const w = createFakeEmbeddedWorker();
        embWorkers.push(w);
        return w;
      },
    });

    const session = manager.createSession({ name: 'Hybrid Profile' });
    const started = await manager.startEmbeddedSession(session.id, {
      startUrl: 'https://example.com',
      confirmDirect: true,
    });

    expect(started.status).toBe(SESSION_STATUS.RUNNING);
    expect(started.runtimeMode).toBe('embedded');
    expect(embWorkers[0].getLastLaunch().profileDir).toBe(
      path.join(embeddedProfilesDir, session.profileId)
    );
    expect(embWorkers[0].getLastLaunch().profileDir).not.toBe(
      path.join(profilesDir, session.profileId)
    );

    // Cannot start external while embedded is active for the same session.
    await expect(manager.startSession(session.id)).rejects.toThrow(/already running/);

    // Invalid navigation URL rejected cleanly.
    await expect(manager.navigateEmbedded(session.id, 'file:///etc/passwd')).rejects.toThrow(
      /Only http/
    );

    // Valid navigation + history methods work.
    const nav = await manager.navigateEmbedded(session.id, 'https://example.org');
    expect(nav.url).toBe('https://example.org/');
    expect(manager.embeddedGoBack(session.id).canGoForward).toBe(true);
    expect(manager.embeddedGoForward(session.id).canGoBack).toBe(true);

    // Tab actions are validated and delegated to the embedded worker.
    const tabState = manager.openEmbeddedTab(session.id, 'https://example.net');
    expect(tabState.activeTabId).toBe('tab-1');
    manager.selectEmbeddedTab(session.id, 'tab-1');
    manager.closeEmbeddedTab(session.id, 'tab-1');
    expect(embWorkers[0].getTabCalls()).toEqual([
      ['open', 'https://example.net'],
      ['select', 'tab-1'],
      ['close', 'tab-1'],
    ]);
    expect(() => manager.selectEmbeddedTab(session.id, '../tab-1')).toThrow(
      /Invalid embedded tab ID/
    );

    const stopped = await manager.stopSession(session.id);
    expect(stopped.status).toBe(SESSION_STATUS.STOPPED);
    expect(stopped.runtimeMode).toBe(null);

    // Embedded navigation rejected after stop.
    await expect(manager.navigateEmbedded(session.id, 'https://example.com')).rejects.toThrow(
      /not running/
    );
  });
});
