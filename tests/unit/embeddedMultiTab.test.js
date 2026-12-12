import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EMBEDDED_MAX_TABS } from '../../src/shared/constants/defaults.js';

// A controllable fake of the Electron pieces the embedded worker uses. Views
// and webContents are recorded so the test can drive navigation and crashes.
const fake = { views: [] };

vi.mock('electron', () => {
  class FakeWebContents {
    constructor() {
      this.handlers = {};
      this.destroyed = false;
      this.currentUrl = 'about:blank';
      this.title = '';
      this.loading = false;
      this.policy = null;
      this.reloadCount = 0;
    }
    on(event, fn) {
      (this.handlers[event] ||= []).push(fn);
    }
    emit(event, ...args) {
      for (const fn of this.handlers[event] || []) fn(...args);
    }
    setWebRTCIPHandlingPolicy(policy) {
      this.policy = policy;
    }
    getWebRTCIPHandlingPolicy() {
      return this.policy;
    }
    getOSProcessId() {
      return 4321;
    }
    setWindowOpenHandler() {}
    isDestroyed() {
      return this.destroyed;
    }
    loadURL(url) {
      this.currentUrl = url;
      return Promise.resolve();
    }
    close() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit('destroyed');
    }
    getURL() {
      return this.currentUrl;
    }
    getTitle() {
      return this.title;
    }
    isLoading() {
      return this.loading;
    }
    reload() {
      this.reloadCount += 1;
    }
    get navigationHistory() {
      return { canGoBack: () => false, canGoForward: () => false };
    }
  }

  class FakeWebContentsView {
    constructor(options = {}) {
      this.webPreferences = options.webPreferences;
      this.webContents = new FakeWebContents();
      this.visible = null;
      this.bounds = null;
      fake.views.push(this);
    }
    setBounds(bounds) {
      this.bounds = bounds;
    }
    setVisible(visible) {
      this.visible = visible;
    }
  }

  const fakeSession = {
    setProxy: async () => {},
    closeAllConnections: async () => {},
    webRequest: { onBeforeSendHeaders: () => {} },
    setPermissionRequestHandler: () => {},
    setPermissionCheckHandler: () => {},
    on: () => {},
    removeListener: () => {},
  };

  return {
    WebContentsView: FakeWebContentsView,
    session: {
      fromPath: () => fakeSession,
      defaultSession: {},
    },
    app: {
      isPackaged: true,
      on: () => {},
      getPath: () => os.tmpdir(),
    },
  };
});

const { EmbeddedWebContentsWorker } = await import(
  '../../src/main/browser/embeddedWebContentsWorker.js'
);

function createMainWindow() {
  return {
    isDestroyed: () => false,
    contentView: { addChildView: () => {}, removeChildView: () => {} },
  };
}

async function launchWorker() {
  const worker = new EmbeddedWebContentsWorker({ getMainWindow: createMainWindow });
  await worker.launch({
    sessionId: 's-multi',
    profileDir: path.join(tempRoot, 'profile'),
    startUrl: 'http://127.0.0.1:9/start',
    bounds: { x: 0, y: 0, width: 800, height: 600 },
  });
  return worker;
}

let tempRoot;

describe('Embedded multi-tab worker', () => {
  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-emb-tabs-'));
    fake.views.length = 0;
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('starts with one active tab and exposes it in navigation state', async () => {
    const worker = await launchWorker();
    const state = worker.getNavigationState();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].id).toBe('tab-1');
    expect(state.tabs[0].isActive).toBe(true);
    expect(state.activeTabId).toBe('tab-1');
    await worker.close();
  });

  it('opens, selects and closes tabs while keeping exactly one visible view', async () => {
    const worker = await launchWorker();
    await worker.openTab('http://127.0.0.1:9/second');

    let state = worker.getNavigationState();
    expect(state.tabs.map((t) => t.id)).toEqual(['tab-1', 'tab-2']);
    expect(state.activeTabId).toBe('tab-2');
    expect(fake.views[0].visible).toBe(false);
    expect(fake.views[1].visible).toBe(true);

    state = worker.selectTab('tab-1');
    expect(state.activeTabId).toBe('tab-1');
    expect(fake.views[0].visible).toBe(true);
    expect(fake.views[1].visible).toBe(false);

    state = worker.closeTab('tab-1');
    expect(state.tabs.map((t) => t.id)).toEqual(['tab-2']);
    expect(state.activeTabId).toBe('tab-2');
    expect(fake.views[1].visible).toBe(true);
    await worker.close();
  });

  it('refuses to close the last tab', async () => {
    const worker = await launchWorker();
    expect(() => worker.closeTab('tab-1')).toThrow(/last tab/i);
    expect(worker.getNavigationState().tabs).toHaveLength(1);
    await worker.close();
  });

  it('enforces the tab ceiling and rejects invalid tab URLs', async () => {
    const worker = await launchWorker();
    for (let i = 1; i < EMBEDDED_MAX_TABS; i += 1) {
      worker.openTab();
    }
    expect(worker.getNavigationState().tabs).toHaveLength(EMBEDDED_MAX_TABS);
    expect(() => worker.openTab()).toThrow(/Maximum of/);
    expect(() => worker.openTab('file:///C:/Windows/win.ini')).toThrow(/http/i);
    await worker.close();
  });

  it('isolates a crashed tab and only ends the session when every tab is dead', async () => {
    const worker = await launchWorker();
    let exits = 0;
    worker.onUnexpectedExit(() => {
      exits += 1;
    });
    worker.openTab('http://127.0.0.1:9/second');

    // Crash the active second tab: the first tab must stay usable.
    fake.views[1].webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    const state = worker.getNavigationState();
    expect(state.tabs.find((t) => t.id === 'tab-2').crashed).toBe(true);
    expect(state.tabs.find((t) => t.id === 'tab-1').crashed).toBe(false);
    expect(worker.getHealth().running).toBe(true);
    expect(exits).toBe(0);

    worker.selectTab('tab-1');
    await worker.navigate('http://127.0.0.1:9/after-crash');
    expect(fake.views[0].webContents.currentUrl).toBe('http://127.0.0.1:9/after-crash');

    // Crash the remaining tab: now the session ends exactly once.
    fake.views[0].webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(exits).toBe(1);
    expect(worker.getHealth().running).toBe(false);
  });

  it('reload recovers a crashed tab while another tab keeps the session alive', async () => {
    const worker = await launchWorker();
    worker.openTab('http://127.0.0.1:9/second');
    const crashedView = fake.views[1].webContents;
    crashedView.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(worker.getNavigationState().crashed).toBe(true);
    worker.reload();
    const state = worker.getNavigationState();
    expect(state.crashed).toBe(false);
    expect(crashedView.reloadCount).toBe(1);
    await worker.close();
  });

  it('clears every tab and the active id on close', async () => {
    const worker = await launchWorker();
    worker.openTab();
    await worker.close();
    expect(worker.getHealth().running).toBe(false);
    expect(worker.getHealth().tabCount).toBe(0);
    expect(worker.getNavigationState().tabs).toEqual([]);
    expect(worker._view).toBe(null);
  });
});
