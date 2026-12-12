// Scheduler: persists one-off, interval and cron schedules and enqueues due
// runs exactly once per occurrence.
//
// Missed-run policy: when several occurrences were missed (app was closed),
// the schedule enqueues ONE immediate run and then advances to the next future
// occurrence. It never floods the queue with a backlog.

import {
  SCHEDULE_KINDS,
  generateScheduleId,
  validateScheduleInput,
} from '../../shared/validation/queue.js';
import { nextCronOccurrence, parseCronExpression } from '../../shared/utils/cron.js';

const MAX_INTERVAL_ADVANCES = 1_000_000;

/**
 * Compute the next run time for a schedule after `from`.
 * @param {object} schedule
 * @param {Date} [from]
 * @returns {string|null} ISO timestamp
 */
export function computeNextRun(schedule, from = new Date()) {
  if (!schedule || schedule.enabled === false) return null;

  if (schedule.kind === SCHEDULE_KINDS.ONCE) {
    const at = Date.parse(schedule.runAt || '');
    return Number.isFinite(at) && at > from.getTime() ? new Date(at).toISOString() : null;
  }

  if (schedule.kind === SCHEDULE_KINDS.INTERVAL) {
    const minutes = Number(schedule.intervalMinutes);
    if (!Number.isInteger(minutes) || minutes < 1) return null;
    const base = Date.parse(schedule.lastRunAt || schedule.createdAt || '') || from.getTime();
    let next = base + minutes * 60_000;
    let advances = 0;
    while (next <= from.getTime() && advances < MAX_INTERVAL_ADVANCES) {
      next += minutes * 60_000;
      advances += 1;
    }
    return new Date(next).toISOString();
  }

  if (schedule.kind === SCHEDULE_KINDS.CRON) {
    const parsed = parseCronExpression(schedule.cronExpression);
    if (!parsed.valid) return null;
    const next = nextCronOccurrence(parsed.value, from);
    return next ? next.toISOString() : null;
  }

  return null;
}

export class TaskScheduler {
  /**
   * @param {{
   *   scheduleRepository: object,
   *   queue: TaskQueue,
   *   taskRepository?: object | null,
   *   now?: () => Date,
   *   logger?: object,
   * }} options
   */
  constructor(options = {}) {
    if (!options.scheduleRepository) throw new Error('TaskScheduler requires scheduleRepository.');
    if (!options.queue) throw new Error('TaskScheduler requires a queue.');
    this._repo = options.scheduleRepository;
    this._queue = options.queue;
    this._taskRepository = options.taskRepository || null;
    this._now = options.now || (() => new Date());
    this._logger = options.logger || null;
  }

  list() {
    return this._repo.listAll();
  }

  createSchedule(input = {}) {
    const check = validateScheduleInput(input);
    if (!check.valid) throw new Error(check.error);

    const task = this._taskRepository?.getTask(check.value.taskId);
    if (this._taskRepository && !task) {
      throw new Error(`Task "${check.value.taskId}" was not found.`);
    }

    const now = this._now();
    const draft = {
      id: generateScheduleId(),
      ...check.value,
      taskName: task?.name || '',
      enabled: true,
      createdAt: now.toISOString(),
      lastRunAt: null,
      nextRunAt: null,
    };
    draft.nextRunAt = computeNextRun(draft, now);
    if (check.value.kind === SCHEDULE_KINDS.ONCE && !draft.nextRunAt) {
      throw new Error('One-off schedule time must be in the future.');
    }

    const created = this._repo.create(draft);
    this._logger?.info?.('Schedule created', {
      scheduleId: created.id,
      kind: created.kind,
      nextRunAt: created.nextRunAt,
    });
    return created;
  }

  setEnabled(scheduleId, enabled) {
    const schedule = this._repo.getById(scheduleId);
    if (!schedule) throw new Error(`Schedule "${scheduleId}" was not found.`);
    const nextRunAt = enabled
      ? computeNextRun({ ...schedule, enabled: true }, this._now()) || schedule.nextRunAt
      : schedule.nextRunAt;
    return this._repo.update(scheduleId, { enabled: Boolean(enabled), nextRunAt });
  }

  deleteSchedule(scheduleId) {
    const deleted = this._repo.deleteById(scheduleId);
    if (!deleted) throw new Error(`Schedule "${scheduleId}" was not found.`);
    return { deleted: true, scheduleId };
  }

  /**
   * Enqueue every due schedule once, then advance it.
   */
  tick() {
    const now = this._now();
    const nowIso = now.toISOString();
    const due = this._repo.listEnabledDue(nowIso);
    const enqueued = [];
    const skipped = [];

    for (const schedule of due) {
      if (this._queue.hasPendingForSchedule(schedule.id)) {
        // A previous occurrence is still queued/running: coalesce, do not stack.
        skipped.push(schedule.id);
      } else {
        try {
          enqueued.push(
            this._queue.enqueue({
              taskId: schedule.taskId,
              sessionId: schedule.sessionId,
              source: 'schedule',
              scheduleId: schedule.id,
            })
          );
        } catch (err) {
          this._logger?.warn?.('Schedule could not enqueue a run', {
            scheduleId: schedule.id,
            error: String((err && err.message) || err),
          });
        }
      }

      const nextRunAt = computeNextRun({ ...schedule, lastRunAt: nowIso }, now);
      this._repo.update(schedule.id, {
        lastRunAt: nowIso,
        nextRunAt,
        enabled: nextRunAt ? true : schedule.kind === SCHEDULE_KINDS.ONCE ? false : schedule.enabled,
      });
    }

    return { checkedAt: nowIso, dueCount: due.length, enqueued, skipped };
  }
}
