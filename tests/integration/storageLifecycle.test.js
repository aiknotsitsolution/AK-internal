import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { SessionManager } from '../../src/core/session-manager/sessionManager.js';
import { SESSION_STATUS } from '../../src/shared/validation/session.js';
import { terminateProcessTree } from '../../src/main/platform/processControl.js';

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

describe('SQLite storage + SessionManager + Playwright integration', () => {
  let tempRoot;
  let profilesDir;
  let dbPath;
  let legacyJsonPath;
  let server;
  let port;

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-storage-int-'));
    profilesDir = path.join(tempRoot, 'profiles');
    dbPath = path.join(tempRoot, 'ak-internal.db');
    legacyJsonPath = path.join(tempRoot, 'sessions.json');

    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
      res.end('<!doctype html><html><body><h1>SQLite Integration</h1></body></html>');
    });
    port = await listenServer(server);
  });

  afterEach(async () => {
    await closeServer(server);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it(
    'persists sessions and settings across restarts, reconciles stale states, and deletes safely while preserving profile',
    async () => {
      const targetUrl = `http://127.0.0.1:${port}/`;

      // Run 1: initialize SQLite, create session, update settings, launch Chromium, write localStorage.
      const storage1 = initializeStorage({ dbPath, profilesDir, legacyJsonPath });
      const workers1 = [];
      const manager1 = new SessionManager({
        profilesDir,
        sessionRepository: storage1.sessions,
        settingsRepository: storage1.settings,
        headless: false,
        createWorker: () => {
          const w = new LocalPlaywrightWorker({ terminateProcessTree });
          workers1.push(w);
          return w;
        },
      });

      const created = manager1.createSession({ name: 'SQLite Session', startUrl: targetUrl });
      manager1.updateSettings({ maxConcurrentSessions: 4, defaultStartUrl: targetUrl });

      try {
        await manager1.startSession(created.id, { confirmDirect: true });
        expect(() => manager1.deleteSession(created.id)).toThrow(/Cannot delete active session/);

        const page = workers1[0]._context.pages()[0];
        await page.evaluate(() => globalThis.localStorage.setItem('dbPersisted', 'yes-v2'));
      } finally {
        await manager1.shutdownAll();
      }

      // Simulate crash leaving DB status stuck at 'running' before restart.
      storage1.sessions.updateStatus(created.id, { status: SESSION_STATUS.RUNNING });
      storage1.close();

      // Run 2: reopen SQLite + SessionManager -> stale 'running' reconciled to 'error', settings intact, profile usable.
      const storage2 = initializeStorage({ dbPath, profilesDir, legacyJsonPath });
      const workers2 = [];
      const manager2 = new SessionManager({
        profilesDir,
        sessionRepository: storage2.sessions,
        settingsRepository: storage2.settings,
        headless: false,
        createWorker: () => {
          const w = new LocalPlaywrightWorker({ terminateProcessTree });
          workers2.push(w);
          return w;
        },
      });

      expect(manager2.getSettings().maxConcurrentSessions).toBe(4);
      expect(manager2.getSession(created.id).status).toBe(SESSION_STATUS.ERROR);
      expect(manager2.getSession(created.id).lastError).toMatch(/previous run ended unexpectedly/i);

      try {
        await manager2.startSession(created.id, { confirmDirect: true });
        const page2 = workers2[0]._context.pages()[0];
        const persistedVal = await page2.evaluate(() =>
          globalThis.localStorage.getItem('dbPersisted')
        );
        expect(persistedVal).toBe('yes-v2');
      } finally {
        await manager2.shutdownAll();
      }

      // Delete stopped session metadata -> removed from DB, profile directory preserved on disk.
      const profileDir = path.join(profilesDir, created.profileId);
      expect(fs.existsSync(profileDir)).toBe(true);

      const deleteResult = manager2.deleteSession(created.id);
      expect(deleteResult).toEqual({
        deleted: true,
        sessionId: created.id,
        profilePreserved: true,
        purgedDirs: [],
        archivedDirs: [],
      });
      expect(manager2.listSessions()).toHaveLength(0);
      expect(fs.existsSync(profileDir)).toBe(true);

      storage2.close();
    },
    60_000
  );
});
