import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const fake = {
  webContents: null,
  session: null,
};

vi.mock('electron', () => {
  class FakeWebContents {
    constructor() {
      this.policy = null;
      this.handlers = {};
      this.destroyed = false;
    }
    on(event, fn) {
      (this.handlers[event] ||= []).push(fn);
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
    loadURL() {
      return Promise.resolve();
    }
    close() {
      this.destroyed = true;
    }
    getURL() {
      return 'about:blank';
    }
    getTitle() {
      return '';
    }
    isLoading() {
      return false;
    }
    get navigationHistory() {
      return { canGoBack: () => false, canGoForward: () => false };
    }
  }

  class FakeWebContentsView {
    constructor(options = {}) {
      this.webPreferences = options.webPreferences;
      this.webContents = new FakeWebContents();
      fake.webContents = this.webContents;
    }
    setBounds() {}
    setVisible() {}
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
  fake.session = fakeSession;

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

describe('Embedded WebRTC policy wiring', () => {
  let tempRoot;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-emb-webrtc-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('applies the requested policy through setWebRTCIPHandlingPolicy and reports the read-back', async () => {
    const worker = new EmbeddedWebContentsWorker({ getMainWindow: createMainWindow });
    await worker.launch({
      sessionId: 's1',
      profileDir: path.join(tempRoot, 'profile'),
      privacyOptions: { webRtcPolicy: 'disable_non_proxied_udp' },
    });

    expect(fake.webContents.policy).toBe('disable_non_proxied_udp');
    expect(worker.getHealth().webRtcPolicy).toBe('disable_non_proxied_udp');
    await worker.close();
  });

  it('passes the engine-default policy through as well', async () => {
    const worker = new EmbeddedWebContentsWorker({ getMainWindow: createMainWindow });
    await worker.launch({
      sessionId: 's2',
      profileDir: path.join(tempRoot, 'profile2'),
      privacyOptions: { webRtcPolicy: 'default' },
    });

    expect(fake.webContents.policy).toBe('default');
    expect(worker.getHealth().webRtcPolicy).toBe('default');
    await worker.close();
  });
});
