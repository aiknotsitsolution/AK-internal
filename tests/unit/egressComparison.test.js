import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProxyManager } from '../../src/core/proxy-manager/proxyManager.js';
import { openDatabase } from '../../src/core/storage/database.js';
import { runMigrations } from '../../src/core/storage/migrations.js';
import { createProxyRepository } from '../../src/core/storage/repositories/proxyRepository.js';
import { PROXY_STATUS } from '../../src/shared/validation/proxy.js';

const cleanups = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()();
});

async function createManagerWithTwoBindings() {
  const manager = new ProxyManager({ getSettings: () => ({}) });
  cleanups.push(() => manager.shutdown());
  await manager.configureSessionProxy('s1', {
    providerId: 'manual',
    proxy: { server: 'http://127.0.0.1:1111' },
  });
  await manager.configureSessionProxy('s2', {
    providerId: 'manual',
    proxy: { server: 'http://127.0.0.1:1112' },
  });
  return manager;
}

describe('Egress comparison honesty', () => {
  it('treats two verified bindings with the same IP as shared, not separated', async () => {
    const manager = await createManagerWithTwoBindings();
    manager._updateVerificationState('s1', {
      status: PROXY_STATUS.VERIFIED,
      observedIp: '198.51.100.1',
      result: 'verified',
    });
    manager._updateVerificationState('s2', {
      status: PROXY_STATUS.VERIFIED,
      observedIp: '198.51.100.1',
      result: 'verified',
    });

    const comparison = manager.compareSessionEgress();
    expect(comparison.verifiedCount).toBe(2);
    expect(comparison.sharedIpGroups).toHaveLength(1);
    expect(comparison.separationVerified).toBe(false);
  });

  it('reports separation only when every binding has a verified IP and they differ', async () => {
    const manager = await createManagerWithTwoBindings();
    manager._updateVerificationState('s1', {
      status: PROXY_STATUS.VERIFIED,
      observedIp: '198.51.100.1',
      result: 'verified',
    });
    manager._updateVerificationState('s2', {
      status: PROXY_STATUS.VERIFIED,
      observedIp: '198.51.100.2',
      result: 'verified',
    });

    const comparison = manager.compareSessionEgress();
    expect(comparison.verifiedCount).toBe(2);
    expect(comparison.separationVerified).toBe(true);
  });

  it('never lets a stale IP from an unavailable binding count as verified', async () => {
    const manager = await createManagerWithTwoBindings();
    manager._updateVerificationState('s1', {
      status: PROXY_STATUS.VERIFIED,
      observedIp: '198.51.100.1',
      result: 'verified',
    });
    // Simulate legacy/stale data: an IP left behind with a non-verified status.
    const stale = manager._memoryBindings.get('s2');
    stale.status = PROXY_STATUS.PROXY_UNAVAILABLE;
    stale.lastVerifiedIp = '198.51.100.2';

    const comparison = manager.compareSessionEgress();
    expect(comparison.verifiedCount).toBe(1);
    expect(comparison.separationVerified).toBe(false);
    expect(comparison.staleIpCount).toBe(1);
    const staleEntry = comparison.sessions.find((s) => s.sessionId === 's2');
    expect(staleEntry.verified).toBe(false);
    expect(staleEntry.staleObservedIp).toBe(true);
    expect(staleEntry.sharedWithSessionIds).toEqual([]);
  });

  it('clears the previous IP in memory after a failed verification', async () => {
    const manager = await createManagerWithTwoBindings();
    manager._updateVerificationState('s1', {
      status: PROXY_STATUS.VERIFIED,
      observedIp: '198.51.100.1',
      result: 'verified',
    });
    expect(manager._memoryBindings.get('s1').lastVerifiedIp).toBe('198.51.100.1');

    manager._updateVerificationState('s1', {
      status: PROXY_STATUS.PROXY_UNAVAILABLE,
      observedIp: null,
      result: 'proxy_unavailable',
      errorCategory: 'proxy_unreachable',
    });

    const binding = manager._memoryBindings.get('s1');
    expect(binding.lastVerifiedIp).toBe(null);
    expect(binding.lastVerifiedAt).toBe(null);
  });

  it('clears the previous IP in the SQLite repository after a failed verification', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-egress-repo-'));
    const db = openDatabase(path.join(tempDir, 'egress.db'));
    cleanups.push(() => {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    });
    runMigrations(db);
    const repo = createProxyRepository(db);
    repo.upsertAllocation({
      allocationId: 'alloc_s1',
      sessionId: 's1',
      providerId: 'manual',
      protocol: 'http',
      server: 'http://127.0.0.1:1111',
      status: PROXY_STATUS.VERIFIED,
      lastVerifiedIp: '198.51.100.1',
      lastVerifiedAt: new Date().toISOString(),
    });

    repo.updateVerification('s1', {
      status: PROXY_STATUS.PROXY_UNAVAILABLE,
      observedIp: null,
      result: 'proxy_unavailable',
      errorCategory: 'proxy_unreachable',
    });

    expect(repo.getBySessionId('s1').lastVerifiedIp).toBe(null);
  });
});
