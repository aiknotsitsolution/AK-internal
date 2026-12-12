// TaskManager: task/step definitions with validation and run history.
// Execution belongs to the Automation Engine (CF-09); this manager only
// persists definitions and records runs.

import {
  generateRunId,
  generateStepId,
  generateTaskId,
  validateRunStatus,
  validateTaskInput,
} from '../../shared/validation/task.js';
import { redactString } from '../logging/redact.js';

const STEP_ID_RE = /^step_[A-Za-z0-9_]{3,60}$/;

export class TaskManager {
  /**
   * @param {{
   *   taskRepository: object,
   *   logger?: { info: Function, warn: Function, error: Function },
   * }} options
   */
  constructor(options = {}) {
    if (!options.taskRepository) {
      throw new Error('TaskManager requires taskRepository.');
    }
    this._repository = options.taskRepository;
    this._logger = options.logger || null;
  }

  listTasks(options = {}) {
    return this._repository.listTasks(options);
  }

  getTask(taskId) {
    const task = this._repository.getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" was not found.`);
    }
    return Object.freeze({
      ...task,
      steps: this._repository.listSteps(taskId),
    });
  }

  createTask(input) {
    const check = validateTaskInput(input, { requireName: true });
    if (!check.valid) {
      throw new Error(check.error);
    }

    const id = generateTaskId();
    this._repository.createTask({
      id,
      name: check.value.name,
      description: check.value.description,
    });
    this._repository.replaceSteps(
      id,
      check.value.steps.map((step) => ({
        id: generateStepId(),
        type: step.type,
        config: step.config,
      }))
    );
    this._logger?.info('Task created', { taskId: id, steps: check.value.steps.length });
    return this.getTask(id);
  }

  updateTask(taskId, input) {
    this.getTask(taskId);
    const check = validateTaskInput(input, { requireName: true });
    if (!check.valid) {
      throw new Error(check.error);
    }

    this._repository.updateTask(taskId, {
      name: check.value.name,
      description: check.value.description,
    });
    this._repository.replaceSteps(
      taskId,
      check.value.steps.map((step) => ({
        id: step.id && STEP_ID_RE.test(step.id) ? step.id : generateStepId(),
        type: step.type,
        config: step.config,
      }))
    );
    this._logger?.info('Task updated', { taskId, steps: check.value.steps.length });
    return this.getTask(taskId);
  }

  deleteTask(taskId) {
    this.getTask(taskId);
    const runsPreserved = this._repository.countRuns(taskId);
    this._repository.deleteTask(taskId);
    this._logger?.info('Task deleted', { taskId, runsPreserved });
    return { deleted: true, taskId, runsPreserved };
  }

  duplicateTask(taskId) {
    const source = this.getTask(taskId);
    return this.createTask({
      name: `${source.name} (copy)`.slice(0, 80),
      description: source.description,
      steps: source.steps.map((step) => ({ type: step.type, config: step.config })),
    });
  }

  /**
   * Re-validate a stored task without running it.
   * @param {string} taskId
   */
  validateTask(taskId) {
    const task = this.getTask(taskId);
    const check = validateTaskInput(
      { name: task.name, description: task.description, steps: task.steps },
      { requireName: true }
    );
    return {
      taskId,
      valid: check.valid,
      error: check.valid ? null : check.error,
      stepCount: task.steps.length,
    };
  }

  /**
   * Record a run in history. Called by the Automation Engine (CF-09) or by
   * tests; it never executes anything.
   */
  recordRun(input = {}) {
    const task = this._repository.getTask(input.taskId);
    if (!task) {
      throw new Error(`Task "${input.taskId}" was not found.`);
    }
    const statusCheck = validateRunStatus(input.status || 'queued');
    if (!statusCheck.valid) {
      throw new Error(statusCheck.error);
    }

    const startedAt = input.startedAt || new Date().toISOString();
    const finishedAt = input.finishedAt || null;
    let durationMs = input.durationMs ?? null;
    if (durationMs === null && finishedAt) {
      durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt));
    }

    return this._repository.createRun({
      id: generateRunId(),
      taskId: task.id,
      taskName: task.name,
      sessionId: input.sessionId || null,
      accountId: input.accountId || null,
      status: statusCheck.value,
      startedAt,
      finishedAt,
      durationMs,
      error: input.error ? redactString(String(input.error)) : null,
      result: input.result || null,
    });
  }

  /**
   * Start an execution run in history (status running). The Automation Engine
   * owns the returned run ID and finishes it later.
   */
  startRun(input = {}) {
    const task = this._repository.getTask(input.taskId);
    if (!task) {
      throw new Error(`Task "${input.taskId}" was not found.`);
    }
    const startedAt = input.startedAt || new Date().toISOString();
    return this._repository.createRun({
      id: generateRunId(),
      taskId: task.id,
      taskName: task.name,
      sessionId: input.sessionId || null,
      accountId: input.accountId || null,
      status: 'running',
      startedAt,
    });
  }

  /**
   * Finish a run with a terminal status. Only completed/failed/cancelled are
   * accepted here.
   */
  finishRun(runId, input = {}) {
    const existing = this._repository.getRun(runId);
    if (!existing) {
      throw new Error(`Task run "${runId}" was not found.`);
    }
    const statusCheck = validateRunStatus(input.status);
    if (!statusCheck.valid) {
      throw new Error(statusCheck.error);
    }
    if (statusCheck.value === 'queued' || statusCheck.value === 'running') {
      throw new Error('finishRun requires a terminal status (completed, failed or cancelled).');
    }

    const finishedAt = input.finishedAt || new Date().toISOString();
    const durationMs =
      input.durationMs ??
      Math.max(0, Date.parse(finishedAt) - Date.parse(existing.startedAt));

    return this._repository.updateRun(runId, {
      status: statusCheck.value,
      finishedAt,
      durationMs,
      error: input.error ? redactString(String(input.error)) : null,
      result: input.result || null,
    });
  }

  listRuns(options = {}) {
    if (options.taskId) {
      this.getTask(options.taskId);
    }
    return this._repository.listRuns(options);
  }

  getRun(runId) {
    const run = this._repository.getRun(runId);
    if (!run) {
      throw new Error(`Task run "${runId}" was not found.`);
    }
    return run;
  }
}
