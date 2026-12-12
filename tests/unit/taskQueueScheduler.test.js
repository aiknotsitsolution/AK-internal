import { describe, it, expect, beforeEach } from 'vitest';
import { nextCronOccurrence, parseCronExpression } from '../../src/shared/utils/cron.js';
import { TaskQueue } from '../../src/core/task-queue/taskQueue.js';
import { TaskScheduler, computeNextRun } from '../../src/core/task-queue/taskScheduler.js';
import { QueueRunner } from '../../src/core/task-queue/queueRunner.js';

function createFakeQueueRepository() {
  const rows = new Map();
  let counter = 0;
  const ordered = () =>
    [...rows.values()].sort(
      (a, b) =>
        b.priority - a.priority ||
        a.created_at.localeCompare(b.created_at) ||
        a.id - b.id
    );
  return {
    rows,
    create(record) {
      counter += 1;
      const row = {
        id: record.id,
        queue_id: record.id,
        task_id: record.taskId,
        task_name: record.taskName || '',
        session_id: record.sessionId,
        account_id: null,
        status: record.status || 'queued',
        priority: record.priority || 0,
        attempts: record.attempts || 0,
        max_attempts: record.maxAttempts || 1,
        source: record.source || 'manual',
        schedule_id: record.scheduleId || null,
        run_id: null,
        next_run_at: record.nextRunAt,
        last_error: null,
        created_at: new Date(1700000000000 + counter * 1000).toISOString(),
        updated_at: new Date().toISOString(),
        started_at: null,
        finished_at: null,
      };
      rows.set(row.id, row);
      return this.getById(row.id);
    },
    getById(id) {
      const row = rows.get(id);
      if (!row) return null;
      return {
        id: row.queue_id,
        taskId: row.task_id,
        taskName: row.task_name,
        sessionId: row.session_id,
        status: row.status,
        priority: row.priority,
        attempts: row.attempts,
        maxAttempts: row.max_attempts,
        source: row.source,
        scheduleId: row.schedule_id,
        runId: row.run_id,
        nextRunAt: row.next_run_at,
        lastError: row.last_error,
        createdAt: row.created_at,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
      };
    },
    list({ status = '', limit = 100 } = {}) {
      return ordered()
        .filter((row) => !status || row.status === status)
        .slice(0, limit)
        .map((row) => this.getById(row.queue_id));
    },
    findNextReady(nowIso) {
      const row = ordered().find(
        (candidate) =>
          candidate.status === 'queued' &&
          (!candidate.next_run_at || candidate.next_run_at <= nowIso)
      );
      return row ? this.getById(row.queue_id) : null;
    },
    listRunning() {
      return ordered()
        .filter((row) => row.status === 'running')
        .map((row) => this.getById(row.queue_id));
    },
    hasPendingForSchedule(scheduleId) {
      return [...rows.values()].some(
        (row) =>
          row.schedule_id === scheduleId &&
          ['queued', 'running', 'paused'].includes(row.status)
      );
    },
    update(queueId, patch = {}) {
      const row = rows.get(queueId);
      if (!row) return null;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.priority !== undefined) row.priority = patch.priority;
      if (patch.attempts !== undefined) row.attempts = patch.attempts;
      if (patch.maxAttempts !== undefined) row.max_attempts = patch.maxAttempts;
      if (patch.runId !== undefined) row.run_id = patch.runId;
      if (patch.nextRunAt !== undefined) row.next_run_at = patch.nextRunAt;
      if (patch.lastError !== undefined) row.last_error = patch.lastError;
      if (patch.startedAt !== undefined) row.started_at = patch.startedAt;
      if (patch.finishedAt !== undefined) row.finished_at = patch.finishedAt;
      return this.getById(queueId);
    },
    countByStatus(status) {
      return [...rows.values()].filter((row) => row.status === status).length;
    },
  };
}

function createFakeScheduleRepository() {
  const rows = new Map();
  return {
    rows,
    create(record) {
      const row = { ...record, enabled: record.enabled !== false };
      rows.set(row.id, row);
      return { ...row };
    },
    getById(id) {
      return rows.get(id) ? { ...rows.get(id) } : null;
    },
    listAll() {
      return [...rows.values()].map((row) => ({ ...row }));
    },
    listEnabledDue(nowIso) {
      return [...rows.values()]
        .filter((row) => row.enabled && row.nextRunAt && row.nextRunAt <= nowIso)
        .map((row) => ({ ...row }));
    },
    update(id, patch) {
      const row = rows.get(id);
      if (!row) return null;
      Object.assign(row, patch);
      return { ...row };
    },
    deleteById(id) {
      return rows.delete(id);
    },
  };
}

describe('Cron utility', () => {
  it('validates fields and ranges', () => {
    expect(parseCronExpression('*/5 * * * *').valid).toBe(true);
    expect(parseCronExpression('0 9 * * 1-5').valid).toBe(true);
    expect(parseCronExpression('0 0 * * 7').valid).toBe(true); // Sunday as 7
    for (const bad of ['', '* * * *', '60 * * * *', 'a b c d e', '* * 32 * *', '* * * 13 *']) {
      expect(parseCronExpression(bad).valid, bad).toBe(false);
    }
  });

  it('finds the next occurrence in local time', () => {
    const every5 = parseCronExpression('*/5 * * * *').value;
    const from = new Date(2026, 11, 11, 10, 2, 30);
    expect(nextCronOccurrence(every5, from)).toEqual(new Date(2026, 11, 11, 10, 5, 0));

    // Weekdays at 09:00: Friday 11-12-2026 -> Monday 14-12-2026.
    const weekdays = parseCronExpression('0 9 * * 1-5').value;
    const friday = new Date(2026, 11, 11, 10, 0, 0);
    expect(nextCronOccurrence(weekdays, friday)).toEqual(new Date(2026, 11, 14, 9, 0, 0));
  });
});

describe('TaskQueue, Scheduler and QueueRunner', () => {
  let clock;
  let advance;
  let queueRepo;
  let scheduleRepo;
  let queue;
  let scheduler;
  let taskRepo;

  beforeEach(() => {
    clock = new Date(2026, 11, 11, 10, 0, 0);
    advance = (ms) => {
      clock = new Date(clock.getTime() + ms);
    };
    queueRepo = createFakeQueueRepository();
    scheduleRepo = createFakeScheduleRepository();
    taskRepo = {
      getTask: (taskId) => ({ id: taskId, name: `Task ${taskId}` }),
    };
    queue = new TaskQueue({
      queueRepository: queueRepo,
      taskRepository: taskRepo,
      backoffBaseMs: 1000,
      now: () => clock,
    });
    scheduler = new TaskScheduler({
      scheduleRepository: scheduleRepo,
      queue,
      taskRepository: taskRepo,
      now: () => clock,
    });
  });

  it('dequeues by priority then FIFO and counts attempts', () => {
    const low = queue.enqueue({ taskId: 'task_a', sessionId: 'sess_1' });
    const high = queue.enqueue({ taskId: 'task_b', sessionId: 'sess_2', priority: 10 });
    const same = queue.enqueue({ taskId: 'task_c', sessionId: 'sess_3' });

    const first = queue.dequeueNext();
    expect(first.id).toBe(high.id);
    expect(first.attempts).toBe(1);
    expect(queue.dequeueNext().id).toBe(low.id);
    expect(queue.dequeueNext().id).toBe(same.id);
    expect(queue.dequeueNext()).toBe(null);
  });

  it('retries with exponential backoff and then fails', () => {
    queue.enqueue({ taskId: 'task_a', sessionId: 'sess_1', maxAttempts: 2 });
    const first = queue.dequeueNext();
    const retried = queue.fail(first.id, { error: 'boom', retryable: true });
    expect(retried.status).toBe('queued');
    expect(retried.lastError).toBe('boom');
    expect(Date.parse(retried.nextRunAt)).toBe(clock.getTime() + 1000);
    expect(queue.dequeueNext()).toBe(null); // not due yet

    advance(1000);
    const second = queue.dequeueNext();
    expect(second.attempts).toBe(2);
    const failed = queue.fail(second.id, { error: 'boom again' });
    expect(failed.status).toBe('failed');
  });

  it('pauses, resumes and cancels items, returning the run to cancel', () => {
    const item = queue.enqueue({ taskId: 'task_a', sessionId: 'sess_1' });
    expect(queue.pause(item.id).status).toBe('paused');
    expect(queue.resume(item.id).status).toBe('queued');

    const running = queue.dequeueNext();
    queue.markRunning(running.id, 'run_abc');
    const cancelled = queue.cancel(running.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelRunId).toBe('run_abc');
  });

  it('recovers items left running by an application exit', () => {
    queue.enqueue({ taskId: 'task_a', sessionId: 'sess_1', maxAttempts: 2 });
    const running = queue.dequeueNext();
    const recovered = queue.recoverOnStartup();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).toBe(running.id);
    expect(recovered[0].status).toBe('queued');
    expect(recovered[0].lastError).toMatch(/application exit/i);
  });

  it('computes interval and cron next runs', () => {
    const base = new Date(2026, 11, 11, 10, 0, 0);
    expect(
      computeNextRun(
        { kind: 'interval', intervalMinutes: 30, enabled: true, lastRunAt: base.toISOString() },
        base
      )
    ).toBe(new Date(2026, 11, 11, 10, 30, 0).toISOString());

    const cron = computeNextRun(
      { kind: 'cron', cronExpression: '*/15 * * * *', enabled: true },
      base
    );
    expect(cron).toBe(new Date(2026, 11, 11, 10, 15, 0).toISOString());
  });

  it('creates schedules, enqueues due runs once and advances them', () => {
    const schedule = scheduler.createSchedule({
      taskId: 'task_a',
      sessionId: 'sess_1',
      kind: 'interval',
      intervalMinutes: 15,
    });
    expect(schedule.nextRunAt).toBe(new Date(2026, 11, 11, 10, 15, 0).toISOString());

    expect(scheduler.tick().enqueued).toHaveLength(0);
    advance(15 * 60_000);
    const firstTick = scheduler.tick();
    expect(firstTick.enqueued).toHaveLength(1);
    expect(firstTick.enqueued[0].source).toBe('schedule');

    // A pending item coalesces the next occurrence instead of stacking.
    advance(15 * 60_000);
    const secondTick = scheduler.tick();
    expect(secondTick.enqueued).toHaveLength(0);
    expect(secondTick.skipped).toHaveLength(1);
    expect(queueRepo.rows.size).toBe(1);
  });

  it('disables a one-off schedule after it runs and handles missed runs once', () => {
    const schedule = scheduler.createSchedule({
      taskId: 'task_a',
      sessionId: 'sess_1',
      kind: 'once',
      runAt: new Date(2026, 11, 11, 12, 0, 0).toISOString(),
    });
    expect(schedule.nextRunAt).toBeTruthy();

    // App was "closed" until long after the run time.
    clock = new Date(2026, 11, 11, 18, 0, 0);
    const tick = scheduler.tick();
    expect(tick.enqueued).toHaveLength(1);
    expect(scheduleRepo.getById(schedule.id).enabled).toBe(false);
    expect(scheduleRepo.getById(schedule.id).nextRunAt).toBe(null);
  });

  it('runs queued items through the engine and records the outcome', async () => {
    const outcomes = new Map();
    const runner = new QueueRunner({
      queue,
      scheduler,
      getSession: () => ({ id: 'sess_1', status: 'running' }),
      runTask: async () => ({ runId: 'run_1' }),
      waitForRun: async (runId) => {
        outcomes.set(runId, true);
        return { status: 'completed', error: null };
      },
    });

    queue.enqueue({ taskId: 'task_a', sessionId: 'sess_1' });
    const tick = await runner.tick();
    expect(tick.processed).toEqual([{ queueId: expect.any(String), outcome: 'completed' }]);
    expect(outcomes.get('run_1')).toBe(true);
    expect(queue.list({ status: 'completed' })).toHaveLength(1);
  });

  it('fails items whose session is not running and retries run failures', async () => {
    queue.enqueue({ taskId: 'task_a', sessionId: 'sess_off' });
    let runner = new QueueRunner({
      queue,
      getSession: () => ({ id: 'sess_off', status: 'stopped' }),
      runTask: async () => ({ runId: 'run_1' }),
      waitForRun: async () => ({ status: 'completed' }),
    });
    await runner.tick();
    expect(queue.list({ status: 'failed' })[0].lastError).toMatch(/not running/i);

    queue.enqueue({ taskId: 'task_a', sessionId: 'sess_1', maxAttempts: 2 });
    runner = new QueueRunner({
      queue,
      getSession: () => ({ id: 'sess_1', status: 'running' }),
      runTask: async () => ({ runId: 'run_2' }),
      waitForRun: async () => ({ status: 'failed', error: 'engine failure' }),
    });
    await runner.tick();
    const retried = queue.list({ status: 'queued' })[0];
    expect(retried.lastError).toBe('engine failure');
    expect(retried.attempts).toBe(1);
  });

  it('cancels a running engine run through the runner', async () => {
    const cancelled = [];
    const runner = new QueueRunner({
      queue,
      getSession: () => ({ id: 'sess_1', status: 'running' }),
      runTask: async () => ({ runId: 'run_9' }),
      waitForRun: async () => ({ status: 'cancelled' }),
      cancelRun: (runId) => cancelled.push(runId),
    });

    queue.enqueue({ taskId: 'task_a', sessionId: 'sess_1' });
    const item = queue.dequeueNext();
    queue.markRunning(item.id, 'run_9');
    const result = runner.cancel(item.id);
    expect(result.status).toBe('cancelled');
    expect(cancelled).toEqual(['run_9']);
  });
});
