import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/core/storage/database.js';
import { getSchemaVersion, runMigrations } from '../../src/core/storage/migrations.js';
import { MIGRATIONS, CURRENT_SCHEMA_VERSION } from '../../src/core/storage/schema.js';
import { createProxyRepository } from '../../src/core/storage/repositories/proxyRepository.js';
import { registerProxyIpcHandlers } from '../../src/main/proxy/proxyIpcHandlers.js';
import { isTrustedIpcEvent } from '../../src/main/security/originPolicy.js';
import { IPC_CHANNELS } from '../../src/shared/constants/ipcChannels.js';

describe('SQLite v1 -> v2 proxy migration & IPC validation', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-p4-mig-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('migrates v1 sessions with proxy_config into v2 proxy_allocations without losing data or secrets', () => {
    const dbPath = path.join(tempDir, 'upgrade.db');
    const db = openDatabase(dbPath);

    try {
      // Apply only v1 migration manually to simulate an existing Phase 2/3B database.
      const v1 = MIGRATIONS[0];
      for (const sql of v1.statements) db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        1,
        v1.name,
        '2026-12-09T10:00:00.000Z'
      );

      db.prepare(
        `INSERT INTO sessions (
          session_id, name, status, profile_id, profile_dir,
          start_url, proxy_config, created_at, updated_at
        ) VALUES (?, ?, 'stopped', ?, ?, 'about:blank', ?, ?, ?)`
      ).run(
        'sess_v1_01',
        'Existing V1 Session',
        'sess_v1_01',
        path.join(tempDir, 'profiles', 'sess_v1_01'),
        JSON.stringify({ server: 'socks5://127.0.0.1:1080', hasAuth: true, bypass: 'localhost' }),
        '2026-12-09T10:00:00.000Z',
        '2026-12-09T10:00:00.000Z'
      );

      // Upgrade through v2..v4 cleanly while preserving all v1 session records.
      const res = runMigrations(db);
      expect(res.currentVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(getSchemaVersion(db)).toBe(CURRENT_SCHEMA_VERSION);
      expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(4);
      expect(CURRENT_SCHEMA_VERSION).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);

      const proxyRepo = createProxyRepository(db);
      const migrated = proxyRepo.getBySessionId('sess_v1_01');
      expect(migrated).not.toBe(null);
      expect(migrated.providerId).toBe('manual');
      expect(migrated.protocol).toBe('socks5');
      expect(migrated.server).toBe('socks5://127.0.0.1:1080');
      expect(migrated.hasAuth).toBe(true);
      expect(migrated.bypass).toBe('localhost');
      expect(migrated.policy.proxyRequired).toBe(true);
      expect(migrated.policy.allowDirectFallback).toBe(false);
    } finally {
      db.close();
    }
  });

  it('rejects invalid IPC payloads, untrusted senders, and redacts credentials in proxyIpcHandlers', async () => {
    const handlers = new Map();
    const broadcasts = [];
    let changeListener = null;

    const fakeIpc = {
      handle: (ch, fn) => handlers.set(ch, fn),
    };
    const fakeSessionManager = {
      configureSessionProxy: async (sid, payload) => {
        if (payload?.server === 'fail-secret') {
          throw new Error('Proxy auth failed for http://alice:supersecret123@127.0.0.1:8888');
        }
        return { sid, ok: true };
      },
      disconnectSessionProxy: async (sid) => ({ sid, disconnected: true }),
      verifySessionEgress: async (sid) => ({ sid, status: 'verified' }),
      runSessionLeakTest: async (sid) => ({ sid, overallStatus: 'pass' }),
      rotateSessionProxy: async (sid) => ({ sid, rotated: false }),
    };
    const fakeProxyManager = {
      listBindings: () => [],
      listProviders: () => [],
      onChange: (cb) => {
        changeListener = cb;
        return () => {};
      },
    };

    const originOptions = {
      isDev: false,
      devServerUrl: 'http://localhost:5173',
      rendererPath: path.resolve(tempDir, 'renderer', 'index.html'),
    };
    const trustedFileUrl = new URL(`file:///${originOptions.rendererPath.replace(/\\/g, '/')}`).href;

    const assertTrustedSender = (event) => {
      if (!isTrustedIpcEvent(event, originOptions)) {
        throw new Error('IPC sender is not trusted');
      }
    };
    const assertSessionId = (sessionId) => {
      if (typeof sessionId !== 'string' || sessionId.trim().length === 0 || sessionId.length > 64) {
        throw new Error('A valid sessionId is required.');
      }
      return sessionId.trim();
    };
    const assertPayloadObject = (payload, label) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error(`${label} must be an object.`);
      }
      return payload;
    };

    registerProxyIpcHandlers({
      ipcMain: fakeIpc,
      sessionManager: fakeSessionManager,
      proxyManager: fakeProxyManager,
      assertTrustedSender,
      assertSessionId,
      assertPayloadObject,
      broadcast: (ch, data) => broadcasts.push({ ch, data }),
    });

    const trustedEvent = { senderFrame: { parent: null, url: trustedFileUrl } };
    const untrustedEvent = { senderFrame: { parent: null, url: 'https://evil.example/' } };
    const iframeEvent = { senderFrame: { parent: {}, url: trustedFileUrl } };

    // Untrusted origin & iframe events must fail
    await expect(handlers.get(IPC_CHANNELS.PROXY_LIST_BINDINGS)(untrustedEvent)).rejects.toThrow(
      /not trusted/
    );
    await expect(handlers.get(IPC_CHANNELS.PROXY_LIST_PROVIDERS)(iframeEvent)).rejects.toThrow(
      /not trusted/
    );

    // Invalid session IDs and invalid payload objects must fail
    await expect(
      handlers.get(IPC_CHANNELS.PROXY_CONFIGURE)(trustedEvent, '', {})
    ).rejects.toThrow(/valid sessionId/);
    await expect(
      handlers.get(IPC_CHANNELS.PROXY_CONFIGURE)(trustedEvent, 'sess_1', ['not-object'])
    ).rejects.toThrow(/must be an object/);
    await expect(
      handlers.get(IPC_CHANNELS.PROXY_VERIFY)(trustedEvent, null)
    ).rejects.toThrow(/valid sessionId/);

    // Error messages containing URL credentials must be redacted
    await expect(
      handlers.get(IPC_CHANNELS.PROXY_CONFIGURE)(trustedEvent, 'sess_1', { server: 'fail-secret' })
    ).rejects.toThrow(/\*+REDACTED\*+/);

    // Trusted invocation & change broadcast
    const res = await handlers.get(IPC_CHANNELS.PROXY_CONFIGURE)(trustedEvent, 'sess_1', {
      server: 'http://127.0.0.1:8080',
    });
    expect(res).toEqual({ sid: 'sess_1', ok: true });

    changeListener([{ sessionId: 'sess_1' }]);
    expect(broadcasts).toEqual([
      { ch: IPC_CHANNELS.PROXY_STATE_CHANGED, data: [{ sessionId: 'sess_1' }] },
    ]);
  });
});
