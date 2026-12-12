// Persistent task queue state machine: FIFO/priority dequeue, attempts,
// exponential backoff, pause/resume/cancel and restart recovery.
//
// The queue never executes anything; QueueRunner drives the Automation Engine.

import {
  QUEUE_STATUS,
  generateQueueId,
  validateQueueEnqueueInput,
} from '../../shared/validation/queue.js';
import { redactString } from '../logging/redact.js';

const DEFAULT_BACKOFF_BASE_MS = 5_000;
const DEFAULT_BACKOFF_MAX_MS = 5 * 60_000;

export class TaskQueue {
  /**
   * @param {{
   *   queueRepository: object,
   *   taskRepository?: object | null,
   *   backoffBaseMs?: number,
   *   backoffMaxMs?: number,
   *   now?: () => Date,
   *   logger?: object,
   * }} options
   */
  constructor(options = {}) {
    if (!options.queueRepository) throw new Error('TaskQueue requires queueRepository.');
    this._repo = options.queueRepository;
    this._taskRepository = options.taskRepository || null;
    this._backoffBaseMs = options.backoffBaseMs || DEFAULT_BACKOFF_BASE_MS;
    this._backoffMaxMs = options.backoffMaxMs || DEFAULT_BACKOFF_MAX_MS;
    this._now = options.now || (() => new Date());
    this._logger = options.logger || null;
  }

  get(queueId) {
    return this._repo.getById(queueId);
  }

  list(options = {}) {
    return this._repo.list(options);
  }

  enqueue(input = {}) {
    const check = validateQueueEnqueueInput(input);
    if (!check.valid) throw new Error(check.error);

    const task = this._taskRepository?.getTask(check.value.taskId);
    if (this._taskRepository && !task) {
      throw new Error(`Task "${check.value.taskId}" was not found.`);
    }

    const now = this._now().toISOString();
    const item = this._repo.create({
      id: generateQueueId(),
      taskId: check.value.taskId,
      taskName: task?.name || '',
      sessionId: check.value.sessionId,
      status: QUEUE_STATUS.QUEUED,
      priority: check.value.priority,
      maxAttempts: check.value.maxAttempts,
      nextRunAt: check.value.runAt || now,
      source: typeof input.source === 'string' ? input.source : 'manual',
      scheduleId: typeof input.scheduleId === 'string' ? input.scheduleId : null,
    });
    this._logger?.info?.('Task queued', { queueId: item.id, taskId: item.taskId });
    return item;
  }

  hasPendingForSchedule(scheduleId) {
    return this._repo.hasPendingForSchedule
      ? this._repo.hasPendingForSchedule(scheduleId)
      : false;
  }

  /**
   * Claim the next ready item (priority desc, FIFO) and count the attempt.
   */
  dequeueNext() {
    const next = this._repo.findNextReady(this._now().toISOString());
    if (!next) return null;
    return this._repo.update(next.id, {
      status: QUEUE_STATUS.RUNNING,
      attempts: next.attempts + 1,
      startedAt: this._now().toISOString(),
      lastError: null,
    });
  }

  markRunning(queueId, runId) {
    return this._repo.update(queueId, { runId: runId || null });
  }

  complete(queueId, { runId } = {}) {
    const existing = this._repo.getById(queueId);
    if (!existing) throw new Error(`Queue item "${queueId}" was not found.`);
    return this._repo.update(queueId, {
      status: QUEUE_STATUS.COMPLETED,
      runId: runId !== undefined ? runId : existing.runId,
      finishedAt: this._now().toISOString(),
    });
  }

  /**
   * Record a failure. Retryable items are re-queued with exponential backoff
   * while attempts remain.
   */
  fail(queueId, { error, retryable = true } = {}) {
    const item = this._repo.getById(queueId);
    if (!item) throw new Error(`Queue item "${queueId}" was not found.`);

    const message = redactString(String(error || 'Task run failed.'));
    if (retryable && item.attempts < item.maxAttempts) {
      const backoff = Math.min(
        this._backoffBaseMs * 2 ** Math.max(0, item.attempts - 1),
        this._backoffMaxMs
      );
      const nextRunAt = new Date(this._now().getTime() + backoff).toISOString();
      this._logger?.warn?.('Task queued for retry', {
        queueId,
        attempts: item.attempts,
        nextRunAt,
      });
      return this._repo.update(queueId, {
        status: QUEUE_STATUS.QUEUED,
        nextRunAt,
        lastError: message,
        finishedAt: null,
      });
    }

    return this._repo.update(queueId, {
      status: QUEUE_STATUS.FAILED,
      lastError: message,
      finishedAt: this._now().toISOString(),
    });
  }

  /**
   * Cancel an item. A running item returns its runId so the runner can stop
   * the engine run as well.
   */
  cancel(queueId) {
    const item = this._repo.getById(queueId);
    if (!item) throw new Error(`Queue item "${queueId}" was not found.`);
    if (
      item.status === QUEUE_STATUS.COMPLETED ||
      item.status === QUEUE_STATUS.FAILED ||
      item.status === QUEUE_STATUS.CANCELLED
    ) {
      return { ...item, cancelRunId: null };
    }
    const updated = this._repo.update(queueId, {
      status: QUEUE_STATUS.CANCELLED,
      finishedAt: this._now().toISOString(),
    });
    return { ...updated, cancelRunId: item.status === QUEUE_STATUS.RUNNING ? item.runId : null };
  }

  pause(queueId) {
    const item = this._repo.getById(queueId);
    if (!item) throw new Error(`Queue item "${queueId}" was not found.`);
    if (item.status !== QUEUE_STATUS.QUEUED) {
      throw new Error('Only queued items can be paused.');
    }
    return this._repo.update(queueId, { status: QUEUE_STATUS.PAUSED });
  }

  resume(queueId) {
    const item = this._repo.getById(queueId);
    if (!item) throw new Error(`Queue item "${queueId}" was not found.`);
    if (item.status !== QUEUE_STATUS.PAUSED) {
      throw new Error('Only paused items can be resumed.');
    }
    return this._repo.update(queueId, {
      status: QUEUE_STATUS.QUEUED,
      nextRunAt: this._now().toISOString(),
    });
  }

  /**
   * Recover items left running by an application exit: retry when attempts
   * remain, otherwise fail honestly.
   */
  recoverOnStartup() {
    const running = this._repo.listRunning();
    const recovered = [];
    for (const item of running) {
      const canRetry = item.attempts < item.maxAttempts;
      recovered.push(
        this._repo.update(
          item.id,
          canRetry
            ? {
                status: QUEUE_STATUS.QUEUED,
                nextRunAt: this._now().toISOString(),
                lastError: 'Interrupted by application exit; re-queued.',
              }
            : {
                status: QUEUE_STATUS.FAILED,
                lastError: 'Interrupted by application exit.',
                finishedAt: this._now().toISOString(),
              }
        )
      );
    }
    if (recovered.length > 0) {
      this._logger?.warn?.('Recovered interrupted queue items', { count: recovered.length });
    }
    return recovered;
  }
}
