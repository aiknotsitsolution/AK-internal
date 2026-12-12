// Validation for queue items and schedules.

import { parseCronExpression } from '../utils/cron.js';

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export const QUEUE_LIMITS = Object.freeze({
  priorityMin: -100,
  priorityMax: 100,
  maxAttempts: 10,
  intervalMinutesMin: 1,
  intervalMinutesMax: 10080,
});

export const QUEUE_STATUS = Object.freeze({
  QUEUED: 'queued',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  PAUSED: 'paused',
});

export const SCHEDULE_KINDS = Object.freeze({
  ONCE: 'once',
  INTERVAL: 'interval',
  CRON: 'cron',
});

export function generateQueueId() {
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `q_${Date.now().toString(36)}_${rand}`;
}

export function generateScheduleId() {
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `sch_${Date.now().toString(36)}_${rand}`;
}

function validateId(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80) {
    return { valid: false, error: `A valid ${label} is required.` };
  }
  const trimmed = value.trim();
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { valid: false, error: `${label} contains invalid control characters.` };
  }
  return { valid: true, value: trimmed };
}

/**
 * Validate an enqueue request.
 * @param {unknown} input
 */
export function validateQueueEnqueueInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Queue payload must be an object.' };
  }
  const taskId = validateId(input.taskId, 'taskId');
  if (!taskId.valid) return taskId;
  const sessionId = validateId(input.sessionId, 'sessionId');
  if (!sessionId.valid) return sessionId;

  let priority = 0;
  if (input.priority !== undefined) {
    const value = Number(input.priority);
    if (
      !Number.isInteger(value) ||
      value < QUEUE_LIMITS.priorityMin ||
      value > QUEUE_LIMITS.priorityMax
    ) {
      return { valid: false, error: 'Priority must be an integer between -100 and 100.' };
    }
    priority = value;
  }

  let maxAttempts = 1;
  if (input.maxAttempts !== undefined) {
    const value = Number(input.maxAttempts);
    if (!Number.isInteger(value) || value < 1 || value > QUEUE_LIMITS.maxAttempts) {
      return { valid: false, error: `maxAttempts must be an integer between 1 and ${QUEUE_LIMITS.maxAttempts}.` };
    }
    maxAttempts = value;
  }

  let runAt = null;
  if (input.runAt !== undefined && input.runAt !== null && input.runAt !== '') {
    const date = new Date(input.runAt);
    if (Number.isNaN(date.getTime())) {
      return { valid: false, error: 'runAt must be a valid date/time.' };
    }
    runAt = date.toISOString();
  }

  return {
    valid: true,
    value: {
      taskId: taskId.value,
      sessionId: sessionId.value,
      priority,
      maxAttempts,
      runAt,
    },
  };
}

/**
 * Validate a schedule definition.
 * @param {unknown} input
 */
export function validateScheduleInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Schedule payload must be an object.' };
  }
  const taskId = validateId(input.taskId, 'taskId');
  if (!taskId.valid) return taskId;
  const sessionId = validateId(input.sessionId, 'sessionId');
  if (!sessionId.valid) return sessionId;

  const kind = input.kind === undefined ? SCHEDULE_KINDS.INTERVAL : input.kind;
  if (!Object.values(SCHEDULE_KINDS).includes(kind)) {
    return { valid: false, error: 'Schedule kind must be once, interval or cron.' };
  }

  if (kind === SCHEDULE_KINDS.ONCE) {
    const date = new Date(input.runAt);
    if (Number.isNaN(date.getTime())) {
      return { valid: false, error: 'A valid run time is required for a one-off schedule.' };
    }
    return { valid: true, value: { taskId: taskId.value, sessionId: sessionId.value, kind, runAt: date.toISOString() } };
  }

  if (kind === SCHEDULE_KINDS.INTERVAL) {
    const minutes = Number(input.intervalMinutes);
    if (
      !Number.isInteger(minutes) ||
      minutes < QUEUE_LIMITS.intervalMinutesMin ||
      minutes > QUEUE_LIMITS.intervalMinutesMax
    ) {
      return {
        valid: false,
        error: `Interval must be an integer between ${QUEUE_LIMITS.intervalMinutesMin} and ${QUEUE_LIMITS.intervalMinutesMax} minutes.`,
      };
    }
    return { valid: true, value: { taskId: taskId.value, sessionId: sessionId.value, kind, intervalMinutes: minutes } };
  }

  const cron = parseCronExpression(input.cronExpression);
  if (!cron.valid) return cron;
  return {
    valid: true,
    value: {
      taskId: taskId.value,
      sessionId: sessionId.value,
      kind,
      cronExpression: cron.value.expression,
    },
  };
}
