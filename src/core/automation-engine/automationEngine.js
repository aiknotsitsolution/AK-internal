// AutomationEngine: executes a task's ordered steps against one running
// browser session through an injected adapter (external Playwright page or
// embedded WebContents). Owns cancellation, timeouts, error capture,
// screenshot persistence and variable substitution.
//
// This module has no Electron dependency; adapters are injected by the main
// process. Run history is written through the TaskManager.

import fs from 'node:fs';
import path from 'node:path';
import { TASK_LIMITS } from '../../shared/validation/task.js';
import { redactString } from '../logging/redact.js';

const DEFAULT_STEP_TIMEOUT_MS = 30_000;
const DEFAULT_WAIT_FOR_SELECTOR_TIMEOUT_MS = 15_000;
const MAX_VARIABLES = 100;
const VARIABLE_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const TEMPLATE_RE = /\$\{([A-Za-z][A-Za-z0-9_]{0,39})\}/g;

export class CancelledError extends Error {
  constructor(message = 'Run cancelled.') {
    super(message);
    this.name = 'CancelledError';
    this.code = 'RUN_CANCELLED';
  }
}

/**
 * Substitute ${name} placeholders in a string. Throws on an unknown name so a
 * typo cannot silently send a literal placeholder to a page.
 */
export function resolveTemplate(value, variables = {}) {
  if (typeof value !== 'string') return value;
  if (!value.includes('${')) return value;
  return value.replace(TEMPLATE_RE, (_match, name) => {
    if (!Object.prototype.hasOwnProperty.call(variables, name)) {
      throw new Error(`Unresolved variable "\${${name}}".`);
    }
    return String(variables[name]);
  });
}

export function resolveStepConfig(config, variables) {
  const resolved = {};
  for (const [key, value] of Object.entries(config || {})) {
    resolved[key] = resolveTemplate(value, variables);
  }
  return resolved;
}

function normalizeVariables(variables) {
  if (variables === undefined || variables === null) return {};
  if (typeof variables !== 'object' || Array.isArray(variables)) {
    throw new Error('Variables must be an object of primitive values.');
  }
  const entries = Object.entries(variables);
  if (entries.length > MAX_VARIABLES) {
    throw new Error(`At most ${MAX_VARIABLES} variables are allowed per run.`);
  }
  const out = {};
  for (const [name, value] of entries) {
    if (!VARIABLE_RE.test(name)) {
      throw new Error(`Invalid variable name "${name}".`);
    }
    if (value !== null && typeof value === 'object') {
      throw new Error(`Variable "${name}" must be a primitive value.`);
    }
    out[name] = value === null ? '' : String(value);
  }
  return out;
}

function safeFileSegment(value, fallback = 'shot') {
  const cleaned = String(value || '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

export class AutomationEngine {
  /**
   * @param {{
   *   taskManager: object,
   *   resolveAdapter: (sessionId: string) => object | Promise<object>,
   *   getSession?: (sessionId: string) => object | null,
   *   screenshotDir?: string | null,
   *   stepTimeoutMs?: number,
   *   logger?: { info: Function, warn: Function, error: Function },
   * }} options
   */
  constructor(options = {}) {
    if (!options.taskManager) throw new Error('AutomationEngine requires taskManager.');
    if (typeof options.resolveAdapter !== 'function') {
      throw new Error('AutomationEngine requires resolveAdapter().');
    }
    this._taskManager = options.taskManager;
    this._resolveAdapter = options.resolveAdapter;
    this._getSession = options.getSession || null;
    this._screenshotDir = options.screenshotDir || null;
    this._stepTimeoutMs = options.stepTimeoutMs || DEFAULT_STEP_TIMEOUT_MS;
    this._logger = options.logger || null;

    this._activeRuns = new Map(); // runId -> state
    this._runIdBySession = new Map(); // sessionId -> runId
    this._listeners = new Set();
  }

  onChange(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _notify() {
    const snapshot = this.listActiveRuns();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch {
        // Listener errors must not break execution.
      }
    }
  }

  _snapshot(state) {
    return Object.freeze({
      runId: state.runId,
      taskId: state.taskId,
      taskName: state.taskName,
      sessionId: state.sessionId,
      status: state.status,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt || null,
      currentStepIndex: state.currentStepIndex,
      currentStepType: state.currentStepType,
      completedSteps: state.stepResults.length,
      error: state.error || null,
    });
  }

  listActiveRuns() {
    return Array.from(this._activeRuns.values()).map((state) => this._snapshot(state));
  }

  getActiveRun(sessionId) {
    const runId = this._runIdBySession.get(sessionId);
    if (!runId) return null;
    const state = this._activeRuns.get(runId);
    return state ? this._snapshot(state) : null;
  }

  isSessionBusy(sessionId) {
    return this._runIdBySession.has(sessionId);
  }

  /**
   * Start a run in the background. Returns immediately with the run identity;
   * progress is available through onChange/listActiveRuns and the final state
   * through task run history.
   * @param {string} taskId
   * @param {{ sessionId: string, variables?: object }} options
   */
  async runTask(taskId, options = {}) {
    const sessionId = typeof options.sessionId === 'string' ? options.sessionId.trim() : '';
    if (!sessionId) throw new Error('A sessionId is required to run a task.');
    if (this._runIdBySession.has(sessionId)) {
      throw new Error('A task is already running for this session.');
    }

    const task = this._taskManager.getTask(taskId);
    const validation = this._taskManager.validateTask(taskId);
    if (!validation.valid) {
      throw new Error(`Task is invalid: ${validation.error}`);
    }

    const session = this._getSession ? this._getSession(sessionId) : null;
    if (this._getSession && !session) {
      throw new Error(`Session "${sessionId}" was not found.`);
    }

    const variables = normalizeVariables(options.variables);
    const adapter = await this._resolveAdapter(sessionId);

    const run = this._taskManager.startRun({
      taskId,
      sessionId,
      accountId: session?.accountId || null,
    });

    const state = {
      runId: run.id,
      taskId,
      taskName: task.name,
      sessionId,
      status: 'running',
      startedAt: run.startedAt,
      finishedAt: null,
      currentStepIndex: null,
      currentStepType: null,
      stepResults: [],
      cancelRejectors: new Set(),
      cancelled: false,
      error: null,
      adapter,
    };

    this._activeRuns.set(run.id, state);
    this._runIdBySession.set(sessionId, run.id);
    this._notify();

    state.promise = this._execute(state, task, variables).finally(() => {
      this._activeRuns.delete(run.id);
      if (this._runIdBySession.get(sessionId) === run.id) {
        this._runIdBySession.delete(sessionId);
      }
      this._notify();
    });

    return { runId: run.id, status: 'running', taskId, sessionId };
  }

  /**
   * Request cancellation. The run's status changes immediately (within the
   * same tick) and the in-flight step promise is abandoned.
   * @param {string} runId
   */
  cancelRun(runId) {
    const state = this._activeRuns.get(runId);
    if (!state) {
      throw new Error(`Run "${runId}" is not active.`);
    }
    state.cancelled = true;
    state.status = 'cancelling';
    for (const reject of Array.from(state.cancelRejectors)) {
      try {
        reject(new CancelledError());
      } catch {
        // The rejection handler is owned by the engine.
      }
    }
    state.cancelRejectors.clear();
    this._notify();
    return { runId, status: 'cancelling' };
  }

  /**
   * Wait for an active run to finish and return its final status.
   * @param {string} runId
   * @returns {Promise<{ runId: string, status: string, error: string|null } | null>}
   */
  waitForRun(runId) {
    const state = this._activeRuns.get(runId);
    if (!state) return Promise.resolve(null);
    return state.promise.then(() => ({
      runId,
      status: state.status,
      error: state.error || null,
    }));
  }

  async _execute(state, task, initialVariables) {
    const variables = { ...initialVariables };
    let status = 'completed';
    let error = null;

    try {
      for (let index = 0; index < task.steps.length; index += 1) {
        if (state.cancelled) throw new CancelledError();
        state.currentStepIndex = index;
        state.currentStepType = task.steps[index].type;
        this._notify();

        const result = await this._executeStep(state, task.steps[index], index, variables);
        state.stepResults.push(result);
        this._notify();
      }
    } catch (err) {
      if (err instanceof CancelledError || state.cancelled) {
        status = 'cancelled';
      } else {
        status = 'failed';
        const stepNumber = (err.stepIndex ?? state.currentStepIndex ?? 0) + 1;
        const stepType = err.stepType || state.currentStepType || 'step';
        error = redactString(`Step ${stepNumber} (${stepType}): ${String(err.message || err)}`);
      }
    } finally {
      state.status = status;
      state.error = error;
      state.finishedAt = new Date().toISOString();
      state.currentStepIndex = null;
      state.currentStepType = null;

      const result = {
        steps: state.stepResults,
        variables,
        screenshots: state.stepResults
          .filter((step) => step.screenshotPath)
          .map((step) => ({ stepIndex: step.index, path: step.screenshotPath })),
      };

      try {
        this._taskManager.finishRun(state.runId, {
          status,
          finishedAt: state.finishedAt,
          error,
          result,
        });
      } catch (finishErr) {
        this._logger?.error('Failed to finalize a task run', {
          runId: state.runId,
          error: redactString(String((finishErr && finishErr.message) || finishErr)),
        });
      }
      this._logger?.info('Task run finished', {
        runId: state.runId,
        taskId: state.taskId,
        sessionId: state.sessionId,
        status,
        steps: state.stepResults.length,
      });
    }
  }

  async _executeStep(state, step, index, variables) {
    const config = resolveStepConfig(step.config, variables);
    const startedAt = Date.now();

    const operation = async () => {
      switch (step.type) {
        case 'navigate':
          await state.adapter.navigate(config.url);
          return {};
        case 'click':
          await state.adapter.click(config.selector);
          return {};
        case 'fill':
          await state.adapter.fill(config.selector, config.value);
          return {};
        case 'wait':
          await this._sleep(state, config.ms);
          return { waitedMs: config.ms };
        case 'waitForSelector':
          await state.adapter.waitForSelector(
            config.selector,
            config.timeoutMs || DEFAULT_WAIT_FOR_SELECTOR_TIMEOUT_MS
          );
          return {};
        case 'extractText': {
          const text = await state.adapter.textContent(config.selector);
          variables[config.variable] = text;
          return { variable: config.variable, value: text };
        }
        case 'assertText': {
          const text = await state.adapter.textContent(config.selector);
          if (!String(text).includes(config.expected)) {
            throw new Error(
              `Expected to find "${config.expected}" in "${config.selector}" but got "${String(text).slice(0, 200)}".`
            );
          }
          return { matched: true };
        }
        case 'screenshot': {
          const buffer = await state.adapter.screenshot();
          let screenshotPath = null;
          if (this._screenshotDir && buffer) {
            const dir = path.join(this._screenshotDir, state.runId);
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            const fileName = `${String(index + 1).padStart(2, '0')}-${safeFileSegment(config.name || step.type)}.png`;
            screenshotPath = path.join(dir, fileName);
            fs.writeFileSync(screenshotPath, buffer, { mode: 0o600 });
          }
          return { screenshotPath };
        }
        default:
          throw new Error(`Unsupported step type "${step.type}".`);
      }
    };

    const timeoutMs =
      step.type === 'wait'
        ? Math.min(config.ms + 1000, TASK_LIMITS.waitMs + 1000)
        : step.type === 'waitForSelector'
          ? (config.timeoutMs || DEFAULT_WAIT_FOR_SELECTOR_TIMEOUT_MS) + 1000
          : this._stepTimeoutMs;

    try {
      const detail = await this._raceCancel(
        state,
        this._withTimeout(operation(), timeoutMs, `Step ${index + 1} (${step.type})`)
      );
      return {
        index,
        type: step.type,
        status: 'completed',
        durationMs: Date.now() - startedAt,
        ...detail,
      };
    } catch (err) {
      const failure = err instanceof Error ? err : new Error(String(err));
      failure.stepIndex = index;
      failure.stepType = step.type;
      throw failure;
    }
  }

  _raceCancel(state, promise) {
    if (state.cancelled) return Promise.reject(new CancelledError());
    return new Promise((resolve, reject) => {
      const onCancel = () => reject(new CancelledError());
      state.cancelRejectors.add(onCancel);
      promise.then(
        (value) => {
          state.cancelRejectors.delete(onCancel);
          resolve(value);
        },
        (err) => {
          state.cancelRejectors.delete(onCancel);
          reject(err);
        }
      );
    });
  }

  _withTimeout(promise, timeoutMs, label) {
    let timer;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} timed out after ${timeoutMs} ms.`)),
        timeoutMs
      );
      timer.unref?.();
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  _sleep(state, ms) {
    return this._raceCancel(
      state,
      new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        timer.unref?.();
      })
    );
  }
}
