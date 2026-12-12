import { describe, it, expect } from 'vitest';
import { ResourceSampler } from '../../src/core/monitoring/resourceSampler.js';

const KB = 1024;

function createSampler(overrides = {}) {
  return new ResourceSampler({
    getAppMetrics: () => [
      { pid: 100, type: 'Browser', cpu: { percentCPUUsage: 5 }, memory: { workingSetSize: 100000 } },
      { pid: 101, type: 'Renderer', cpu: { percentCPUUsage: 2 }, memory: { workingSetSize: 50000 } },
      { pid: 102, type: 'Utility', cpu: { percentCPUUsage: 1 }, memory: { workingSetSize: 10000 } },
    ],
    getSessions: () => [
      { id: 'sess_emb', name: 'Embedded', status: 'running', runtimeMode: 'embedded', pid: 101 },
      { id: 'sess_ext', name: 'External', status: 'running', runtimeMode: 'external', pid: 999 },
      { id: 'sess_off', name: 'Stopped', status: 'stopped', runtimeMode: null, pid: null },
      { id: 'sess_nopid', name: 'No PID', status: 'running', runtimeMode: 'embedded', pid: null },
    ],
    getRuntimeHealth: (sessionId) =>
      sessionId === 'sess_emb'
        ? { running: true, pid: 101, mode: 'embedded' }
        : sessionId === 'sess_ext'
          ? { running: true, pid: 999, mode: 'external' }
          : null,
    isProcessAlive: (pid) => pid === 999,
    ...overrides,
  });
}

describe('ResourceSampler', () => {
  it('aggregates app metrics and attributes the embedded tab process', () => {
    const snapshot = createSampler().sample();

    expect(snapshot.app.processCount).toBe(3);
    expect(snapshot.app.memoryBytes).toBe((100000 + 50000 + 10000) * KB);
    expect(snapshot.app.cpuPercent).toBe(8);

    const embedded = snapshot.sessions.find((s) => s.sessionId === 'sess_emb');
    expect(embedded.available).toBe(true);
    expect(embedded.source).toBe('electron');
    expect(embedded.cpuPercent).toBe(2);
    expect(embedded.memoryBytes).toBe(50000 * KB);
    expect(embedded.processCount).toBe(1);
    expect(embedded.note).toMatch(/active tab/i);
  });

  it('reports external and unavailable processes honestly instead of fabricating values', () => {
    const snapshot = createSampler().sample();

    const external = snapshot.sessions.find((s) => s.sessionId === 'sess_ext');
    expect(external.available).toBe(false);
    expect(external.source).toBe('unavailable-external');
    expect(external.cpuPercent).toBe(null);
    expect(external.memoryBytes).toBe(null);
    expect(external.note).toMatch(/does not expose/i);

    const stopped = snapshot.sessions.find((s) => s.sessionId === 'sess_off');
    expect(stopped.source).toBe('inactive');

    const noPid = snapshot.sessions.find((s) => s.sessionId === 'sess_nopid');
    expect(noPid.available).toBe(false);
    expect(noPid.note).toMatch(/process ID/i);
  });

  it('marks a dead external process as not running', () => {
    const sampler = createSampler({ isProcessAlive: () => false });
    const external = sampler.sample().sessions.find((s) => s.sessionId === 'sess_ext');
    expect(external.running).toBe(false);
    expect(external.note).toMatch(/not running/i);
  });

  it('raises threshold warnings for app and session values', () => {
    const sampler = createSampler({
      thresholds: {
        appMemoryBytes: 1000,
        appCpuPercent: 1,
        sessionMemoryBytes: 1000,
        sessionCpuPercent: 1,
      },
    });
    const snapshot = sampler.sample();
    const scopes = snapshot.warnings.map((w) => `${w.scope}:${w.sessionId || 'app'}`);
    expect(scopes).toContain('app:app');
    expect(scopes).toContain('session:sess_emb');
    expect(snapshot.app.warnings.length).toBeGreaterThan(0);
    expect(snapshot.warnings.every((w) => w.severity === 'warn')).toBe(true);
  });

  it('survives a metrics failure with an empty app total', () => {
    const sampler = createSampler({
      getAppMetrics: () => {
        throw new Error('metrics unavailable');
      },
    });
    const snapshot = sampler.sample();
    expect(snapshot.app.processCount).toBe(0);
    expect(snapshot.sessions).toHaveLength(4);
  });

  it('measures sampling overhead below the two percent target', () => {
    const sessions = Array.from({ length: 50 }, (_, i) => ({
      id: `sess_${i}`,
      name: `Session ${i}`,
      status: 'running',
      runtimeMode: 'embedded',
      pid: 100 + i,
    }));
    const metrics = Array.from({ length: 200 }, (_, i) => ({
      pid: i < 50 ? 100 + i : 1000 + i,
      cpu: { percentCPUUsage: 0.1 },
      memory: { workingSetSize: 1000 },
    }));
    const sampler = new ResourceSampler({
      getAppMetrics: () => metrics,
      getSessions: () => sessions,
      getRuntimeHealth: (sessionId) => ({
        running: true,
        pid: 100 + Number(sessionId.split('_')[1]),
        mode: 'embedded',
      }),
      now: () => new Date(),
    });

    const iterations = 100;
    const startedAt = Date.now();
    for (let i = 0; i < iterations; i += 1) sampler.sample();
    const averageMs = (Date.now() - startedAt) / iterations;

    // Sampling every 5 s: average duration / 5000 must stay under 2%.
    const estimatedCpuShare = (averageMs / 5000) * 100;
    expect(averageMs).toBeLessThan(25);
    expect(estimatedCpuShare).toBeLessThan(2);
  });
});
