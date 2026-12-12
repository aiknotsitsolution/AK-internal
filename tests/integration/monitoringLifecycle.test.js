import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { MonitoringManager } from '../../src/core/monitoring/monitoringManager.js';

function createFakeSampler({ clock, warnings = [] }) {
  let count = 0;
  return {
    sample: () => {
      count += 1;
      return {
        sampledAt: new Date(clock.value.getTime() + count * 1000).toISOString(),
        durationMs: 1,
        app: { cpuPercent: 1, memoryBytes: 100, processCount: 1, warnings: [] },
        sessions: [
          {
            sessionId: 'sess_1',
            cpuPercent: 1,
            memoryBytes: 1000 + count,
            processCount: 1,
            source: 'electron',
            note: null,
          },
        ],
        warnings,
      };
    },
  };
}

describe('Monitoring persistence and retention (SQLite schema v8)', () => {
  let tempRoot;
  let dbPath;
  let storage;
  let clock;
  let manager;

  function createManager(warnings = []) {
    return new MonitoringManager({
      sampler: createFakeSampler({ clock, warnings }),
      sampleRepository: storage.monitoringSamples,
      eventRepository: storage.sessionEvents,
      retention: { maxAgeDays: 7, maxRowsPerSession: 3, pruneEvery: 4 },
      now: () => clock.value,
    });
  }

  function openStack(warnings = []) {
    storage = initializeStorage({ dbPath, profilesDir: path.join(tempRoot, 'profiles') });
    manager = createManager(warnings);
  }

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-monitoring-int-'));
    dbPath = path.join(tempRoot, 'ak-internal.db');
    clock = { value: new Date() };
    openStack();
  });

  afterEach(() => {
    storage.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('applies schema v8 with sample and event tables', () => {
    expect(storage.schema.currentVersion).toBe(8);
    for (const table of ['resource_samples', 'session_events']) {
      expect(
        storage.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)
      ).toBeTruthy();
    }
  });

  it('stores samples, caps rows per session and records threshold events', () => {
    const warnings = [
      {
        scope: 'session',
        sessionId: 'sess_1',
        metric: 'memoryBytes',
        value: 999,
        threshold: 1,
        severity: 'warn',
        message: 'Session memory above threshold.',
      },
    ];
    manager = createManager(warnings);

    for (let i = 0; i < 5; i += 1) manager.sampleAndStore();
    manager.prune();

    const history = manager.getHistory('sess_1', 100);
    // maxRowsPerSession = 3 after an explicit prune.
    expect(history.length).toBeLessThanOrEqual(3);
    expect(history.every((row) => row.source === 'electron')).toBe(true);

    const events = manager.listEvents(10);
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].message).toMatch(/above threshold/);
  });

  it('prunes samples older than the retention age', () => {
    manager.sampleAndStore();
    expect(manager.getHistory('sess_1', 10)).toHaveLength(1);

    clock.value = new Date(clock.value.getTime() + 8 * 24 * 60 * 60 * 1000);
    const pruned = manager.prune();
    expect(pruned.removedByAge).toBeGreaterThan(0);
    expect(manager.getHistory('sess_1', 10)).toHaveLength(0);
  });

  it('keeps history across a storage restart', () => {
    manager.sampleAndStore();
    const before = manager.getHistory('sess_1', 10);
    storage.close();

    openStack();
    const after = manager.getHistory('sess_1', 10);
    expect(after.map((row) => row.memoryBytes)).toEqual(before.map((row) => row.memoryBytes));
  });
});
