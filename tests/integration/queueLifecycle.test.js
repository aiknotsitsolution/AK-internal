import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { TaskManager } from '../../src/core/task-manager/taskManager.js';
import { TaskQueue } from '../../src/core/task-queue/taskQueue.js';
import { TaskScheduler } from '../../src/core/task-queue/taskScheduler.js';
import { QueueRunner } from '../../src/core/task-queue/queueRunner.js';

describe('Queue and scheduler integration (SQLite schema v7)', () => {
  let tempRoot;
  let dbPath;
  let storage;
  let taskManager;
  let queue;
  let scheduler;
  let clock;

  function openStack() {
    storage = initializeStorage({ dbPath, profilesDir: path.join(tempRoot, 'profiles') });
    taskManager = new TaskManager({ taskRepository: storage.tasks });
    queue = new TaskQueue({
      queueRepository: storage.taskQueue,
      taskRepository: storage.tasks,
      now: () => clock,
      backoffBaseMs: 1000,
    });
    scheduler = new TaskScheduler({
      scheduleRepository: storage.schedules,
      queue,
      taskRepository: storage.tasks,
      now: () => clock,
    });
  }

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-queue-int-'));
    dbPath = path.join(tempRoot, 'ak-internal.db');
    clock = new Date(2026, 11, 11, 10, 0, 0);
    openStack();
  });

  afterEach(() => {
    storage.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('applies schema v7 with queue and schedule tables', () => {
    expect(storage.schema.currentVersion).toBeGreaterThanOrEqual(7);
    for (const table of ['task_queue', 'schedules']) {
      expect(
        storage.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)
      ).toBeTruthy();
    }
  });

  it('persists queue items across a restart and recovers interrupted runs', () => {
    const task = taskManager.createTask({
      name: 'Queue task',
      steps: [{ type: 'wait', config: { ms: 10 } }],
    });
    queue.enqueue({ taskId: task.id, sessionId: 'sess_1', maxAttempts: 2 });
    const running = queue.dequeueNext();
    expect(running.status).toBe('running');

    storage.close();
    openStack();

    const recovered = queue.recoverOnStartup();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].status).toBe('queued');
    expect(queue.list({ status: 'queued' })).toHaveLength(1);
  });

  it('persists schedules and enqueues due runs after a restart', () => {
    const task = taskManager.createTask({
      name: 'Scheduled task',
      steps: [{ type: 'wait', config: { ms: 10 } }],
    });
    const schedule = scheduler.createSchedule({
      taskId: task.id,
      sessionId: 'sess_1',
      kind: 'interval',
      intervalMinutes: 10,
    });
    expect(schedule.nextRunAt).toBe(new Date(2026, 11, 11, 10, 10, 0).toISOString());

    storage.close();
    openStack();

    // The app was down past the occurrence; one catch-up run is enqueued.
    clock = new Date(2026, 11, 11, 10, 45, 0);
    const tick = scheduler.tick();
    expect(tick.enqueued).toHaveLength(1);
    expect(storage.schedules.getById(schedule.id).lastRunAt).toBe(clock.toISOString());

    // The next occurrence is in the future, not a backlog.
    expect(Date.parse(storage.schedules.getById(schedule.id).nextRunAt)).toBeGreaterThan(
      clock.getTime()
    );
  });

  it('drains a queued item through a fake engine and stores the outcome', async () => {
    const task = taskManager.createTask({
      name: 'Runnable',
      steps: [{ type: 'wait', config: { ms: 10 } }],
    });
    const runner = new QueueRunner({
      queue,
      scheduler,
      getSession: () => ({ id: 'sess_1', status: 'running' }),
      runTask: async () => ({ runId: 'run_fake' }),
      waitForRun: async () => ({ status: 'completed', error: null }),
    });

    queue.enqueue({ taskId: task.id, sessionId: 'sess_1' });
    const result = await runner.tick();
    expect(result.processed[0].outcome).toBe('completed');
    expect(queue.list({ status: 'completed' })[0].runId).toBe('run_fake');
  });
});
