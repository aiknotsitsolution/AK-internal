// QueueRunner: drains the persistent queue through the Automation Engine.
//
// One tick: let the scheduler enqueue due runs, then claim items while
// concurrency slots are free. Execution is injected so the state machine can
// be tested with fakes and fake clocks.

export class QueueRunner {
  /**
   * @param {{
   *   queue: object,
   *   scheduler?: object | null,
   *   runTask: (taskId: string, sessionId: string) => Promise<{ runId: string }>,
   *   waitForRun?: (runId: string) => Promise<{ status: string, error?: string|null } | null>,
   *   cancelRun?: (runId: string) => unknown,
   *   getSession: (sessionId: string) => object | null,
   *   maxConcurrency?: number,
   *   logger?: object,
   * }} options
   */
  constructor(options = {}) {
    if (!options.queue) throw new Error('QueueRunner requires queue.');
    if (typeof options.runTask !== 'function') throw new Error('QueueRunner requires runTask().');
    if (typeof options.getSession !== 'function') {
      throw new Error('QueueRunner requires getSession().');
    }
    this._queue = options.queue;
    this._scheduler = options.scheduler || null;
    this._runTask = options.runTask;
    this._waitForRun = options.waitForRun || (async () => null);
    this._cancelRun = options.cancelRun || null;
    this._getSession = options.getSession;
    this._maxConcurrency = Math.max(1, Number(options.maxConcurrency) || 1);
    this._logger = options.logger || null;
    this._ticking = false;
  }

  /**
   * Run one scheduler + queue pass. Re-entrant ticks are ignored.
   */
  async tick() {
    if (this._ticking) return { skipped: true };
    this._ticking = true;
    try {
      const schedulerResult = this._scheduler ? this._scheduler.tick() : null;
      const runningCount = this._queue.list({ status: 'running', limit: 500 }).length;
      let slots = this._maxConcurrency - runningCount;
      const operations = [];

      while (slots > 0) {
        const item = this._queue.dequeueNext();
        if (!item) break;
        slots -= 1;
        operations.push(this._process(item));
      }

      const processed = await Promise.all(operations);
      return { scheduler: schedulerResult, processed };
    } finally {
      this._ticking = false;
    }
  }

  async _process(item) {
    try {
      const session = this._getSession(item.sessionId);
      if (!session || session.status !== 'running') {
        this._queue.fail(item.id, { error: 'Session is not running.', retryable: false });
        return { queueId: item.id, outcome: 'not-running' };
      }

      const started = await this._runTask(item.taskId, item.sessionId);
      this._queue.markRunning(item.id, started?.runId || null);
      const final = await this._waitForRun(started?.runId);

      if (final && final.status === 'completed') {
        this._queue.complete(item.id, { runId: started.runId });
        return { queueId: item.id, outcome: 'completed' };
      }
      if (final && final.status === 'cancelled') {
        this._queue.cancel(item.id);
        return { queueId: item.id, outcome: 'cancelled' };
      }

      this._queue.fail(item.id, {
        error: final?.error || 'Task run failed.',
        retryable: true,
      });
      return { queueId: item.id, outcome: 'failed' };
    } catch (err) {
      const retryable = err?.retryable !== false;
      this._queue.fail(item.id, {
        error: String((err && err.message) || err),
        retryable,
      });
      this._logger?.warn?.('Queued run failed to start', {
        queueId: item.id,
        error: String((err && err.message) || err),
      });
      return { queueId: item.id, outcome: 'error' };
    }
  }

  /**
   * Cancel a queue item and, when it is running, the engine run as well.
   */
  cancel(queueId) {
    const result = this._queue.cancel(queueId);
    if (result.cancelRunId && this._cancelRun) {
      try {
        this._cancelRun(result.cancelRunId);
      } catch {
        // The run may have finished between the read and the cancel.
      }
    }
    return result;
  }
}
